// Main Server Entry Point — Multi-SaaS
// Trigger Restart: 9
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { Server } = require('socket.io');
require('dotenv').config();

// =============================================
// FAIL-FAST: Variables de entorno requeridas
// =============================================
const requiredEnv = ['JWT_SECRET', 'SAAS_API_KEY'];
const missingEnv = requiredEnv.filter(k => !process.env[k]);
if (missingEnv.length > 0) {
    console.error(`\u274C FATAL: Variables de entorno requeridas no definidas: ${missingEnv.join(', ')}`);
    console.error('Asegúrate de que el archivo .env esté configurado en el servidor.');
    process.exit(1);
}

const syncDB = require('./sync');
const { sequelize, Tenant, BillingConfig } = require('./models');
const { migrateMypeIgvTo2027 } = require('./utils/igvUtils');

// Middleware
const { tenantMiddleware, requireTenant } = require('./middleware/tenant.middleware');
const { authMiddleware, optionalAuth } = require('./middleware/auth.middleware');

// Routes
const layoutRoutes = require('./routes/layout.routes');
const configRoutes = require('./routes/config.routes');
const authRoutes = require('./routes/auth.routes');
const operationRoutes = require('./routes/operation.routes');
const productRoutes = require('./routes/product.routes');
const attendanceRoutes = require('./routes/attendance.routes');
const userRoutes = require('./routes/user.routes');
const reservationRoutes = require('./routes/reservation.routes');
const recipeRoutes = require('./routes/recipe.routes');
const auditRoutes = require('./routes/audit.routes');
const menuRoutes = require('./routes/menu.routes');
const expenseRoutes = require('./routes/expense.routes');
const accountRoutes = require('./routes/account.routes');
const drinkPromotionRoutes = require('./routes/drink-promotions.routes');
const sessionRoutes = require('./routes/session.routes');
const performanceRoutes = require('./routes/performance.routes');
const revenueRoutes = require('./routes/revenue.routes');
const billingRoutes = require('./routes/billing.routes');
const qrRoutes = require('./routes/qr.routes');
const promotionRoutes = require('./routes/promotion.routes');
const rouletteRoutes = require('./routes/roulette.routes');
const tenantRoutes = require('./routes/tenant.routes');
const superadminRoutes = require('./routes/superadmin.routes');

// Router para rutas del agente de impresion (sin auth de usuario — proceso de sistema)
const express_inner = require('express');
const printerAgentRouter = express_inner.Router();
const { claimJobs, requeueStaleJobs, ackPrintJob, onNewJob } = require('./utils/printer');
const agentRegistry = require('./utils/agentRegistry');
const { createAgentAuthMiddleware, getTenantAuthMode, verifier: agentTokenVerifier } = require('./utils/agentAuthRuntime');
const { parseBearer } = require('./utils/agentAuth');
const { createPairHandler } = require('./utils/agentPairing');
const agentPairHandler = createPairHandler();

const agentAuthWithBind = createAgentAuthMiddleware({ requireAgentBind: true });
const agentAuthTokenOnly = createAgentAuthMiddleware({ requireAgentBind: false });

agentRegistry.startSweeper();

let _lastRequeueAt = 0;
const REQUEUE_THROTTLE_MS = 15000;

async function maybeRequeueStaleJobs() {
    const now = Date.now();
    if (now - _lastRequeueAt < REQUEUE_THROTTLE_MS) return;
    _lastRequeueAt = now;
    try {
        await requeueStaleJobs();
    } catch (err) {
        console.error('[PrintAgent] requeueStaleJobs error:', err.message);
    }
}

printerAgentRouter.post('/config/printers/agent-ping', agentAuthWithBind, (req, res) => {
    try {
        const { agent, agentId, version, printers } = req.body || {};
        if (agent === 'RestauranteAgentePrint') {
            const id = (typeof agentId === 'string' && agentId.trim()) ? agentId.trim() : 'Agente-Desconocido';
            agentRegistry.ping(req.tenant.id, {
                agentId: id,
                version: version || '0.0.0',
                printers: Array.isArray(printers) ? printers : [],
                authenticated: Boolean(req.agentAuth && req.agentAuth.authenticated)
            });
            res.json({ success: true });
        } else {
            res.status(400).json({ error: 'Agente no reconocido.' });
        }
    } catch (err) {
        console.error('[PrintAgent] agent-ping error:', err);
        res.status(500).json({ error: 'Internal print agent error' });
    }
});

