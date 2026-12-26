'use strict';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const { sequelize, Tenant, Setting, PrintAgentToken, PrintAgentPairingCode } = require('../models');
const configRoutes = require('../routes/config.routes');
const { createPairHandler } = require('./agentPairing');
const { parseBearer } = require('./agentAuth');
const { verifier, getTenantAuthMode, invalidateTenantAuthMode, resetRuntimeState } = require('./agentAuthRuntime');

function buildTestApp(tenantA) {
    const app = express();
    app.use(express.json());

    const pairHandler = createPairHandler({ maxFailuresPerMin: 5 });
    app.post('/api/agent/pair', pairHandler);

    // Mirror sendInstallerPs1 enforce check with Bearer allowance (B1)
    app.get('/api/agent/installer-ps1', async (req, res) => {
        req.tenant = tenantA;
        const mode = await getTenantAuthMode(req.tenant.id);
        if (mode === 'enforce') {
            const rawToken = parseBearer(req.headers['authorization']);
            const check = rawToken ? await verifier.verify(rawToken, req.tenant.id) : { ok: false };
            if (!check.ok) {
                return res.status(403).json({ code: 'AUTH_INSTALLER_REQUIRED' });
            }
        }
        const scriptPath = path.resolve(__dirname, '../../instalar_servicio_impresion.ps1');
        res.setHeader('Content-Type', 'application/octet-stream');
        res.send(fs.readFileSync(scriptPath, 'utf8'));
    });

    // Admin routes
    app.use('/api', (req, res, next) => {
        req.tenant = tenantA;
        req.user = { id: 1, role: 'admin' };
        next();
    }, configRoutes);

    return { app, pairHandler };
}

function request(baseUrl, method, urlPath, { body, token } = {}) {
    return new Promise((resolve, reject) => {
        const url = new URL(urlPath, baseUrl);
        const payload = body !== undefined ? JSON.stringify(body) : null;
        const headers = {};
        if (token) headers['Authorization'] = `Bearer ${token}`;
        if (payload !== null) {
            headers['Content-Type'] = 'application/json';
            headers['Content-Length'] = Buffer.byteLength(payload);
        }
        const req = http.request(url, { method, headers }, (res) => {
            let raw = '';
            res.on('data', chunk => { raw += chunk; });
            res.on('end', () => {
                let parsed = raw;
                if ((res.headers['content-type'] || '').includes('application/json')) {
                    try { parsed = JSON.parse(raw); } catch (_) {}
                }
                resolve({ status: res.statusCode, headers: res.headers, body: parsed, raw });
            });
        });
        req.on('error', reject);
        if (payload !== null) req.write(payload);
        req.end();
    });
}

describe('agentPairing integration (SQLite)', () => {
    let tenantA;
    let server;
    let baseUrl;
    let pairHandler;

    before(async () => {
        await sequelize.sync({ force: true });
        tenantA = await Tenant.create({ name: 'El Makala', slug: 'makala', ownerEmail: 'a@test.com', status: 'active' });
        const built = buildTestApp(tenantA);
        pairHandler = built.pairHandler;
        await new Promise((resolve) => {
            server = built.app.listen(0, '127.0.0.1', () => {
                baseUrl = `http://127.0.0.1:${server.address().port}`;
                resolve();
            });
        });
    });

    beforeEach(async () => {
        await PrintAgentPairingCode.destroy({ where: {} });
        await PrintAgentToken.destroy({ where: {} });
        await Setting.destroy({ where: {} });
        resetRuntimeState();
        pairHandler.limiter.reset('127.0.0.1');
        pairHandler.limiter.reset('::ffff:127.0.0.1');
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

    it('(a, b) generates 6-char code, pairs once into a bound PrintAgentToken, and rejects reuse', async () => {
        const gen = await request(baseUrl, 'POST', '/api/config/printers/pairing-code', {
            body: { label: 'PC Caja' }
        });
        assert.equal(gen.status, 201);
        assert.match(gen.body.code, /^[A-Z2-9]{3}-[A-Z2-9]{3}$/);

        const pair1 = await request(baseUrl, 'POST', '/api/agent/pair', {
            body: { code: gen.body.code.toLowerCase(), agentId: 'DESKTOP-CAJA' }
        });
        assert.equal(pair1.status, 200);
        assert.equal(pair1.body.serverUrl, 'https://makala.maksuites.com.pe');
        assert.equal(pair1.body.tenantName, 'El Makala');
        assert.ok(pair1.body.token.startsWith('pa_'));

        const tokens = await PrintAgentToken.findAll({ where: { TenantId: tenantA.id } });
        assert.equal(tokens.length, 1);
        assert.equal(tokens[0].agentId, 'DESKTOP-CAJA');
        assert.equal(tokens[0].label, 'PC Caja');

        // Reuse attempt must fail
        const pair2 = await request(baseUrl, 'POST', '/api/agent/pair', {
            body: { code: gen.body.code, agentId: 'DESKTOP-OTRA' }
        });
        assert.equal(pair2.status, 401);
    });

    it('(c) rejects expired pairing code with 401', async () => {
        const gen = await request(baseUrl, 'POST', '/api/config/printers/pairing-code', {
            body: { label: 'PC Exp' }
        });
        await PrintAgentPairingCode.update(
            { expiresAt: new Date(Date.now() - 5000) },
            { where: { TenantId: tenantA.id } }
        );

        const res = await request(baseUrl, 'POST', '/api/agent/pair', {
            body: { code: gen.body.code, agentId: 'PC-1' }
        });
        assert.equal(res.status, 401);
    });

    it('(d) rate-limits after 5 failed pairing attempts with 429', async () => {
        for (let i = 0; i < 5; i++) {
            const r = await request(baseUrl, 'POST', '/api/agent/pair', {
                body: { code: 'AAA-222', agentId: 'PC-1' }
            });
            assert.equal(r.status, 401);
        }
        const blocked = await request(baseUrl, 'POST', '/api/agent/pair', {
            body: { code: 'AAA-222', agentId: 'PC-1' }
        });
        assert.equal(blocked.status, 429);
        assert.equal(blocked.headers['retry-after'], '60');
    });

    it('(e) in enforce mode, installer-ps1 returns 403 without Bearer and 200 with newly paired Bearer (B1)', async () => {
        await Setting.create({ key: 'agent_auth_mode', TenantId: tenantA.id, value: 'enforce' });
        invalidateTenantAuthMode(tenantA.id);

        const noAuth = await request(baseUrl, 'GET', '/api/agent/installer-ps1');
        assert.equal(noAuth.status, 403);

        const gen = await request(baseUrl, 'POST', '/api/config/printers/pairing-code', {
            body: { label: 'PC Enforce' }
        });
        const paired = await request(baseUrl, 'POST', '/api/agent/pair', {
            body: { code: gen.body.code, agentId: 'PC-ENFORCE' }
        });
        assert.equal(paired.status, 200);

        const withAuth = await request(baseUrl, 'GET', '/api/agent/installer-ps1', {
            token: paired.body.token
        });
        assert.equal(withAuth.status, 200);
        assert.ok(withAuth.raw.includes('RestauranteAgentePrint'));
    });
});
