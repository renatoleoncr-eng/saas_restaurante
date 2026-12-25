'use strict';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const express = require('express');

const { sequelize, Tenant, Setting, PrintAgentToken } = require('../models');
const configRoutes = require('../routes/config.routes');
const agentRegistry = require('./agentRegistry');
const { verifier, resetRuntimeState } = require('./agentAuthRuntime');

function buildAdminTestApp(tenantsBySlug) {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        const slug = req.headers['x-tenant-slug'];
        req.tenant = tenantsBySlug.get(slug) || { id: 9999, slug: slug || '' };
        req.user = {
            id: 1,
            role: req.headers['x-test-role'] || 'admin'
        };
        next();
    });
    app.use('/api', configRoutes);
    return app;
}

function request(baseUrl, method, path, { tenantSlug = 'rest-a', role = 'admin', body } = {}) {
    return new Promise((resolve, reject) => {
        const url = new URL(path, baseUrl);
        const payload = body !== undefined ? JSON.stringify(body) : null;
        const headers = {
            'x-tenant-slug': tenantSlug,
            'x-test-role': role
        };
        if (payload !== null) {
            headers['Content-Type'] = 'application/json';
            headers['Content-Length'] = Buffer.byteLength(payload);
        }
        const req = http.request(url, { method, headers }, (res) => {
            let raw = '';
            res.on('data', chunk => { raw += chunk; });
            res.on('end', () => {
                let parsed = raw;
                const ct = res.headers['content-type'] || '';
                if (ct.includes('application/json')) {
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

describe('printAgentAdmin API integration (SQLite)', () => {
    let tenantA;
    let tenantB;
    let server;
    let baseUrl;

    before(async () => {
        await sequelize.sync({ force: true });
        tenantA = await Tenant.create({ name: 'Rest A', slug: 'rest-a', ownerEmail: 'a@test.com', status: 'active' });
        tenantB = await Tenant.create({ name: 'Rest B', slug: 'rest-b', ownerEmail: 'b@test.com', status: 'active' });

        const map = new Map([
            ['rest-a', tenantA],
            ['rest-b', tenantB],
            ['bad$slug', { id: tenantA.id, slug: 'bad$slug' }]
        ]);
        const app = buildAdminTestApp(map);
        await new Promise((resolve) => {
            server = app.listen(0, '127.0.0.1', () => {
                baseUrl = `http://127.0.0.1:${server.address().port}`;
                resolve();
            });
        });
    });

    beforeEach(async () => {
        await PrintAgentToken.destroy({ where: {} });
        await Setting.destroy({ where: {} });
        agentRegistry.clearAll();
        resetRuntimeState();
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

    it('(a) POST agent-tokens returns secret ONCE; GET agent-tokens never leaks token or tokenHash', async () => {
        const created = await request(baseUrl, 'POST', '/api/config/printers/agent-tokens', {
            body: { label: 'PC Caja' }
        });
        assert.equal(created.status, 201);
        assert.ok(created.body.token.startsWith('pa_'));
        assert.equal(created.body.tokenPrefix, created.body.token.slice(0, 11));

        const listed = await request(baseUrl, 'GET', '/api/config/printers/agent-tokens');
        assert.equal(listed.status, 200);
        assert.equal(listed.body.length, 1);
        assert.equal(listed.body[0].token, undefined);
        assert.equal(listed.body[0].tokenHash, undefined);
        assert.equal(listed.raw.includes(created.body.token), false);
    });

    it('(b) non-admin roles (waiter/cashier) receive 403 on all admin endpoints', async () => {
        for (const role of ['waiter', 'cashier']) {
            assert.equal((await request(baseUrl, 'POST', '/api/config/printers/agent-tokens', { role, body: { label: 'X' } })).status, 403);
            assert.equal((await request(baseUrl, 'GET', '/api/config/printers/agent-tokens', { role })).status, 403);
            assert.equal((await request(baseUrl, 'DELETE', '/api/config/printers/agent-tokens/1', { role })).status, 403);
            assert.equal((await request(baseUrl, 'GET', '/api/config/printers/agent-auth-mode', { role })).status, 403);
            assert.equal((await request(baseUrl, 'PUT', '/api/config/printers/agent-auth-mode', { role, body: { mode: 'enforce' } })).status, 403);
            assert.equal((await request(baseUrl, 'POST', '/api/config/printers/agent-installer', { role, body: { label: 'X' } })).status, 403);
        }
    });

    it('(c) enforces max 20 active tokens per tenant (21st returns 409)', async () => {
        for (let i = 1; i <= 20; i++) {
            const r = await request(baseUrl, 'POST', '/api/config/printers/agent-tokens', {
                body: { label: `PC-${i}` }
            });
            assert.equal(r.status, 201);
        }
        const over = await request(baseUrl, 'POST', '/api/config/printers/agent-tokens', {
            body: { label: 'PC-21' }
        });
        assert.equal(over.status, 409);
        assert.equal(over.body.error, 'TOKEN_LIMIT_REACHED');
    });

    it('(d) DELETE soft-revokes, invalidates verifier cache, and cannot revoke another tenant token', async () => {
        const created = await request(baseUrl, 'POST', '/api/config/printers/agent-tokens', {
            body: { label: 'PC Caja' }
        });
        const tok = created.body.token;
        const id = created.body.id;

        // Warm verifier cache
        assert.equal((await verifier.verify(tok, tenantA.id)).ok, true);

        // Tenant B cannot revoke Tenant A's token
        const cross = await request(baseUrl, 'DELETE', `/api/config/printers/agent-tokens/${id}`, {
            tenantSlug: 'rest-b'
        });
        assert.equal(cross.status, 404);

        // Tenant A revokes -> verifier immediately rejects
        const del = await request(baseUrl, 'DELETE', `/api/config/printers/agent-tokens/${id}`);
        assert.equal(del.status, 200);
        const afterRevoke = await verifier.verify(tok, tenantA.id);
        assert.equal(afterRevoke.ok, false);
        assert.equal(afterRevoke.reason, 'revoked');
    });

    it('(e) PUT agent-auth-mode enforce returns 409 with unauthenticated active agent, 200 with force=true', async () => {
        agentRegistry.ping(tenantA.id, { agentId: 'PC-LEGACY', version: '1.3.1', printers: [], authenticated: false });

        const blocked = await request(baseUrl, 'PUT', '/api/config/printers/agent-auth-mode', {
            body: { mode: 'enforce', force: false }
        });
        assert.equal(blocked.status, 409);
        assert.deepEqual(blocked.body.agents, ['PC-LEGACY']);

        const forced = await request(baseUrl, 'PUT', '/api/config/printers/agent-auth-mode', {
            body: { mode: 'enforce', force: true }
        });
        assert.equal(forced.status, 200);
        assert.equal(forced.body.mode, 'enforce');
    });

    it('(f) POST agent-installer embeds https://<slug>.<MAIN_DOMAIN> and token with Cache-Control: no-store, rejects invalid slug', async () => {
        const res = await request(baseUrl, 'POST', '/api/config/printers/agent-installer', {
            body: { label: 'PC Barra' }
        });
        assert.equal(res.status, 200);
        assert.equal(res.headers['cache-control'], 'no-store');
        assert.ok(res.raw.includes('https://rest-a.maksuites.com.pe'));
        assert.equal(res.raw.includes('__SERVER_URL__'), false);
        assert.equal(res.raw.includes('__AGENT_TOKEN__'), false);
        assert.match(res.raw, /\$AgentToken = "pa_[A-Za-z0-9_-]+"/);

        const badSlug = await request(baseUrl, 'POST', '/api/config/printers/agent-installer', {
            tenantSlug: 'bad$slug',
            body: { label: 'PC Hack' }
        });
        assert.equal(badSlug.status, 400);
        assert.equal(badSlug.body.error, 'invalid_tenant_slug');
    });
});
