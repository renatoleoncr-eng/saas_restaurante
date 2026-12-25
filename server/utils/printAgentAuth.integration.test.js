'use strict';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const express = require('express');

process.env.FORCE_PRINT_QUEUE = 'true';

const { sequelize, Tenant, Setting, PrintJob, PrintAgentToken } = require('../models');
const { generateToken } = require('./agentAuth');
const {
    verifier,
    rateLimiter,
    invalidateTenantAuthMode,
    createAgentAuthMiddleware,
    resetRuntimeState
} = require('./agentAuthRuntime');
const { sendToPrinter, claimJobs, ackPrintJob } = require('./printer');
const agentRegistry = require('./agentRegistry');

function buildTestApp(tenantsBySlug) {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        const slug = req.headers['x-tenant-slug'];
        req.tenant = tenantsBySlug.get(slug) || null;
        if (!req.tenant) return res.status(400).json({ error: 'TENANT_REQUIRED' });
        next();
    });

    const printerAgentRouter = express.Router();
    const authWithBind = createAgentAuthMiddleware({ requireAgentBind: true });
    const authTokenOnly = createAgentAuthMiddleware({ requireAgentBind: false });

    printerAgentRouter.post('/config/printers/agent-ping', authWithBind, (req, res) => {
        const { agentId, version, printers } = req.body || {};
        agentRegistry.ping(req.tenant.id, {
            agentId,
            version: version || '1.4.0',
            printers: printers || [],
            authenticated: Boolean(req.agentAuth && req.agentAuth.authenticated)
        });
        res.json({ success: true, authenticated: req.agentAuth.authenticated });
    });

    printerAgentRouter.get('/config/printers/pending', authWithBind, async (req, res) => {
        const jobs = await claimJobs({ tenantId: req.tenant.id, agentId: req.query.agentId });
        res.json(jobs);
    });

    printerAgentRouter.post('/config/printers/jobs/:id/ack', authTokenOnly, async (req, res) => {
        const ok = await ackPrintJob(parseInt(req.params.id, 10), req.tenant.id, req.body?.success !== false, req.body?.error);
        if (!ok) return res.status(404).json({ error: 'job_not_found' });
        res.json({ ok: true });
    });

    // Mirror exact mounting order of server/index.js: printerAgentRouter mounted at '/api' BEFORE user routes
    app.use('/api', printerAgentRouter);

    // Unrelated user/public routes after printerAgentRouter
    app.post('/api/auth/login', (req, res) => res.status(200).json({ route: 'login_reached' }));
    app.get('/api/layout', (req, res) => res.status(200).json({ route: 'layout_reached' }));

    return app;
}

function requestJson(baseUrl, method, path, { tenantSlug, token, body, ip } = {}) {
    return new Promise((resolve, reject) => {
        const url = new URL(path, baseUrl);
        const payload = body !== undefined ? JSON.stringify(body) : null;
        const headers = { 'x-tenant-slug': tenantSlug };
        if (token) headers['Authorization'] = `Bearer ${token}`;
        if (ip) headers['x-forwarded-for'] = ip;
        if (payload !== null) {
            headers['Content-Type'] = 'application/json';
            headers['Content-Length'] = Buffer.byteLength(payload);
        }
        const req = http.request(url, { method, headers }, (res) => {
            let raw = '';
            res.on('data', chunk => { raw += chunk; });
            res.on('end', () => {
                let parsed = raw;
                try { parsed = JSON.parse(raw); } catch (_) {}
                resolve({ status: res.statusCode, headers: res.headers, body: parsed });
            });
        });
        req.on('error', reject);
        if (payload !== null) req.write(payload);
        req.end();
    });
}

