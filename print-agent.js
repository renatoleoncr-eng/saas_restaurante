/**
 * Agente de Impresión Local - Gestión Restaurante El Makala
 * 
 * Este proceso corre en segundo plano en la PC del restaurante.
 * Consulta periódicamente el servidor en la nube por trabajos de
 * impresión pendientes y los ejecuta usando la impresora local.
 * 
 * Se inicia automáticamente con Windows vía la carpeta de Inicio.
 * No requiere abrir nada manualmente.
 */

const https = require('https');
const http  = require('http');
const { execFile } = require('child_process');
const path  = require('path');
const fs    = require('fs');
const os    = require('os');

function loadLocalConfig() {
    const cfgPath = path.join(__dirname, 'print-agent.config.json');
    try {
        if (!fs.existsSync(cfgPath)) return {};
        const raw = fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, '');
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (_) {
        return {};
    }
}

const localConfig = loadLocalConfig();
const serverUrl   = process.argv[2] || localConfig.serverUrl || 'https://makala.maksuites.com.pe';
const agentToken  = (process.env.PRINT_AGENT_TOKEN || localConfig.token || '').trim();
const scriptPath  = path.join(__dirname, 'server', 'utils', 'print_raw.ps1');
const logFile     = path.join(__dirname, 'print-agent.log');

function buildAuthHeaders(extra = {}) {
    const headers = { ...extra };
    if (agentToken) {
        headers['Authorization'] = `Bearer ${agentToken}`;
    }
    return headers;
}
// Bump this version ONLY when print-agent.js has changes that require reinstalling the service.
// The server reads this value directly from this file to know what version to expect.
// v1.4.0 - ping 10s, jitter, precheck local, config & Bearer auth
const AGENT_VERSION = "1.4.0";


// Backoff settings for when server is unreachable
const POLL_INTERVAL_OK    = 0;     // reconnect immediately — long-poll already provides the throttle
const POLL_INTERVAL_ERR   = 1000;  // 1s on first error
const POLL_INTERVAL_MAX   = 30000; // max 30s backoff
const PING_INTERVAL_MS    = 10000; // 10s heartbeat (10x less load than 1s)
let   currentPollInterval = POLL_INTERVAL_OK;
let   authBackoffUntil    = 0;

function nextErrorDelay() {
    currentPollInterval = Math.min((currentPollInterval * 2) || POLL_INTERVAL_ERR, POLL_INTERVAL_MAX);
    return currentPollInterval + Math.floor(Math.random() * 1000);
}

// Watchdog: rastrea el ultimo intento de poll para detectar si el loop se rompio
let lastPollAttempt = Date.now();
const WATCHDOG_INTERVAL = 30 * 1000; // Aumentado a 30s
let isPolling = false; // Flag para prevenir multiples loops concurrentes

// Log to both console and file (max 500KB, then truncate)
function log(msg) {
    const line = `[${new Date().toISOString()}] ${msg}`;
    console.log(line);
    try {
        const stat = fs.existsSync(logFile) ? fs.statSync(logFile) : null;
        if (stat && stat.size > 500 * 1024) {
            fs.writeFileSync(logFile, line + '\n');
        } else {
            fs.appendFileSync(logFile, line + '\n');
        }
    } catch (_) { /* ignore log write errors */ }
}

log('=============================================================');
log('  AGENTE DE IMPRESION LOCAL - GESTION RESTAURANTE');
log(`  Servidor: ${serverUrl}`);
log('=============================================================');

// La configuración de impresoras es GLOBAL y viene desde el servidor con cada job.
// No existe configuración local por PC — cualquier PC puede imprimr usando cualquier impresora registrada.
// El filtro por impresora se hace en el servidor via ?printers=caja,cocina

// Lista de qué keys de impresora gestiona este agente.
// Por defecto gestiona TODAS (no hay filtro local).
function getEnabledLocalPrinters() {
    return null; // null = pedir todos los trabajos al servidor sin filtro
}