// GET pending print jobs — long-polling, DB-backed, estrictamente aislado por tenant
printerAgentRouter.get('/config/printers/pending', agentAuthWithBind, async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const agentId = typeof req.query.agentId === 'string' ? req.query.agentId.trim() : '';

        if (!agentId) {
            return res.status(400).json({ error: 'agentId requerido.' });
        }

        // Verificar si este agente tiene solicitud de reinicio pendiente
        if (agentRegistry.consumeRestart(tenantId, agentId)) {
            return res.json({ restart: true, jobs: [] });
        }

        await maybeRequeueStaleJobs();

        // Intento inmediato en DB (reclamo atómico por tenant + agente)
        let jobs = await claimJobs({ tenantId, agentId });
        if (jobs && jobs.length > 0) {
            return res.json(jobs);
        }

        // Long-polling: espera hasta 8s por un nuevo job de ESTE tenant
        let unsubscribe = () => {};
        const handleNewJob = async () => {
            try {
                jobs = await claimJobs({ tenantId, agentId });
                if (jobs && jobs.length > 0) {
                    clearTimeout(timeoutId);
                    unsubscribe();
                    if (!res.headersSent) res.json(jobs);
                }
            } catch (err) {
                console.error('[PrintAgent] long-poll claim error:', err.message);
            }
        };

        const timeoutId = setTimeout(() => {
            unsubscribe();
            if (!res.headersSent) {
                if (agentRegistry.consumeRestart(tenantId, agentId)) {
                    return res.json({ restart: true, jobs: [] });
                }
                res.json([]);
            }
        }, 8000);

        unsubscribe = onNewJob(tenantId, handleNewJob);

        req.on('close', () => {
            clearTimeout(timeoutId);
            unsubscribe();
        });

    } catch (err) {
        console.error('[PrintAgent] pending error:', err);
        if (!res.headersSent) res.status(500).json({ error: 'Internal print agent error' });
    }
});

// POST ack — el agente llama /api/config/printers/jobs/:id/ack (con el ID en la URL)
printerAgentRouter.post('/config/printers/jobs/:id/ack', agentAuthTokenOnly, async (req, res) => {
    try {
        const jobId = parseInt(req.params.id, 10);
        if (!Number.isFinite(jobId)) {
            return res.status(400).json({ error: 'invalid_job_id' });
        }
        const { success, error: errorMsg } = req.body || {};
        const found = await ackPrintJob(jobId, req.tenant.id, success !== false, errorMsg);
        if (!found) {
            return res.status(404).json({ error: 'job_not_found' });
        }
        res.json({ ok: true });
    } catch (err) {
        console.error('[PrintAgent] ack error:', err);
        res.status(500).json({ error: 'Internal print agent error' });
    }
});


const { Reservation } = require('./models');
const { Op } = require('sequelize');

const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
    : null;