describe('printAgentAuth middleware integration (SQLite)', () => {
    let tenantA;
    let tenantB;
    let server;
    let baseUrl;

    before(async () => {
        await sequelize.sync({ force: true });
        tenantA = await Tenant.create({ name: 'Rest A', slug: 'rest-a', ownerEmail: 'a@test.com', status: 'active' });
        tenantB = await Tenant.create({ name: 'Rest B', slug: 'rest-b', ownerEmail: 'b@test.com', status: 'active' });

        const map = new Map([['rest-a', tenantA], ['rest-b', tenantB]]);
        const app = buildTestApp(map);
        await new Promise((resolve) => {
            server = app.listen(0, '127.0.0.1', () => {
                baseUrl = `http://127.0.0.1:${server.address().port}`;
                resolve();
            });
        });
    });

    beforeEach(async () => {
        await PrintJob.destroy({ where: {} });
        await PrintAgentToken.destroy({ where: {} });
        await Setting.destroy({ where: {} });
        agentRegistry.clearAll();
        resetRuntimeState();
        rateLimiter.reset(`${tenantA.id}:127.0.0.1`);
        rateLimiter.reset(`${tenantA.id}:::ffff:127.0.0.1`);
        rateLimiter.reset(`${tenantB.id}:127.0.0.1`);
        rateLimiter.reset(`${tenantB.id}:::ffff:127.0.0.1`);
    });

    after(async () => {
        if (server) {
            server.closeAllConnections?.();
            await new Promise(r => server.close(r));
        }
        await sequelize.close();
        if (process.env.E2E_SQLITE_PATH && fs.existsSync(process.env.E2E_SQLITE_PATH)) {
            try { fs.unlinkSync(process.env.E2E_SQLITE_PATH); } catch (_) {}
        }
    });

    async function setMode(tenantId, mode) {
        await Setting.create({ key: 'agent_auth_mode', TenantId: tenantId, value: mode });
        invalidateTenantAuthMode(tenantId);
    }

    it('(a, b, c) valid token works for Tenant A, fails on Tenant B, and fails immediately after revoke+invalidate', async () => {
        const gen = generateToken();
        const row = await PrintAgentToken.create({
            label: 'PC Caja',
            tokenHash: gen.tokenHash,
            tokenPrefix: gen.tokenPrefix,
            TenantId: tenantA.id
        });

        // (a) Valid on tenant A
        const resA = await requestJson(baseUrl, 'GET', '/api/config/printers/pending?agentId=PC-CAJA', {
            tenantSlug: 'rest-a',
            token: gen.token
        });
        assert.equal(resA.status, 200);

        // (b) Same token on tenant B -> 401
        const resB = await requestJson(baseUrl, 'GET', '/api/config/printers/pending?agentId=PC-CAJA', {
            tenantSlug: 'rest-b',
            token: gen.token
        });
        assert.equal(resB.status, 401);
        assert.equal(resB.body.code, 'AGENT_TOKEN_INVALID');

        // (c) Revoked + invalidate -> immediate 401 even though cached
        await row.update({ revokedAt: new Date() });
        verifier.invalidate(gen.tokenHash);
        const resRev = await requestJson(baseUrl, 'GET', '/api/config/printers/pending?agentId=PC-CAJA', {
            tenantSlug: 'rest-a',
            token: gen.token
        });
        assert.equal(resRev.status, 401);
        assert.equal(resRev.body.code, 'AGENT_TOKEN_INVALID');
    });

    it('(d, e, f) warn without token -> 200 unauthenticated; enforce without token -> 401; warn with garbage -> 401', async () => {
        await setMode(tenantA.id, 'warn');

        // (d) warn + no token
        const pingWarn = await requestJson(baseUrl, 'POST', '/api/config/printers/agent-ping', {
            tenantSlug: 'rest-a',
            body: { agent: 'RestauranteAgentePrint', agentId: 'PC-OLD', version: '1.3.1', printers: [] }
        });
        assert.equal(pingWarn.status, 200);
        assert.equal(agentRegistry.listActive(tenantA.id)[0].authenticated, false);

        // (f) warn + garbage token -> STILL 401
        const badWarn = await requestJson(baseUrl, 'GET', '/api/config/printers/pending?agentId=PC-OLD', {
            tenantSlug: 'rest-a',
            token: 'pa_garbage_invalid'
        });
        assert.equal(badWarn.status, 401);
        assert.equal(badWarn.body.code, 'AGENT_TOKEN_INVALID');

        // (e) enforce + no token -> 401 AGENT_TOKEN_REQUIRED
        await Setting.destroy({ where: { key: 'agent_auth_mode', TenantId: tenantA.id } });
        await setMode(tenantA.id, 'enforce');
        const noTokEnforce = await requestJson(baseUrl, 'GET', '/api/config/printers/pending?agentId=PC-OLD', {
            tenantSlug: 'rest-a'
        });
        assert.equal(noTokEnforce.status, 401);
        assert.equal(noTokEnforce.body.code, 'AGENT_TOKEN_REQUIRED');
    });

    it('(g) rejects agent_mismatch when same token is used from a different hostname', async () => {
        const gen = generateToken();
        await PrintAgentToken.create({
            label: 'PC Caja',
            tokenHash: gen.tokenHash,
            tokenPrefix: gen.tokenPrefix,
            TenantId: tenantA.id
        });

        const first = await requestJson(baseUrl, 'GET', '/api/config/printers/pending?agentId=PC-UNO', {
            tenantSlug: 'rest-a',
            token: gen.token
        });
        assert.equal(first.status, 200);

        const second = await requestJson(baseUrl, 'GET', '/api/config/printers/pending?agentId=PC-DOS', {
            tenantSlug: 'rest-a',
            token: gen.token
        });
        assert.equal(second.status, 401);
        assert.equal(second.body.code, 'AGENT_MISMATCH');
    });

    it('(h) returns 429 with Retry-After after 20 failed attempts', async () => {
        await setMode(tenantA.id, 'enforce');
        for (let i = 0; i < 20; i++) {
            const r = await requestJson(baseUrl, 'GET', '/api/config/printers/pending?agentId=PC-1', {
                tenantSlug: 'rest-a',
                token: 'pa_bad_' + i
            });
            assert.equal(r.status, 401);
        }
        const blocked = await requestJson(baseUrl, 'GET', '/api/config/printers/pending?agentId=PC-1', {
            tenantSlug: 'rest-a',
            token: 'pa_bad_21'
        });
        assert.equal(blocked.status, 429);
        assert.equal(blocked.headers['retry-after'], '60');
    });

    it('(i, j) enforce mode does NOT affect unrelated /api/* routes AND ack without agentId returns 200', async () => {
        await setMode(tenantA.id, 'enforce');

        // (i) Unrelated /api/auth/login and /api/layout are never blocked by agent middleware
        const loginRes = await requestJson(baseUrl, 'POST', '/api/auth/login', { tenantSlug: 'rest-a', body: {} });
        assert.equal(loginRes.status, 200);
        assert.equal(loginRes.body.route, 'login_reached');

        const layoutRes = await requestJson(baseUrl, 'GET', '/api/layout', { tenantSlug: 'rest-a' });
        assert.equal(layoutRes.status, 200);

        // (j) Valid token on /ack WITHOUT agentId returns 200
        const gen = generateToken();
        await PrintAgentToken.create({
            label: 'PC Caja',
            tokenHash: gen.tokenHash,
            tokenPrefix: gen.tokenPrefix,
            agentId: 'PC-CAJA',
            TenantId: tenantA.id
        });
        const job = await sendToPrinter(
            'cocina',
            { type: 'ethernet', path: '192.168.1.50', TenantId: tenantA.id },
            '1b40'
        );
        const ackRes = await requestJson(baseUrl, 'POST', `/api/config/printers/jobs/${job.jobId}/ack`, {
            tenantSlug: 'rest-a',
            token: gen.token,
            body: { success: true }
        });
        assert.equal(ackRes.status, 200);
        assert.equal(ackRes.body.ok, true);
    });
});