function poll() {
    if (isPolling) return;
    isPolling = true;
    lastPollAttempt = Date.now(); // actualizar timestamp para el watchdog
    const client = serverUrl.startsWith('https') ? https : http;
    
    const enabledPrinters = getEnabledLocalPrinters();
    let pendingUrl = `${serverUrl}/api/config/printers/pending?agentId=${encodeURIComponent(os.hostname())}`;
    
    if (enabledPrinters !== null) {
        if (enabledPrinters.length === 0) {
            // No printers configured or all disabled -> wait and retry later
            isPolling = false;
            setTimeout(poll, POLL_INTERVAL_ERR);
            return;
        }
        pendingUrl += `&printers=${enabledPrinters.join(',')}`;
    }

    const urlObj = new URL(pendingUrl);

    const req = client.get(urlObj, { headers: buildAuthHeaders({ 'Cache-Control': 'no-cache' }) }, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
            if (res.statusCode === 401) {
                log('[AUTH] El servidor rechazó el token (revocado o inválido). Reintento en 60s');
                const delay = 60000 + Math.floor(Math.random() * 1000);
                authBackoffUntil = Date.now() + delay;
                isPolling = false;
                setTimeout(poll, delay);
                return;
            }
            if (res.statusCode === 429) {
                const retrySec = parseInt(res.headers['retry-after'], 10);
                const delay = (Number.isFinite(retrySec) && retrySec > 0 ? retrySec : 60) * 1000 + Math.floor(Math.random() * 1000);
                authBackoffUntil = Date.now() + delay;
                log(`[WARN] Rate limit (429). Reintentando en ${(delay / 1000).toFixed(1)}s...`);
                isPolling = false;
                setTimeout(poll, delay);
                return;
            }
            if (res.statusCode !== 200) {
                const delay = nextErrorDelay();
                log(`[WARN] Servidor retorno estado ${res.statusCode}. Reintentando en ${(delay / 1000).toFixed(1)}s...`);
                isPolling = false;
                setTimeout(poll, delay);
                return;
            }

            // Server OK - reset backoff
            currentPollInterval = POLL_INTERVAL_OK;

            try {
                const parsed = JSON.parse(data);

                // Señal de reinicio remoto: el servidor pide que el agente se reinicie
                if (parsed && parsed.restart === true) {
                    log('[INFO] Servidor solicito reinicio del agente. Saliendo para que el Task Scheduler reinicie...');
                    setTimeout(() => process.exit(0), 500);
                    return;
                }

                const jobs = Array.isArray(parsed) ? parsed : (parsed.jobs || []);
                if (jobs && jobs.length > 0) {
                    log(`[INFO] Recibidos ${jobs.length} trabajo(s) de impresion.`);
                    processJobs(jobs); // processJobs clearing isPolling when done
                } else {
                    isPolling = false;
                    setTimeout(poll, currentPollInterval);
                }
            } catch (err) {
                log(`[ERROR] Error al decodificar JSON: ${err.message}`);
                isPolling = false;
                setTimeout(poll, POLL_INTERVAL_ERR);
            }
        });
    });

    req.setTimeout(25000, () => {
        log('[WARN] Timeout de conexion con el servidor. Destruyendo socket...');
        req.destroy();
    });

    req.on('error', (err) => {
        const delay = nextErrorDelay();
        log(`[WARN] Sin conexion (${err.message}). Reintentando en ${(delay / 1000).toFixed(1)}s...`);
        isPolling = false;
        setTimeout(poll, delay);
    });
}

function ackJob(jobId, success, errorMsg) {
    if (!jobId) return;
    const payload = JSON.stringify({ success, error: errorMsg || null });
    const url = `${serverUrl}/api/config/printers/jobs/${jobId}/ack`;
    const urlObj = new URL(url);
    const client = url.startsWith('https') ? https : http;
    const options = {
        method: 'POST',
        hostname: urlObj.hostname,
        port: urlObj.port,
        path: urlObj.pathname,
        headers: buildAuthHeaders({ 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) })
    };
    const req = client.request(options, (res) => { res.resume(); });
    req.on('error', () => {});
    req.setTimeout(4000, () => { req.destroy(); });
    req.write(payload);
    req.end();
}

const IPV4_PORT_RE = /^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)(:(\d{1,5}))?$/;

function validateLocalJob(printerConfig) {
    const type = (printerConfig.type || 'disabled').toLowerCase();
    if (type === 'disabled') {
        return 'printer disabled';
    }
    if (type === 'usb') {
        const p = typeof printerConfig.path === 'string' ? printerConfig.path.trim() : '';
        if (!p) return 'usb_path_empty';
        return null;
    }
    if (type === 'ethernet' || type === 'network') {
        const raw = typeof printerConfig.path === 'string' ? printerConfig.path.trim() : '';
        const match = raw.match(IPV4_PORT_RE);
        if (!match) return `invalid_ip:${raw}`;
        if (match[5]) {
            const port = parseInt(match[5], 10);
            if (port < 1 || port > 65535) return `invalid_ip:${raw}`;
        }
        return null;
    }
    if (type === 'windows_print') {
        const name = typeof printerConfig.printerName === 'string' ? printerConfig.printerName.trim() : '';
        if (!name) return `printer_not_found_on_agent: @${os.hostname()}`;
        if (cachedPrinters.length > 0) {
            const found = cachedPrinters.some(p => p.toLowerCase() === name.toLowerCase());
            if (!found) {
                return `printer_not_found_on_agent:${name} @${os.hostname()}`;
            }
        }
        return null;
    }
    return `invalid_printer_type:${type}`;
}

