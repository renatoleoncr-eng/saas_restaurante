'use strict';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

process.env.FORCE_PRINT_QUEUE = 'true';

const { sequelize, Tenant, Setting, PrintJob } = require('../models');
const {
    getPrintersConfig,
    invalidatePrinterConfigCache,
    sendToPrinter,
    claimJobs,
    requeueStaleJobs,
    ackPrintJob
} = require('./printer');
const agentRegistry = require('./agentRegistry');

describe('printQueue multitenant integration (SQLite)', () => {
    let tenantA;
    let tenantB;

    before(async () => {
        await sequelize.sync({ force: true });
        tenantA = await Tenant.create({ name: 'Restaurante A', slug: 'rest-a', ownerEmail: 'a@test.com', status: 'active' });
        tenantB = await Tenant.create({ name: 'Restaurante B', slug: 'rest-b', ownerEmail: 'b@test.com', status: 'active' });
    });

    beforeEach(async () => {
        await PrintJob.destroy({ where: {} });
        await Setting.destroy({ where: {} });
        agentRegistry.clearAll();
        invalidatePrinterConfigCache(tenantA.id);
        invalidatePrinterConfigCache(tenantB.id);
    });

    after(async () => {
        await sequelize.close();
        if (process.env.E2E_SQLITE_PATH && fs.existsSync(process.env.E2E_SQLITE_PATH)) {
            try { fs.unlinkSync(process.env.E2E_SQLITE_PATH); } catch (_) {}
        }
    });

    it('(a) isolates printer_config strictly per tenant (validates F1)', async () => {
        await Setting.create({
            key: 'printer_config',
            TenantId: tenantA.id,
            value: JSON.stringify({
                caja: { type: 'ethernet', path: '192.168.1.50', printerName: '' },
                cocina: { type: 'disabled', path: '', printerName: '' },
                barra: { type: 'disabled', path: '', printerName: '' }
            })
        });

        const cfgA = await getPrintersConfig(tenantA.id);
        const cfgB = await getPrintersConfig(tenantB.id);

        assert.equal(cfgA.caja.type, 'ethernet');
        assert.equal(cfgA.caja.path, '192.168.1.50');
        assert.equal(cfgB.caja.type, 'disabled');
    });

    it('(b) usb job with 2 active agents and no owner returns AGENT_REQUIRED and persists failed PrintJob; with 1 agent auto-assigns', async () => {
        agentRegistry.ping(tenantA.id, { agentId: 'PC-1', version: '1.4.0', printers: [] });
        agentRegistry.ping(tenantA.id, { agentId: 'PC-2', version: '1.4.0', printers: [] });

        const failRes = await sendToPrinter(
            'caja',
            { type: 'usb', path: '\\\\?\\USB#VID_1', TenantId: tenantA.id },
            '1b40'
        );
        assert.equal(failRes.success, false);
        assert.equal(failRes.error, 'AGENT_REQUIRED');

        const failedJobs = await PrintJob.findAll({ where: { TenantId: tenantA.id, status: 'failed' } });
        assert.equal(failedJobs.length, 1);
        assert.equal(failedJobs[0].errorMessage, 'AGENT_REQUIRED');

        // With 1 active agent, usb auto-assigns cleanly
        agentRegistry.clearAll();
        agentRegistry.ping(tenantA.id, { agentId: 'PC-UNICA', version: '1.4.0', printers: [] });

        const okRes = await sendToPrinter(
            'caja',
            { type: 'usb', path: '\\\\?\\USB#VID_1', TenantId: tenantA.id },
            '1b40'
        );
        assert.equal(okRes.success, true);
        const queuedJob = await PrintJob.findByPk(okRes.jobId);
        assert.equal(queuedJob.targetAgentId, 'PC-UNICA');
        assert.equal(queuedJob.status, 'pending');
    });

    it('(c) agent from tenant B cannot claim jobs belonging to tenant A (even with same hostname)', async () => {
        await sendToPrinter(
            'cocina',
            { type: 'ethernet', path: '192.168.1.60', TenantId: tenantA.id },
            '1b40'
        );

        const claimedByB = await claimJobs({ tenantId: tenantB.id, agentId: 'CAJA-PC' });
        assert.equal(claimedByB.length, 0);

        const claimedByA = await claimJobs({ tenantId: tenantA.id, agentId: 'CAJA-PC' });
        assert.equal(claimedByA.length, 1);
    });

    it('(d) concurrent claimJobs via Promise.all never deliver duplicate job IDs', async () => {
        for (let i = 0; i < 6; i++) {
            await sendToPrinter(
                'cocina',
                { type: 'ethernet', path: '192.168.1.60', TenantId: tenantA.id },
                `1b4${i}`
            );
        }

        const [batch1, batch2] = await Promise.all([
            claimJobs({ tenantId: tenantA.id, agentId: 'PC-A' }),
            claimJobs({ tenantId: tenantA.id, agentId: 'PC-B' })
        ]);

        const ids1 = batch1.map(j => j.id);
        const ids2 = batch2.map(j => j.id);
        const overlap = ids1.filter(id => ids2.includes(id));
        assert.equal(overlap.length, 0, `Duplicate claim IDs: ${overlap}`);
        assert.ok(ids1.length + ids2.length <= 6);
        assert.ok(ids1.length + ids2.length >= 1);
    });

    it('(e) stale processing job requeues up to 3 claims and then fails with agent_timeout', async () => {
        const res = await sendToPrinter(
            'cocina',
            { type: 'ethernet', path: '192.168.1.60', TenantId: tenantA.id },
            '1b40'
        );

        // Claim 1 -> stale -> requeue
        let claimed = await claimJobs({ tenantId: tenantA.id, agentId: 'PC-A' });
        assert.equal(claimed.length, 1);
        await PrintJob.update({ claimedAt: new Date(Date.now() - 200000) }, { where: { id: res.jobId } });
        let rq = await requeueStaleJobs(120000);
        assert.equal(rq.requeued, 1);
        assert.equal(rq.timedOut, 0);

        // Claim 2 -> stale -> requeue
        claimed = await claimJobs({ tenantId: tenantA.id, agentId: 'PC-A' });
        assert.equal(claimed.length, 1);
        await PrintJob.update({ claimedAt: new Date(Date.now() - 200000) }, { where: { id: res.jobId } });
        rq = await requeueStaleJobs(120000);
        assert.equal(rq.requeued, 1);

        // Claim 3 -> stale -> agent_timeout
        claimed = await claimJobs({ tenantId: tenantA.id, agentId: 'PC-A' });
        assert.equal(claimed.length, 1);
        await PrintJob.update({ claimedAt: new Date(Date.now() - 200000) }, { where: { id: res.jobId } });
        rq = await requeueStaleJobs(120000);
        assert.equal(rq.timedOut, 1);

        const finalJob = await PrintJob.findByPk(res.jobId);
        assert.equal(finalJob.status, 'failed');
        assert.equal(finalJob.errorMessage, 'agent_timeout');
    });

    it('(f) ackPrintJob from another tenant cannot delete or modify tenant A job', async () => {
        const res = await sendToPrinter(
            'cocina',
            { type: 'ethernet', path: '192.168.1.60', TenantId: tenantA.id },
            '1b40'
        );

        const wrongAck = await ackPrintJob(res.jobId, tenantB.id, true);
        assert.equal(wrongAck, false);
        assert.ok(await PrintJob.findByPk(res.jobId), 'Job must still exist after cross-tenant ack');

        const rightAck = await ackPrintJob(res.jobId, tenantA.id, true);
        assert.equal(rightAck, true);
        assert.equal(await PrintJob.findByPk(res.jobId), null);
    });
});
