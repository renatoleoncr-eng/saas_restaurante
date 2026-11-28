const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { createTestServer } = require('./helpers/testApp');

async function apiJson(baseUrl, path, { method = 'GET', token, tenantSlug = 'makala', body } = {}) {
    const headers = { 'X-Tenant-Slug': tenantSlug };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let json = null;
    try {
        json = text ? JSON.parse(text) : null;
    } catch (_) {
        json = text;
    }
    return { status: res.status, data: json };
}

test('Test 1: Fresh DB Seed & idx_orders_tenant_status Composite Index', async () => {
    const srv = await createTestServer();
    try {
        const { User } = srv.models;
        const cocinaUser = await User.findOne({ where: { username: 'cocina' } });
        assert.ok(cocinaUser, 'cocina seed user must exist');
        assert.equal(cocinaUser.role, 'cocina/barra');

        const [indexList] = await srv.sequelize.query("PRAGMA index_list('Orders');");
        const compositeIdx = indexList.find((idx) => idx.name === 'idx_orders_tenant_status');
        assert.ok(compositeIdx, 'idx_orders_tenant_status must exist on Orders');

        const [indexCols] = await srv.sequelize.query("PRAGMA index_info('idx_orders_tenant_status');");
        assert.deepEqual(
            indexCols.map((c) => c.name),
            ['TenantId', 'status']
        );
    } finally {
        await srv.close();
    }
});

test('Test 2: Pre-Sync Legacy kitchen Migration & Stale JWT Role Sync', async () => {
    const srv = await createTestServer({
        beforeSync: async (sequelize, models) => {
            await models.Tenant.sync();
            await models.User.sync();
            const tenant = await models.Tenant.create({
                name: 'Legacy Resto',
                slug: 'legacy',
                ownerEmail: 'owner@legacy.test',
                plan: 'pago',
                status: 'active'
            });
            const hashed = await bcrypt.hash('123', 10);
            await sequelize.query(
                `INSERT INTO Users (username, password, role, displayName, requirePinPrompt, active, TenantId, createdAt, updatedAt)
                 VALUES ('legacy_cook', ?, 'kitchen', 'Cocinero Legacy', 0, 1, ?, datetime('now'), datetime('now'))`,
                { replacements: [hashed, tenant.id] }
            );
        }
    });

    try {
        const [kitchenCountRows] = await srv.sequelize.query(
            "SELECT COUNT(*) AS cnt FROM Users WHERE role = 'kitchen';"
        );
        assert.equal(Number(kitchenCountRows[0].cnt), 0);

        const migratedUser = await srv.models.User.findOne({ where: { username: 'legacy_cook' } });
        assert.ok(migratedUser);
        assert.equal(migratedUser.role, 'cocina/barra');

        const staleToken = jwt.sign(
            {
                id: migratedUser.id,
                username: migratedUser.username,
                role: 'kitchen',
                displayName: migratedUser.displayName,
                tenantId: migratedUser.TenantId,
                requirePinPrompt: false
            },
            process.env.JWT_SECRET,
            { expiresIn: '24h' }
        );

        const pendingRes = await apiJson(srv.baseUrl, '/api/orders/pending', {
            token: staleToken,
            tenantSlug: 'legacy'
        });
        assert.equal(pendingRes.status, 200);
        assert.deepEqual(pendingRes.data, { items: [], counts: { cocina: 0, barra: 0, total: 0 } });
    } finally {
        await srv.close();
    }
});