function processJobs(jobs) {
    if (jobs.length === 0) {
        isPolling = false;
        poll();
        return;
    }

    const job = jobs.shift();
    const printerConfig = job.printerConfig || {};
    const ptype = (printerConfig.type || 'disabled').toUpperCase();
    
    log(`[PRINT] Procesando trabajo #${job.id} (Key: ${job.printerKey || 'caja'}) -> ${ptype}`);

    const precheckError = validateLocalJob(printerConfig);
    if (precheckError) {
        log(`[WARN] Trabajo #${job.id} rechazado en precheck local: ${precheckError}`);
        ackJob(job.id, false, precheckError);
        setTimeout(() => processJobs(jobs), 300);
        return;
    }

    const args = [
        '-WindowStyle', 'Hidden',
        '-NoProfile', '-ExecutionPolicy', 'Bypass',
        '-File', scriptPath,
        '-PrinterType', printerConfig.type || 'disabled',
        '-PrinterPath', printerConfig.path || '',
        '-PrinterName', printerConfig.printerName || '',
        '-HexData', job.hexData
    ];

    execFile('powershell.exe', args, { timeout: 15000, windowsHide: true }, (error, stdout, stderr) => {
        if (error) {
            log(`[ERROR] Trabajo #${job.id} fallo: ${error.message}`);
            if (stderr) log(`[ERROR] Detalle: ${stderr.trim()}`);
            ackJob(job.id, false, error.message);
        } else {
            const info = stdout ? stdout.replace(/[\r\n]+/g, ' ').trim() : '';
            log(`[OK] Trabajo #${job.id} impreso. ${info}`);
            ackJob(job.id, true);
        }
        setTimeout(() => processJobs(jobs), 300);
    });
}


// ─── CLOUD SYNC: REPORTE AL SERVIDOR ───────────────────────────────────────────
// En lugar de escuchar en un puerto local, el agente hace ping a la nube
// enviando la lista de impresoras Windows instaladas en esta PC.

let cachedPrinters = [];

function fetchPrinters() {
    execFile('powershell.exe',
        ['-WindowStyle', 'Hidden', '-NoProfile', '-Command', 'Get-Printer | Select-Object -ExpandProperty Name | ConvertTo-Json'],
        { timeout: 8000, windowsHide: true },
        (err, stdout) => {
            if (!err && stdout.trim()) {
                try {
                    const parsed = JSON.parse(stdout.trim());
                    const allPrinters = Array.isArray(parsed) ? parsed : [parsed];
                    
                    // Filter out common virtual/fake printers to keep UI clean
                    const ignored = [
                        'microsoft print to pdf',
                        'microsoft xps document writer',
                        'fax',
                        'onenote',
                        'onenote (desktop)',
                        'send to onenote',
                        'webex',
                        'anydesk printer'
                    ];
                    
                    cachedPrinters = allPrinters.filter(p => {
                        const name = (p || '').toLowerCase();
                        return !ignored.some(ign => name.includes(ign));
                    });
                } catch (_) {}
            }
        }
    );
}

// Actualizar la lista de impresoras cada 5 minutos (evita saturar la CPU)
setInterval(fetchPrinters, 5 * 60 * 1000);
fetchPrinters();

function pingServer() {
    if (Date.now() < authBackoffUntil) return;
    const payload = JSON.stringify({
        agent: 'RestauranteAgentePrint',
        agentId: os.hostname(),
        version: AGENT_VERSION,
        printers: cachedPrinters
    });

    const url = `${serverUrl}/api/config/printers/agent-ping`;
    const options = {
        method: 'POST',
        headers: buildAuthHeaders({
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload)
        })
    };

    const client = url.startsWith('https') ? https : http;
    const req = client.request(url, options, (res) => {
        if (res.statusCode === 401) {
            authBackoffUntil = Date.now() + 60000 + Math.floor(Math.random() * 1000);
        } else if (res.statusCode === 429) {
            const retrySec = parseInt(res.headers['retry-after'], 10);
            const delay = (Number.isFinite(retrySec) && retrySec > 0 ? retrySec : 60) * 1000 + Math.floor(Math.random() * 1000);
            authBackoffUntil = Date.now() + delay;
        }
        res.resume();
    });

    req.on('error', (e) => {
        // Silently handle ping errors
    });
    
    req.setTimeout(4000, () => {
        req.destroy();
    });

    req.write(payload);
    req.end();
}

// Iniciar reporte a la nube (ping liviano) cada 10 segundos con jitter inicial aleatorio
setTimeout(() => {
    pingServer();
    setInterval(pingServer, PING_INTERVAL_MS);
}, Math.floor(Math.random() * 2000));

// Start polling
poll();

// Watchdog: si poll() no se ha ejecutado en WATCHDOG_INTERVAL ms, lo reinicia automaticamente
// Esto cubre el caso donde el loop de setTimeout se rompe silenciosamente
setInterval(() => {
    // Si esta ocupado procesando trabajos, actualizamos el lastPollAttempt para evitar que el watchdog se dispare
    if (isPolling) {
        lastPollAttempt = Date.now();
    }
    
    const elapsed = Date.now() - lastPollAttempt;
    if (elapsed > WATCHDOG_INTERVAL) {
        log(`[WARN] Watchdog: poll() lleva ${Math.round(elapsed / 1000)}s sin ejecutarse. Reiniciando loop...`);
        isPolling = false; // Reset the flag
        poll();
    }
}, WATCHDOG_INTERVAL);
