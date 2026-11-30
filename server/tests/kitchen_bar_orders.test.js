const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { createTestServer } = require('./helpers/testApp');

async function apiJson(baseUrl, path, { method = 'GET', token, tenantSlug, body } = {}) {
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

async function seedTenants(srv) {
    const { Tenant, User, Area, Table, Product } = srv.models;
    const hashed = await bcrypt.hash('123', 10);

    const tenantA = await Tenant.create({
        name: 'Resto A',
        slug: 'restoa',
        ownerEmail: 'a@test.com',
        plan: 'pago',
        status: 'active'
    });
    const tenantB = await Tenant.create({
        name: 'Resto B',
        slug: 'restob',
        ownerEmail: 'b@test.com',
        plan: 'pago',
        status: 'active'
    });

    const adminA = await User.create({ username: 'adminA', password: hashed, role: 'admin', displayName: 'Admin A', TenantId: tenantA.id });
    const waiterA = await User.create({ username: 'waiterA', password: hashed, role: 'waiter', displayName: 'Mesero A', TenantId: tenantA.id });
    const kdsA = await User.create({ username: 'kdsA', password: hashed, role: 'cocina/barra', displayName: 'KDS A', TenantId: tenantA.id });
    const cashierA = await User.create({ username: 'cashierA', password: hashed, role: 'cashier', displayName: 'Caja A', TenantId: tenantA.id });

    const kdsB = await User.create({ username: 'kdsB', password: hashed, role: 'cocina/barra', displayName: 'KDS B', TenantId: tenantB.id });

    const areaA = await Area.create({ name: 'Salón Principal', TenantId: tenantA.id });
    const tableA1 = await Table.create({ number: 'A1', status: 'free', AreaId: areaA.id, TenantId: tenantA.id });
    const tableA2 = await Table.create({ number: 'A2', status: 'free', AreaId: areaA.id, TenantId: tenantA.id });

    const areaB = await Area.create({ name: 'Terraza B', TenantId: tenantB.id });
    const tableB1 = await Table.create({ number: 'B1', status: 'free', AreaId: areaB.id, TenantId: tenantB.id });

    const dish = await Product.create({ name: 'Ceviche', price: 40, type: 'dish', isStockManaged: false, requiresPreparation: false, TenantId: tenantA.id });
    const drink = await Product.create({ name: 'Chicha Morada', price: 12, type: 'drink', isStockManaged: false, requiresPreparation: false, TenantId: tenantA.id });
    const finishedDrink = await Product.create({ name: 'Cerveza Pilsen', price: 10, type: 'drink', isStockManaged: true, stock: 50, requiresPreparation: false, TenantId: tenantA.id });
    const menu = await Product.create({ name: 'Menú Ejecutivo', price: 20, type: 'menu', isStockManaged: false, requiresPreparation: false, TenantId: tenantA.id });
    const other = await Product.create({ name: 'Descorche', price: 15, type: 'other', isStockManaged: false, requiresPreparation: false, TenantId: tenantA.id });

    return {
        tenantA,
        tenantB,
        adminA,
        waiterA,
        kdsA,
        cashierA,
        kdsB,
        tableA1,
        tableA2,
        tableB1,
        products: { dish, drink, finishedDrink, menu, other },
        tokens: {
            adminA: srv.generateToken(adminA, tenantA.id),
            waiterA: srv.generateToken(waiterA, tenantA.id),
            kdsA: srv.generateToken(kdsA, tenantA.id),
            cashierA: srv.generateToken(cashierA, tenantA.id),
            kdsB: srv.generateToken(kdsB, tenantB.id)
        }
    };
}

test('Test 1: Order Creation Initial Status & FIFO Station Classification', async () => {
    const srv = await createTestServer();
    try {
        const fx = await seedTenants(srv);

        const openRes = await apiJson(srv.baseUrl, '/api/accounts/open', {
            method: 'POST',
            token: fx.tokens.waiterA,
            tenantSlug: 'restoa',
            body: { tableId: fx.tableA1.id, userId: fx.waiterA.id }
        });
        assert.equal(openRes.status, 200);
        const accountId = openRes.data.id;

        srv.clearEvents();
        const orderRes = await apiJson(srv.baseUrl, '/api/orders', {
            method: 'POST',
            token: fx.tokens.waiterA,
            tenantSlug: 'restoa',
            body: {
                accountId,
                userId: fx.waiterA.id,
                products: [
                    { productId: fx.products.dish.id, quantity: 2, notes: 'Sin ají', presentation: 'Fuente' },
                    { productId: fx.products.drink.id, quantity: 1 },
                    { productId: fx.products.menu.id, quantity: 1, subItems: [{ name: 'Causa Limeña' }] },
                    {
                        productId: null,
                        isCombo: true,
                        comboName: 'Promo 2x35',
                        notes: 'Margarita + Mojito',
                        price: 35,
                        quantity: 1,
                        subItems: [{ name: 'Margarita' }, { name: 'Mojito' }]
                    },
                    { productId: fx.products.other.id, quantity: 1 },
                    { productId: fx.products.finishedDrink.id, quantity: 2 }
                ]
            }
        });
        assert.equal(orderRes.status, 200);
        assert.equal(orderRes.data.success, true);
        assert.equal(orderRes.data.orders.length, 6);

        const created = orderRes.data.orders;
        assert.equal(created[0].status, 'pending');
        assert.equal(created[1].status, 'pending');
        assert.equal(created[2].status, 'pending');
        assert.equal(created[3].status, 'pending');
        assert.equal(created[4].status, 'served');
        assert.equal(created[5].status, 'served');

        const newOrderEvents = srv.emittedEvents.filter((e) => e.event === 'new_order');
        assert.equal(newOrderEvents.length, 1);
        assert.equal(newOrderEvents[0].room, `tenant_${fx.tenantA.id}`);
        assert.deepEqual(newOrderEvents[0].payload, { accountId, tableId: fx.tableA1.id });
        assert.equal(srv.emittedEvents.filter((e) => e.room === `tenant_${fx.tenantB.id}`).length, 0);

        const pendingRes = await apiJson(srv.baseUrl, '/api/orders/pending', {
            token: fx.tokens.kdsA,
            tenantSlug: 'restoa'
        });
        assert.equal(pendingRes.status, 200);
        assert.deepEqual(pendingRes.data.counts, { cocina: 2, barra: 2, total: 4 });
        assert.equal(pendingRes.data.items.length, 4);

        const [itemDish, itemDrink, itemMenu, itemCombo] = pendingRes.data.items;
        assert.equal(itemDish.station, 'cocina');
        assert.equal(itemDish.productName, 'Ceviche');
        assert.equal(itemDish.productType, 'dish');
        assert.equal(itemDish.quantity, 2);
        assert.equal(itemDish.presentation, 'Fuente');
        assert.equal(itemDish.notes, 'Sin ají');
        assert.equal(itemDish.waiterName, 'Mesero A');
        assert.deepEqual(itemDish.table, {
            id: fx.tableA1.id,
            number: 'A1',
            area: { id: itemDish.table.area.id, name: 'Salón Principal' }
        });

        assert.equal(itemDrink.station, 'barra');
        assert.equal(itemDrink.productType, 'drink');

        assert.equal(itemMenu.station, 'cocina');
        assert.equal(itemMenu.productType, 'menu');
        assert.deepEqual(itemMenu.subItems, [{ name: 'Causa Limeña' }]);

        assert.equal(itemCombo.station, 'barra');
        assert.equal(itemCombo.productId, null);
        assert.equal(itemCombo.productType, 'combo');
        assert.equal(itemCombo.productName, 'Margarita + Mojito');
        assert.deepEqual(itemCombo.subItems, [{ name: 'Margarita' }, { name: 'Mojito' }]);
    } finally {
        await srv.close();
    }
});

test('Test 2: Intermediate Transitions, AuditLog, Socket.IO & Closed Account Visibility', async () => {
    const srv = await createTestServer();
    try {
        const fx = await seedTenants(srv);

        const openRes = await apiJson(srv.baseUrl, '/api/accounts/open', {
            method: 'POST',
            token: fx.tokens.waiterA,
            tenantSlug: 'restoa',
            body: { tableId: fx.tableA1.id, userId: fx.waiterA.id }
        });
        const accountId = openRes.data.id;

        const orderRes = await apiJson(srv.baseUrl, '/api/orders', {
            method: 'POST',
            token: fx.tokens.waiterA,
            tenantSlug: 'restoa',
            body: {
                accountId,
                userId: fx.waiterA.id,
                products: [
                    { productId: fx.products.dish.id, quantity: 1 },
                    { productId: fx.products.drink.id, quantity: 1 }
                ]
            }
        });
        const dishOrderId = orderRes.data.orders[0].id;
        const drinkOrderId = orderRes.data.orders[1].id;

        for (const nextStatus of ['preparing', 'ready', 'served']) {
            srv.clearEvents();
            const res = await apiJson(srv.baseUrl, `/api/orders/${dishOrderId}/status`, {
                method: 'PUT',
                token: fx.tokens.kdsA,
                tenantSlug: 'restoa',
                body: { status: nextStatus }
            });
            assert.equal(res.status, 200);
            assert.equal(res.data.id, dishOrderId);
            assert.equal(res.data.accountId, accountId);
            assert.equal(res.data.status, nextStatus);
            assert.ok(res.data.updatedAt);

            const dbOrder = await srv.models.Order.findByPk(dishOrderId);
            assert.equal(dbOrder.status, nextStatus);

            const emitted = srv.emittedEvents.filter((e) => e.event === 'order_updated');
            assert.equal(emitted.length, 1);
            assert.equal(emitted[0].room, `tenant_${fx.tenantA.id}`);
            assert.deepEqual(emitted[0].payload, {
                orderId: dishOrderId,
                status: nextStatus,
                accountId
            });
        }

        const logs = await srv.models.AuditLog.findAll({
            where: { action: 'UPDATE_ORDER_STATUS', entity: 'Order', entityId: String(dishOrderId), TenantId: fx.tenantA.id }
        });
        assert.equal(logs.length, 3);

        // Close/pay account while drinkOrderId is still pending
        const closeRes = await apiJson(srv.baseUrl, `/api/accounts/${accountId}/close`, {
            method: 'POST',
            token: fx.tokens.cashierA,
            tenantSlug: 'restoa',
            body: { paymentMethod: 'efectivo', userId: fx.cashierA.id }
        });
        assert.equal(closeRes.status, 200);

        const pendingAfterClose = await apiJson(srv.baseUrl, '/api/orders/pending', {
            token: fx.tokens.kdsA,
            tenantSlug: 'restoa'
        });
        assert.equal(pendingAfterClose.status, 200);
        assert.equal(pendingAfterClose.data.counts.total, 1);
        assert.equal(pendingAfterClose.data.items[0].id, drinkOrderId);
        assert.equal(pendingAfterClose.data.items[0].accountStatus, 'closed');

        // Mark remaining drink served -> queue empties
        const serveDrinkRes = await apiJson(srv.baseUrl, `/api/orders/${drinkOrderId}/status`, {
            method: 'PUT',
            token: fx.tokens.kdsA,
            tenantSlug: 'restoa',
            body: { status: 'served' }
        });
        assert.equal(serveDrinkRes.status, 200);

        const pendingAfterAllServed = await apiJson(srv.baseUrl, '/api/orders/pending', {
            token: fx.tokens.kdsA,
            tenantSlug: 'restoa'
        });
        assert.equal(pendingAfterAllServed.status, 200);
        assert.deepEqual(pendingAfterAllServed.data, { items: [], counts: { cocina: 0, barra: 0, total: 0 } });
    } finally {
        await srv.close();
    }
});

test('Test 3: Validation, Cross-Tenant Isolation & Cancellation Safety', async () => {
    const srv = await createTestServer();
    try {
        const fx = await seedTenants(srv);

        const openRes = await apiJson(srv.baseUrl, '/api/accounts/open', {
            method: 'POST',
            token: fx.tokens.waiterA,
            tenantSlug: 'restoa',
            body: { tableId: fx.tableA1.id, userId: fx.waiterA.id }
        });
        const accountId = openRes.data.id;

        const orderRes = await apiJson(srv.baseUrl, '/api/orders', {
            method: 'POST',
            token: fx.tokens.waiterA,
            tenantSlug: 'restoa',
            body: {
                accountId,
                userId: fx.waiterA.id,
                products: [{ productId: fx.products.dish.id, quantity: 1 }]
            }
        });
        const orderId = orderRes.data.orders[0].id;

        // Invalid statuses -> 400
        for (const badStatus of ['delivered', 'cancelled', '']) {
            const badRes = await apiJson(srv.baseUrl, `/api/orders/${orderId}/status`, {
                method: 'PUT',
                token: fx.tokens.kdsA,
                tenantSlug: 'restoa',
                body: { status: badStatus }
            });
            assert.equal(badRes.status, 400, `Status '${badStatus}' must return 400`);
        }

        // Non-integer ID -> 404
        const nonIntRes = await apiJson(srv.baseUrl, '/api/orders/12abc/status', {
            method: 'PUT',
            token: fx.tokens.kdsA,
            tenantSlug: 'restoa',
            body: { status: 'preparing' }
        });
        assert.equal(nonIntRes.status, 404);

        // Cross-tenant read & write isolation
        const crossGet = await apiJson(srv.baseUrl, '/api/orders/pending', {
            token: fx.tokens.kdsB,
            tenantSlug: 'restob'
        });
        assert.equal(crossGet.status, 200);
        assert.deepEqual(crossGet.data, { items: [], counts: { cocina: 0, barra: 0, total: 0 } });

        const crossPut = await apiJson(srv.baseUrl, `/api/orders/${orderId}/status`, {
            method: 'PUT',
            token: fx.tokens.kdsB,
            tenantSlug: 'restob',
            body: { status: 'preparing' }
        });
        assert.equal(crossPut.status, 404);

        // Cancel account -> orders removed from queue & status updates rejected with 400
        const cancelRes = await apiJson(srv.baseUrl, `/api/accounts/${accountId}/cancel`, {
            method: 'POST',
            token: fx.tokens.adminA,
            tenantSlug: 'restoa',
            body: { userId: fx.adminA.id }
        });
        assert.equal(cancelRes.status, 200);

        const pendingAfterCancel = await apiJson(srv.baseUrl, '/api/orders/pending', {
            token: fx.tokens.kdsA,
            tenantSlug: 'restoa'
        });
        assert.equal(pendingAfterCancel.status, 200);
        assert.equal(pendingAfterCancel.data.items.length, 0);

        const updateCancelledRes = await apiJson(srv.baseUrl, `/api/orders/${orderId}/status`, {
            method: 'PUT',
            token: fx.tokens.kdsA,
            tenantSlug: 'restoa',
            body: { status: 'ready' }
        });
        assert.equal(updateCancelledRes.status, 400);
    } finally {
        await srv.close();
    }
});

test('Test 4: R4 Baseline Non-Regression (Open, Order, Decrement, Delete, Close)', async () => {
    const srv = await createTestServer();
    try {
        const fx = await seedTenants(srv);

        const openRes = await apiJson(srv.baseUrl, '/api/accounts/open', {
            method: 'POST',
            token: fx.tokens.waiterA,
            tenantSlug: 'restoa',
            body: { tableId: fx.tableA2.id, userId: fx.waiterA.id }
        });
        assert.equal(openRes.status, 200);
        const accountId = openRes.data.id;

        const orderRes = await apiJson(srv.baseUrl, '/api/orders', {
            method: 'POST',
            token: fx.tokens.waiterA,
            tenantSlug: 'restoa',
            body: {
                accountId,
                userId: fx.waiterA.id,
                products: [
                    { productId: fx.products.dish.id, quantity: 2 },
                    { productId: fx.products.drink.id, quantity: 1 }
                ]
            }
        });
        assert.equal(orderRes.status, 200);
        const [dishOrder, drinkOrder] = orderRes.data.orders;

        // Decrement dish quantity 2 -> 1
        const decRes = await apiJson(srv.baseUrl, `/api/orders/${dishOrder.id}/decrement`, {
            method: 'PUT',
            token: fx.tokens.adminA,
            tenantSlug: 'restoa',
            body: { userId: fx.adminA.id }
        });
        assert.equal(decRes.status, 200);
        const updatedDish = await srv.models.Order.findByPk(dishOrder.id);
        assert.equal(updatedDish.quantity, 1);

        // Delete drink order
        const delRes = await apiJson(srv.baseUrl, `/api/orders/${drinkOrder.id}`, {
            method: 'DELETE',
            token: fx.tokens.adminA,
            tenantSlug: 'restoa',
            body: { userId: fx.adminA.id }
        });
        assert.equal(delRes.status, 200);
        const deletedDrink = await srv.models.Order.findByPk(drinkOrder.id);
        assert.equal(deletedDrink, null);

        // Close account
        const closeRes = await apiJson(srv.baseUrl, `/api/accounts/${accountId}/close`, {
            method: 'POST',
            token: fx.tokens.cashierA,
            tenantSlug: 'restoa',
            body: { paymentMethod: 'efectivo', userId: fx.cashierA.id }
        });
        assert.equal(closeRes.status, 200);

        const closedAcc = await srv.models.Account.findByPk(accountId);
        assert.equal(closedAcc.status, 'closed');
        const freedTable = await srv.models.Table.findByPk(fx.tableA2.id);
        assert.equal(freedTable.status, 'free');
    } finally {
        await srv.close();
    }
});

test('Test 5: Multi-Tenant /api/tenants/info CashSession Onboarding Check', async () => {
    const srv = await createTestServer();
    try {
        const fx = await seedTenants(srv);

        // Tenant A without CashSessions -> 200 OK (no 500 from models.Session) and onboardingCompleted=false
        const infoA0 = await apiJson(srv.baseUrl, '/api/tenants/info', { tenantSlug: 'restoa' });
        assert.equal(infoA0.status, 200);
        assert.equal(infoA0.data.slug, 'restoa');
        assert.equal(infoA0.data.onboardingCompleted, false);

        // Create CashSession ONLY for Tenant A
        await srv.models.CashSession.create({
            TenantId: fx.tenantA.id,
            openedBy: fx.adminA.id,
            initialCash: 100,
            status: 'open'
        });

        // Tenant A now auto-marks onboardingCompleted=true
        const infoA1 = await apiJson(srv.baseUrl, '/api/tenants/info', { tenantSlug: 'restoa' });
        assert.equal(infoA1.status, 200);
        assert.equal(infoA1.data.onboardingCompleted, true);

        // Tenant B remains isolated (onboardingCompleted=false)
        const infoB = await apiJson(srv.baseUrl, '/api/tenants/info', { tenantSlug: 'restob' });
        assert.equal(infoB.status, 200);
        assert.equal(infoB.data.slug, 'restob');
        assert.equal(infoB.data.onboardingCompleted, false);
    } finally {
        await srv.close();
    }
});