const corsOptions = {
    origin: (origin, callback) => {
        // Peticiones sin origin (cURL, mobile apps, agente de impresión o mismo servidor)
        if (!origin) return callback(null, true);

        if (allowedOrigins) {
            if (allowedOrigins.indexOf(origin) !== -1) {
                return callback(null, true);
            }
        } else {
            // Por defecto: permitir localhost y subdominios de maksuites.com.pe
            if (
                /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ||
                /^https?:\/\/([a-z0-9-]+\.)?maksuites\.com\.pe$/.test(origin)
            ) {
                return callback(null, true);
            }
        }
        callback(new Error('No permitido por la política CORS'));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"]
};

const app = express();
// Verified via VPS check: Cloudflare -> Nginx -> Express (2 proxy hops)
app.set('trust proxy', 2);
const server = http.createServer(app);
const io = new Server(server, {
    cors: corsOptions
});

app.use(cors(corsOptions));
app.use(morgan('dev'));
app.use(express.json());

// Share io instance
app.set('io', io);

// Deep Health & Observability Probe (registrado antes de tenantMiddleware para funcionar incluso si MySQL cae)
app.get('/api/health', async (req, res) => {
    const memory = process.memoryUsage();
    const memMb = {
        rss: `${Math.round(memory.rss / 1024 / 1024)}MB`,
        heapUsed: `${Math.round(memory.heapUsed / 1024 / 1024)}MB`,
        heapTotal: `${Math.round(memory.heapTotal / 1024 / 1024)}MB`
    };

    try {
        await sequelize.authenticate();
        return res.status(200).json({
            status: 'ok',
            service: 'Gestion Restaurante SaaS',
            uptime: `${Math.round(process.uptime())}s`,
            database: 'connected',
            memory: memMb,
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        console.error('[HealthCheck] Error de conexión a base de datos:', error.message);
        return res.status(503).json({
            status: 'degraded',
            service: 'Gestion Restaurante SaaS',
            uptime: `${Math.round(process.uptime())}s`,
            database: 'disconnected',
            memory: memMb,
            timestamp: new Date().toISOString()
        });
    }
});

// =============================================
// GLOBAL MIDDLEWARE: Tenant Resolution
// =============================================
// Resolves tenant from subdomain on ALL requests.
// req.tenant will be null for main domain (landing page).
app.use(tenantMiddleware(Tenant));

// Live State for Client Screen (per tenant, keyed by tenantId)
const clientScreenModes = {};

// Log when a client connects
io.on('connection', (socket) => {
    console.log('New client connected:', socket.id);

    // Join tenant room if tenant info is provided
    socket.on('join_tenant', (tenantId) => {
        if (tenantId) {
            socket.join(`tenant_${tenantId}`);
            console.log(`Socket ${socket.id} joined tenant_${tenantId}`);
            // Sync current screen mode
            const mode = clientScreenModes[tenantId] || 'ads';
            socket.emit('update_client_screen_mode', { mode });
        }
    });

    socket.on('trigger_qr_display', (data) => {
        const tenantId = data?.tenantId;
        if (tenantId) {
            io.to(`tenant_${tenantId}`).emit('show_qr_display');
        } else {
            console.warn('[WebSockets] Emisión global bloqueada por seguridad multi-tenant: show_qr_display');
        }
    });
    socket.on('set_client_screen_mode', (data) => {
        console.log('Setting client screen mode:', data.mode);
        const tenantId = data?.tenantId;
        if (tenantId) {
            clientScreenModes[tenantId] = data.mode;
            io.to(`tenant_${tenantId}`).emit('update_client_screen_mode', { mode: data.mode });
        } else {
            console.warn('[WebSockets] Emisión global bloqueada por seguridad multi-tenant: update_client_screen_mode');
        }
    });
    socket.on('notify_promotions_updated', (data) => {
        console.log('Promotions updated, broadcasting...');
        const tenantId = data?.tenantId;
        if (tenantId) {
            io.to(`tenant_${tenantId}`).emit('promotions_updated');
        } else {
            console.warn('[WebSockets] Emisión global bloqueada por seguridad multi-tenant: promotions_updated');
        }
    });
    socket.on('start_projection', (data) => {
        console.log('Starting projection:', data.promoId);
        const tenantId = data?.tenantId;
        if (tenantId) {
            io.to(`tenant_${tenantId}`).emit('client_start_projection', data);
        } else {
            console.warn('[WebSockets] Emisión global bloqueada por seguridad multi-tenant: client_start_projection');
        }
    });
    socket.on('stop_projection', (data) => {
        console.log('Stopping projection');
        const tenantId = data?.tenantId;
        if (tenantId) {
            io.to(`tenant_${tenantId}`).emit('client_stop_projection');
        } else {
            console.warn('[WebSockets] Emisión global bloqueada por seguridad multi-tenant: client_stop_projection');
        }
    });
    socket.on('report_roulette_winner', (data) => {
        console.log('Roulette winner reported:', data.winnerName);
        const tenantId = data?.tenantId;
        if (tenantId) {
            io.to(`tenant_${tenantId}`).emit('roulette_finished_with_winner', data);
        } else {
            console.warn('[WebSockets] Emisión global bloqueada por seguridad multi-tenant: roulette_finished_with_winner');
        }
    });
    socket.on('disconnect', () => {
        console.log('Client disconnected:', socket.id);
    });
});

// Wire Global Internal Emitter
const appEmitter = require('./utils/emitter');
appEmitter.on('qr_config_changed', (tenantId) => {
    if (tenantId) {
        io.to(`tenant_${tenantId}`).emit('qr_config_changed');
        io.to(`tenant_${tenantId}`).emit('check_active_qr');
    } else {
        console.warn('[WebSockets] Emisión global bloqueada por seguridad multi-tenant: qr_config_changed');
        console.warn('[WebSockets] Emisión global bloqueada por seguridad multi-tenant: check_active_qr');
    }
});
appEmitter.on('promotions_config_changed', (tenantId) => {
    if (tenantId) {
        io.to(`tenant_${tenantId}`).emit('promotions_updated');
    } else {
        console.warn('[WebSockets] Emisión global bloqueada por seguridad multi-tenant: promotions_updated');
    }
});
appEmitter.on('check_active_qr', (tenantId) => {
    if (tenantId) {
        io.to(`tenant_${tenantId}`).emit('check_active_qr');
    } else {
        console.warn('[WebSockets] Emisión global bloqueada por seguridad multi-tenant: check_active_qr');
    }
});

// Middleware for serving static uploads (canonical multi-tenant structure)
const uploadsBaseDir = path.join(__dirname, 'uploads');
app.use('/uploads', (req, res, next) => {
    // Prevent directory traversal attacks
    if (req.url.includes('../') || req.url.includes('..%2F')) {
        return res.status(403).send('Forbidden');
    }

    const decodedPath = decodeURIComponent(req.path);
    const directPath = path.join(uploadsBaseDir, decodedPath);

    if (fs.existsSync(directPath) && fs.statSync(directPath).isFile()) {
        return res.sendFile(directPath);
    }

    // Return 404 for missing static files instead of falling through to SPA index.html
    return res.status(404).send('Archivo no encontrado');
});

// =============================================
// RUTAS PÚBLICAS (No requieren tenant ni auth)
// =============================================
app.use('/api', authRoutes);                          // POST /api/login, POST /api/auth/refresh, GET /api/auth/me
app.use('/api/tenants', tenantRoutes);                // POST /api/tenants/register, GET /api/tenants/check-slug/:slug
app.use('/api/superadmin', superadminRoutes);         // POST /api/superadmin/login, tenant management (no requireTenant)



// =============================================
// DESCARGAS PÚBLICAS DEL AGENTE (sin auth, sin tenant — compatible con nuevas y viejas URLs del instalador)
// =============================================
const sendAgentSetupExe = (req, res) => {
    const fs = require('fs');
    const filePath = require('path').resolve(__dirname, 'bin/MakalaAgentSetup.exe');
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Instalador no encontrado.' });
    res.setHeader('Content-Type', 'application/vnd.microsoft.portable-executable');
    res.setHeader('Content-Disposition', 'attachment; filename="MakalaAgentSetup.exe"');
    fs.createReadStream(filePath).pipe(res);
};
const sendAgentJs = (req, res) => {
    const fs = require('fs');
    const filePath = require('path').resolve(__dirname, '../print-agent.js');
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'print-agent.js no encontrado.' });
    res.setHeader('Content-Type', 'application/javascript');
    res.setHeader('Content-Disposition', 'attachment; filename="print-agent.js"');
    fs.createReadStream(filePath).pipe(res);
};
const sendPrintRawPs1 = (req, res) => {
    const fs = require('fs');
    const filePath = require('path').resolve(__dirname, 'utils/print_raw.ps1');
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'print_raw.ps1 no encontrado.' });
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="print_raw.ps1"');
    fs.createReadStream(filePath).pipe(res);
};
const SLUG_RE = /^[a-z0-9-]+$/;

