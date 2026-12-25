'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const registry = require('./agentRegistry');

describe('agentRegistry', () => {
    beforeEach(() => {
        registry.clearAll();
    });

    it('isolates agents with the exact same hostname across different tenants', () => {
        const t = 100000;
        registry.ping(1, { agentId: 'CAJA-PC', version: '1.4.0', printers: ['EPSON-A'], authenticated: true }, t);
        registry.ping(2, { agentId: 'CAJA-PC', version: '1.3.1', printers: ['XPRINTER-B'], authenticated: false }, t);

        const a = registry.listActive(1, 30000, t + 1000);
        const b = registry.listActive(2, 30000, t + 1000);

        assert.equal(a.length, 1);
        assert.equal(b.length, 1);
        assert.deepEqual(a[0].printers, ['EPSON-A']);
        assert.equal(a[0].authenticated, true);
        assert.deepEqual(b[0].printers, ['XPRINTER-B']);
        assert.equal(b[0].authenticated, false);
    });

    it('preserves authenticated flag and allows upgrading from false to true on later ping', () => {
        const t = 100000;
        registry.ping(1, { agentId: 'PC-1', version: '1.3.1', printers: [] }, t);
        assert.equal(registry.listActive(1, 30000, t + 100)[0].authenticated, false);

        registry.ping(1, { agentId: 'PC-1', version: '1.4.0', printers: ['POS80'], authenticated: true }, t + 500);
        const list = registry.listActive(1, 30000, t + 600);
        assert.equal(list[0].authenticated, true);
        assert.equal(list[0].version, '1.4.0');
    });

    it('expires agents past ttlMs on listActive and getActiveAgentIds', () => {
        const t = 100000;
        registry.ping(1, { agentId: 'PC-OLD', version: '1.4.0', printers: [] }, t);
        registry.ping(1, { agentId: 'PC-NEW', version: '1.4.0', printers: [] }, t + 20000);

        assert.deepEqual(registry.getActiveAgentIds(1, 30000, t + 35000), ['PC-NEW']);
    });

    it('handles one-shot restart requests scoped per tenant', () => {
        registry.requestRestart(1, 'CAJA-PC');
        assert.equal(registry.consumeRestart(2, 'CAJA-PC'), false);
        assert.equal(registry.consumeRestart(1, 'CAJA-PC'), true);
        assert.equal(registry.consumeRestart(1, 'CAJA-PC'), false);
    });

    it('sweep removes expired agents and deletes empty tenant maps', () => {
        const t = 100000;
        registry.ping(1, { agentId: 'PC-1', version: '1.4.0', printers: [] }, t);
        registry.ping(2, { agentId: 'PC-2', version: '1.4.0', printers: [] }, t + 100000);

        const stats = registry.sweep(120000, t + 130000);
        assert.equal(stats.removedAgents, 1);
        assert.equal(stats.removedTenants, 1);
        assert.equal(stats.activeTenants, 1);
        assert.deepEqual(registry.getActiveAgentIds(1, 30000, t + 130000), []);
        assert.deepEqual(registry.getActiveAgentIds(2, 60000, t + 130000), ['PC-2']);
    });

    it('enforces payload limits on agentId length, printer count and printer name length', () => {
        const longId = 'A'.repeat(200);
        const manyPrinters = Array.from({ length: 80 }, (_, i) => `P${i}_` + 'X'.repeat(200));
        const ok = registry.ping(1, { agentId: longId, version: '1.4.0', printers: manyPrinters }, 1000);
        assert.equal(ok, true);

        const [agent] = registry.listActive(1, 30000, 1000);
        assert.equal(agent.agentId.length, 100);
        assert.equal(agent.printers.length, 50);
        assert.equal(agent.printers[0].length, 150);
    });

    it('rejects pings with missing tenantId or empty agentId', () => {
        assert.equal(registry.ping(null, { agentId: 'PC-1' }), false);
        assert.equal(registry.ping(1, { agentId: '   ' }), false);
        assert.equal(registry.ping(1, {}), false);
    });

    it('filters non-string and blank entries from printers array', () => {
        registry.ping(1, { agentId: 'PC-1', printers: ['POS80', null, 123, '   ', 'COCINA'] }, 1000);
        const [agent] = registry.listActive(1, 30000, 1000);
        assert.deepEqual(agent.printers, ['POS80', 'COCINA']);
    });

    it('returns empty array for unknown tenant', () => {
        assert.deepEqual(registry.listActive(999), []);
        assert.deepEqual(registry.getActiveAgentIds(999), []);
    });
});
