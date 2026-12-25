const express = require('express');
const router = express.Router();
const { RestaurantConfig, Setting, PrintJob } = require('../models');
const { EscPosBuilder, sendToPrinter, cleanupOldPrintJobs, formatPrinterDate, invalidatePrinterConfigCache } = require('../utils/printer');
const agentRegistry = require('../utils/agentRegistry');

// Run cleanup on startup and daily (unref'd so tests/shutdown never hang)
setTimeout(cleanupOldPrintJobs, 5000).unref();
setInterval(cleanupOldPrintJobs, 24 * 60 * 60 * 1000).unref();

// Read expected agent version from print-agent.js — single source of truth.
// Bump AGENT_VERSION inside print-agent.js when a reinstall is needed.
const LATEST_AGENT_VERSION = (() => {
    try {
        const fs = require('fs');
        const agentPath = require('path').join(__dirname, '../../print-agent.js');
        const content = fs.readFileSync(agentPath, 'utf8');
        const match = content.match(/AGENT_VERSION\s*=\s*["']([^"']+)["']/);
        return match ? match[1] : '1.0.0';
    } catch (_) { return '1.0.0'; }
})();

// Get generic restaurant config
router.get('/config', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const envName = process.env.RESTAURANT_NAME;
        const config = await RestaurantConfig.findOne({ where: { TenantId: tenantId } });

        const responseData = config ? config.toJSON() : { name: 'Restaurante', address: '' };
        if (envName) responseData.name = envName;

        res.json(responseData);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Update generic config
router.put('/config', async (req, res) => {
    try {
        const { name, address } = req.body;
        const tenantId = req.tenant.id;
        const config = await RestaurantConfig.findOne({ where: { TenantId: tenantId } });
        if (config) {
            config.name = name;
            config.address = address;
            await config.save();
        } else {
            await RestaurantConfig.create({ name, address, TenantId: tenantId });
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET printer settings
router.get('/config/printers', async (req, res) => {
    try {
        let setting = await Setting.findOne({ where: { key: 'printer_config', TenantId: req.tenant.id } });
        
        // Fallback for non-migrated DBs
        if (!setting && req.tenant.id) {
            setting = await Setting.findOne({ where: { key: `printer_config_${req.tenant.id}`, TenantId: null } });
        }
        if (!setting && req.tenant.id) {
            // Absolute fallback for extreme legacy
            setting = await Setting.findOne({ where: { key: 'printer_config', TenantId: null } });
        }

        if (setting) {
            return res.json(JSON.parse(setting.value));
        }
        
        // Return default empty config
        const defaultConfig = {
            caja: { type: 'disabled', path: '', printerName: '' },
            cocina: { type: 'disabled', path: '', printerName: '' },
            barra: { type: 'disabled', path: '', printerName: '' }
        };
        res.json(defaultConfig);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST update printer settings
router.post('/config/printers', async (req, res) => {
    try {
        const config = req.body;
        
        let setting = await Setting.findOne({ where: { key: 'printer_config', TenantId: req.tenant.id } });
        
        if (setting) {
            await setting.update({ value: JSON.stringify(config) });
        } else {
            await Setting.create({
                key: 'printer_config',
                value: JSON.stringify(config),
                description: 'Thermal printer configuration (Caja, Cocina, Barra)',
                TenantId: req.tenant.id
            });
        }

        // Invalidate the in-memory cache so next print reads fresh config from DB
        invalidatePrinterConfigCache(req.tenant.id);

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST test printer
router.post('/config/printers/test', async (req, res) => {
    try {
        const VALID_KEYS = ['caja', 'cocina', 'barra'];
        const rawKey = typeof req.body.printerKey === 'string' ? req.body.printerKey.trim().toLowerCase() : '';
        if (!VALID_KEYS.includes(rawKey)) {
            return res.status(400).json({ error: 'printerKey invalido. Debe ser caja, cocina o barra.' });
        }

        const type = typeof req.body.type === 'string' ? req.body.type.trim().toLowerCase() : '';
        const cleanPath = typeof req.body.path === 'string' ? req.body.path.trim().slice(0, 255) : '';
        const cleanPrinterName = typeof req.body.printerName === 'string' ? req.body.printerName.trim().slice(0, 255) : '';
        const cleanAgentId = typeof req.body.agentId === 'string' ? req.body.agentId.trim().slice(0, 100) : '';
        
        if (!type || type === 'disabled') {
            return res.status(400).json({ error: 'La impresora esta deshabilitada. Activala primero.' });
        }

        // Build a nice test ticket (no kickDrawer — impresoras sin gaveta lo ignoran o bloquean)
        const builder = new EscPosBuilder().init();
        builder.alignCenter().doubleSize().bold().line("PRUEBA DE IMPRESION").doubleSize(false).bold(false).feed(1);
        builder.alignLeft();
        builder.line(`Impresora: ${rawKey.toUpperCase()}`);
        builder.line(`Tipo de Puerto: ${type}`);
        if (type === 'usb') {
            builder.line(`USB Path: ${cleanPath}`);
        } else if (type === 'ethernet') {
            builder.line(`IP Impresora: ${cleanPath}`);
        } else {
            builder.line(`Nombre Windows: ${cleanPrinterName}`);
        }
        builder.line(`Fecha de Prueba: ${formatPrinterDate(new Date())}`);
        builder.line("-".repeat(42));
        builder.bold().line("SI PUEDES LEER ESTO, LA IMPRESION").line("HA SIDO CONFIGURADA CORRECTAMENTE!").bold(false);
        builder.line("-".repeat(42)).feed(4).cut();

        const config = {
            type,
            path: cleanPath,
            printerName: cleanPrinterName,
            agentId: cleanAgentId || undefined,
            TenantId: req.tenant.id
        };
        const result = await sendToPrinter(rawKey, config, builder.toHex());

        if (result.success) {
            res.json({ success: true, message: 'Prueba enviada con exito!' });
        } else if (result.error === 'AGENT_REQUIRED') {
            res.status(409).json({
                error: 'AGENT_REQUIRED',
                details: result.message || `Asigna una computadora a la impresora ${rawKey}`
            });
        } else {
            res.status(500).json({ error: 'Fallo el envio a la impresora.', details: result.error || result.stderr });
        }
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET recent print jobs for this tenant (diagnostic visibility without hexData)
router.get('/config/printers/queue', async (req, res) => {
    try {
        const jobs = await PrintJob.findAll({
            attributes: ['id', 'printerKey', 'status', 'errorMessage', 'attempts', 'targetAgentId', 'createdAt'],
            where: { TenantId: req.tenant.id },
            order: [['createdAt', 'DESC'], ['id', 'DESC']],
            limit: 20
        });
        res.json(jobs);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET list of Windows printers installed on the server machine
// On Linux (VPS/Docker), returns [] — the local print agent should call this directly
router.get('/config/printers/windows-list', (req, res) => {
    const { execFile } = require('child_process');
    const isWindows = process.platform === 'win32';
    if (!isWindows) {
        return res.json([]);
    }
    execFile('powershell.exe', ['-NoProfile', '-Command', 'Get-Printer | Select-Object -ExpandProperty Name | ConvertTo-Json'], { timeout: 8000 }, (err, stdout) => {
        if (err || !stdout.trim()) return res.json([]);
        try {
            const parsed = JSON.parse(stdout.trim());
            const names = Array.isArray(parsed) ? parsed : [parsed];
            res.json(names);
        } catch (_) {
            res.json([]);
        }
    });
});

// GET download the print agent installer script (instalar_servicio_impresion.ps1)
router.get('/config/printers/agent-download', (req, res) => {
    const fs = require('fs');
    const path = require('path');
    const scriptPath = path.resolve(__dirname, '../../instalar_servicio_impresion.ps1');
    if (!fs.existsSync(scriptPath)) {
        return res.status(404).json({ error: 'Script de instalacion no encontrado en el servidor.' });
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="instalar_servicio_impresion.ps1"');
    fs.createReadStream(scriptPath).pipe(res);
});

// GET download the graphical agent installer (MakalaAgentSetup.exe)
router.get('/config/printers/agent-setup-exe', (req, res) => {
    const fs = require('fs');
    const path = require('path');
    const exePath = path.resolve(__dirname, '../bin/MakalaAgentSetup.exe');
    if (!fs.existsSync(exePath)) {
        return res.status(404).json({ error: 'Instalador .exe no encontrado en el servidor.' });
    }
    res.setHeader('Content-Type', 'application/vnd.microsoft.portable-executable');
    res.setHeader('Content-Disposition', 'attachment; filename="MakalaAgentSetup.exe"');
    fs.createReadStream(exePath).pipe(res);
});

// GET download print-agent.js (el agente en sí, para instalación automática en nuevas PCs)
router.get('/config/printers/agent-js', (req, res) => {
    const fs = require('fs');
    const path = require('path');
    const filePath = path.resolve(__dirname, '../../print-agent.js');
    if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'print-agent.js no encontrado en el servidor.' });
    }
    res.setHeader('Content-Type', 'application/javascript');
    res.setHeader('Content-Disposition', 'attachment; filename="print-agent.js"');
    fs.createReadStream(filePath).pipe(res);
});

// GET download print_raw.ps1 (script auxiliar de impresion directa)
router.get('/config/printers/print-raw-ps1', (req, res) => {
    const fs = require('fs');
    const path = require('path');
    const filePath = path.resolve(__dirname, '../utils/print_raw.ps1');
    if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'print_raw.ps1 no encontrado en el servidor.' });
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="print_raw.ps1"');
    fs.createReadStream(filePath).pipe(res);
});

// POST solicitar reinicio de un agente especifico del tenant — el agente lo recibe en el proximo /pending
router.post('/config/printers/agents/:agentId/restart', (req, res) => {
    try {
        const { agentId } = req.params;
        if (!agentId) return res.status(400).json({ error: 'agentId requerido.' });
        agentRegistry.requestRestart(req.tenant.id, agentId);
        res.json({ ok: true, message: `Reinicio solicitado para ${agentId}. Se aplicara en el proximo ciclo del agente.` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET status for frontend dashboard (estrictamente filtrado por tenant)
router.get('/config/printers/agent-status', (req, res) => {
    try {
        const activeAgents = agentRegistry.listActive(req.tenant.id);
        res.json({
            active: activeAgents.length > 0,
            agents: activeAgents,
            latestVersion: LATEST_AGENT_VERSION
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