const sendInstallerPs1 = async (req, res) => {
    try {
        const fs = require('fs');
        const filePath = require('path').resolve(__dirname, '../instalar_servicio_impresion.ps1');
        if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Script no encontrado.' });

        let content = fs.readFileSync(filePath, 'utf8');
        if (req.tenant && req.tenant.slug) {
            const mode = await getTenantAuthMode(req.tenant.id);
            if (mode === 'enforce') {
                // Allow download in enforce mode ONLY if caller presents a valid Bearer token for this tenant (universal .exe flow)
                const rawToken = parseBearer(req.headers['authorization']);
                const check = rawToken ? await agentTokenVerifier.verify(rawToken, req.tenant.id) : { ok: false };
                if (!check.ok) {
                    return res.status(403).json({
                        code: 'AUTH_INSTALLER_REQUIRED',
                        error: 'Este restaurante requiere descargar el instalador autenticado desde el panel.'
                    });
                }
            }
            if (!SLUG_RE.test(req.tenant.slug)) {
                return res.status(400).json({ error: 'invalid_tenant_slug' });
            }
            const baseDomain = (process.env.MAIN_DOMAIN || 'maksuites.com.pe').split(',')[0].trim();
            const tenantUrl = `https://${req.tenant.slug}.${baseDomain}`;
            content = content.replace(/__SERVER_URL__/g, tenantUrl);
        }

        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Disposition', 'attachment; filename="instalar_servicio_impresion.ps1"');
        res.send(content);
    } catch (err) {
        console.error('[PrintAgent] sendInstallerPs1 error:', err);
        res.status(500).json({ error: 'Internal print agent error' });
    }
};