test('Test 3: RBAC on KDS & User Routes + Role Allowlist Validation', async () => {
    const srv = await createTestServer();
    try {
        const { Tenant, User, Area, Table, Account, Product, Order } = srv.models;
        const tenant = await Tenant.findOne({ where: { slug: 'makala' } });
        assert.ok(tenant);

        const admin = await User.findOne({ where: { username: 'admin', TenantId: tenant.id } });
        const waiter = await User.findOne({ where: { username: 'mesero', TenantId: tenant.id } });
        const cocina = await User.findOne({ where: { username: 'cocina', TenantId: tenant.id } });
        const cashier = await User.findOne({ where: { username: 'caja', TenantId: tenant.id } });

        await waiter.update({ pin: '1111' });

        const area = await Area.create({ name: 'Salón', TenantId: tenant.id });
        const table = await Table.create({ number: 'M1', status: 'occupied', AreaId: area.id, TenantId: tenant.id });
        const account = await Account.create({ TableId: table.id, status: 'open', TenantId: tenant.id });
        const dish = await Product.create({ name: 'Lomo', price: 35, type: 'dish', isStockManaged: false, TenantId: tenant.id });
        const order = await Order.create({
            AccountId: account.id,
            ProductId: dish.id,
            quantity: 1,
            status: 'pending',
            UserId: waiter.id,
            TenantId: tenant.id
        });

        const adminToken = srv.generateToken(admin, tenant.id);
        const cocinaToken = srv.generateToken(cocina, tenant.id);
        const waiterToken = srv.generateToken(waiter, tenant.id);
        const cashierToken = srv.generateToken(cashier, tenant.id);

        // KDS endpoints: admin & cocina/barra -> 200; waiter & cashier -> 403
        for (const [label, token, expected] of [
            ['admin', adminToken, 200],
            ['cocina/barra', cocinaToken, 200],
            ['waiter', waiterToken, 403],
            ['cashier', cashierToken, 403]
        ]) {
            const getRes = await apiJson(srv.baseUrl, '/api/orders/pending', { token });
            assert.equal(getRes.status, expected, `GET /orders/pending for ${label}`);

            const putRes = await apiJson(srv.baseUrl, `/api/orders/${order.id}/status`, {
                method: 'PUT',
                token,
                body: { status: 'preparing' }
            });
            assert.equal(putRes.status, expected, `PUT /orders/:id/status for ${label}`);
        }

        // User CRUD: only admin -> 200; non-admin -> 403
        for (const [label, token] of [
            ['waiter', waiterToken],
            ['cashier', cashierToken],
            ['cocina/barra', cocinaToken]
        ]) {
            const listRes = await apiJson(srv.baseUrl, '/api/users', { token });
            // GET /users se mantiene abierto (QrManagement lo usa para meseros/cajeros) — no regresión R4
            assert.equal(listRes.status, 200, `GET /users for ${label}`);

            const createRes = await apiJson(srv.baseUrl, '/api/users', {
                method: 'POST',
                token,
                body: { username: `u_${label}`, password: '123', role: 'waiter' }
            });
            assert.equal(createRes.status, 403, `POST /users for ${label}`);

            const updateRes = await apiJson(srv.baseUrl, `/api/users/${waiter.id}`, {
                method: 'PUT',
                token,
                body: { displayName: 'Hack' }
            });
            assert.equal(updateRes.status, 403, `PUT /users/:id for ${label}`);

            const delRes = await apiJson(srv.baseUrl, `/api/users/${waiter.id}`, {
                method: 'DELETE',
                token
            });
            assert.equal(delRes.status, 403, `DELETE /users/:id for ${label}`);

            const reactivateRes = await apiJson(srv.baseUrl, `/api/users/${waiter.id}/reactivate`, {
                method: 'PUT',
                token
            });
            assert.equal(reactivateRes.status, 403, `PUT /users/:id/reactivate for ${label}`);
        }

        // Admin user CRUD + role allowlist validation
        const adminList = await apiJson(srv.baseUrl, '/api/users', { token: adminToken });
        assert.equal(adminList.status, 200);
        assert.ok(Array.isArray(adminList.data));

        for (const badRole of ['kitchen', 'invalid']) {
            const badCreate = await apiJson(srv.baseUrl, '/api/users', {
                method: 'POST',
                token: adminToken,
                body: { username: `bad_${badRole}`, password: '123', role: badRole }
            });
            assert.equal(badCreate.status, 400, `POST /users rejects ${badRole}`);

            const badUpdate = await apiJson(srv.baseUrl, `/api/users/${waiter.id}`, {
                method: 'PUT',
                token: adminToken,
                body: { role: badRole }
            });
            assert.equal(badUpdate.status, 400, `PUT /users/:id rejects ${badRole}`);
        }

        const goodCreate = await apiJson(srv.baseUrl, '/api/users', {
            method: 'POST',
            token: adminToken,
            body: { username: 'barra_1', password: '123', role: 'cocina/barra', displayName: 'Barra 1' }
        });
        assert.equal(goodCreate.status, 200);
        assert.equal(goodCreate.data.role, 'cocina/barra');

        const goodUpdate = await apiJson(srv.baseUrl, `/api/users/${goodCreate.data.id}`, {
            method: 'PUT',
            token: adminToken,
            body: { role: 'cocina/barra', displayName: 'Barra Editado' }
        });
        assert.equal(goodUpdate.status, 200);
        assert.equal(goodUpdate.data.role, 'cocina/barra');

        const deactivateRes = await apiJson(srv.baseUrl, `/api/users/${goodCreate.data.id}`, {
            method: 'DELETE',
            token: adminToken
        });
        assert.equal(deactivateRes.status, 200);

        const reactivateRes = await apiJson(srv.baseUrl, `/api/users/${goodCreate.data.id}/reactivate`, {
            method: 'PUT',
            token: adminToken
        });
        assert.equal(reactivateRes.status, 200);

        // Non-admin staff preserve self-password-change & /validate-pin
        const selfPassRes = await apiJson(srv.baseUrl, `/api/users/${waiter.id}/password`, {
            method: 'PUT',
            token: waiterToken,
            body: { currentPassword: '123', newPassword: '456' }
        });
        assert.equal(selfPassRes.status, 200);

        const pinRes = await apiJson(srv.baseUrl, '/api/validate-pin', {
            method: 'POST',
            token: waiterToken,
            body: { pin: '1111' }
        });
        assert.equal(pinRes.status, 200);
        assert.equal(pinRes.data.success, true);
    } finally {
        await srv.close();
    }
});