// URLs Nuevas (/api/agent/*)
app.post('/api/agent/pair', agentPairHandler);
app.get('/api/agent/setup-exe', sendAgentSetupExe);
app.get('/api/agent/agent-js', sendAgentJs);
app.get('/api/agent/print-raw-ps1', sendPrintRawPs1);
app.get('/api/agent/installer-ps1', sendInstallerPs1);

// URLs Antiguas (/api/config/printers/*) compatibles con el ejecutable MakalaAgentSetup.exe existente
app.get('/api/config/printers/agent-setup-exe', sendAgentSetupExe);
app.get('/api/config/printers/agent-js', sendAgentJs);
app.get('/api/config/printers/print-raw-ps1', sendPrintRawPs1);
app.get('/api/config/printers/agent-download', sendInstallerPs1);


// =============================================
// RUTAS DE TENANT PÚBLICAS (tenant requerido, sin auth)
// Pantalla cliente, menú, layout de mesas, agente de impresión
// =============================================
app.use('/api', requireTenant, layoutRoutes);         // layout de mesas — pantalla pública del restaurante
app.use('/api', requireTenant, menuRoutes);           // menú digital — puede ser pública
app.use('/api/qrs', requireTenant, qrRoutes);         // pantalla cliente QR — pública
app.use('/api/promotions', requireTenant, promotionRoutes); // promociones para pantalla cliente
app.use('/api/roulette', requireTenant, rouletteRoutes);    // ruleta para pantalla cliente
app.use('/api', requireTenant, revenueRoutes);     // ingresos (tiene apiKeyAuth propio)
app.use('/api', requireTenant, printerAgentRouter);   // agente de impresión local (proceso sistema, sin auth de usuario)
// GET /api/billing/public/:hash — Comprobante público sin autenticación
// Hash: btoa('makala_' + invoiceId). Solo expone esta ruta, no todo billingRoutes.
app.get('/api/billing/public/:hash', requireTenant, async (req, res) => {
    try {
        const { BillingConfig, Invoice } = require('./models');
        const { hash } = req.params;
        let decoded;
        try { decoded = Buffer.from(hash, 'base64').toString('utf8'); } catch (e) {
            return res.status(400).json({ error: 'Hash inválido' });
        }
        const match = decoded.match(/^makala_(\d+)$/);
        if (!match) return res.status(400).json({ error: 'Hash inválido' });

        const invoiceId = parseInt(match[1], 10);
        const invoice = await Invoice.findByPk(invoiceId);
        if (!invoice) return res.status(404).json({ error: 'Comprobante no encontrado' });

        const config = await BillingConfig.findOne({ where: { TenantId: invoice.TenantId } });
        const configData = config
            ? { ruc: config.ruc, razonSocial: config.razonSocial, direccion: config.direccion, igvTasa: config.igvTasa }
            : null;

        res.json({ invoice, config: configData });
    } catch (err) {
        console.error('Error en comprobante público:', err);
        res.status(500).json({ error: err.message });
    }
});


// =============================================
// RUTAS PROTEGIDAS (tenant + auth JWT requeridos)
// =============================================
app.use('/api', requireTenant, authMiddleware, operationRoutes);       // cuentas, órdenes, stock
app.use('/api', requireTenant, authMiddleware, configRoutes);          // configuración del restaurante
app.use('/api', requireTenant, authMiddleware, billingRoutes);         // facturación SUNAT
app.use('/api', requireTenant, authMiddleware, productRoutes);         // productos e ingredientes
app.use('/api', requireTenant, authMiddleware, attendanceRoutes);      // asistencia
app.use('/api', requireTenant, authMiddleware, userRoutes);            // gestión de usuarios
app.use('/api/reservations', requireTenant, authMiddleware, reservationRoutes); // reservas
app.use('/api/stock', requireTenant, authMiddleware, recipeRoutes);   // recetas y stock
app.use('/api', requireTenant, authMiddleware, auditRoutes);          // auditoría
app.use('/api', requireTenant, authMiddleware, expenseRoutes);        // gastos
app.use('/api', requireTenant, authMiddleware, accountRoutes);        // cuentas
app.use('/api', requireTenant, authMiddleware, drinkPromotionRoutes); // promociones de bebidas
app.use('/api', requireTenant, authMiddleware, sessionRoutes);        // sesiones de caja
app.use('/api', requireTenant, authMiddleware, performanceRoutes);    // estadísticas y performance analítico

// Reservation Auto-Release Logic (Run every minute)
setInterval(async () => {
    try {
        const thirtyMinsAgo = new Date(Date.now() - 30 * 60 * 1000);

        await Reservation.update(
            { status: 'no_show' },
            {
                where: {
                    status: 'pending', // or 'confirmed'
                    reservationTime: { [Op.lt]: thirtyMinsAgo }
                }
            }
        );
        // Note: Ideally emit socket event to update Frontend
    } catch (e) {
        console.error("Auto-release error:", e);
    }
}, 60000);

// Serve Frontend (Production)
app.use(express.static(path.join(__dirname, '../client/dist'), {
    setHeaders: (res, filepath) => {
        if (path.basename(filepath) === 'index.html') {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        }
    }
}));

// Fallback for SPA
app.get('*', (req, res) => {
    if (req.path.startsWith('/api')) return res.status(404).json({ message: 'API Not Found' });
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.sendFile(path.join(__dirname, '../client/dist/index.html'));
});

// Start Server & Sync DB
const PORT = process.env.PORT || 3003;
// Wait for DB sync before starting server
syncDB().then(() => {
    // IGV 2027 Auto-Migration (10.5% -> 15% on 2027-01-01 00:00 America/Lima)
    let igv2027MigrationCompleted = false;
    const checkIgv2027Migration = async () => {
        if (igv2027MigrationCompleted) return;
        try {
            const result = await migrateMypeIgvTo2027(BillingConfig);
            if (!result.skipped) {
                igv2027MigrationCompleted = true;
            }
        } catch (err) {
            console.error('[IGV 2027 Migration] Error:', err.message);
        }
    };
    checkIgv2027Migration();
    setInterval(checkIgv2027Migration, 60000);

    server.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
    });
}).catch(err => {
    console.error("Failed to start server:", err);
});
