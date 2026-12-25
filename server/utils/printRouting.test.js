'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseAgentFromName, resolveTarget, canClaim } = require('./printRouting');

describe('parseAgentFromName', () => {
    it('extracts host and clean printer name from "[HOST] Name"', () => {
        assert.deepEqual(parseAgentFromName('[PC-CAJA] POS 80 Series'), {
            agentId: 'PC-CAJA',
            printerName: 'POS 80 Series'
        });
    });

    it('returns null agentId when no bracket prefix exists', () => {
        assert.deepEqual(parseAgentFromName('POS 80 Series'), {
            agentId: null,
            printerName: 'POS 80 Series'
        });
    });

    it('handles empty or non-string input safely', () => {
        assert.deepEqual(parseAgentFromName(''), { agentId: null, printerName: '' });
        assert.deepEqual(parseAgentFromName(null), { agentId: null, printerName: '' });
    });
});

describe('resolveTarget', () => {
    it('returns disabled for disabled or unknown printer types', () => {
        assert.deepEqual(resolveTarget({ type: 'disabled' }, ['PC-A']), { ok: false, error: 'disabled' });
        assert.deepEqual(resolveTarget({ type: 'bluetooth' }, ['PC-A']), { ok: false, error: 'disabled' });
        assert.deepEqual(resolveTarget(null, ['PC-A']), { ok: false, error: 'disabled' });
    });

    it('allows ethernet without owner (targetAgentId: null)', () => {
        const res = resolveTarget({ type: 'ethernet', path: '192.168.1.50' }, ['PC-A', 'PC-B']);
        assert.equal(res.ok, true);
        assert.equal(res.targetAgentId, null);
        assert.equal(res.printerType, 'ethernet');
    });

    it('respects explicit agentId on ethernet when provided', () => {
        const res = resolveTarget({ type: 'ethernet', path: '192.168.1.50', agentId: 'PC-B' }, ['PC-A', 'PC-B']);
        assert.equal(res.ok, true);
        assert.equal(res.targetAgentId, 'PC-B');
    });

    it('returns AGENT_REQUIRED for usb with 0 active agents and no owner', () => {
        const res = resolveTarget({ type: 'usb', path: '\\\\?\\USB#VID_1' }, []);
        assert.equal(res.ok, false);
        assert.equal(res.error, 'AGENT_REQUIRED');
    });

    it('auto-assigns usb when exactly 1 active agent exists', () => {
        const res = resolveTarget({ type: 'usb', path: '\\\\?\\USB#VID_1' }, ['PC-UNICA']);
        assert.equal(res.ok, true);
        assert.equal(res.targetAgentId, 'PC-UNICA');
        assert.equal(res.printerType, 'usb');
    });

    it('returns AGENT_REQUIRED for usb with 2 active agents and no owner', () => {
        const res = resolveTarget({ type: 'usb', path: '\\\\?\\USB#VID_1' }, ['PC-A', 'PC-B']);
        assert.equal(res.ok, false);
        assert.equal(res.error, 'AGENT_REQUIRED');
    });

    it('extracts owner from [HOST] prefix on windows_print and strips prefix from printerName', () => {
        const res = resolveTarget({ type: 'windows_print', printerName: '[PC-COCINA] EPSON TM-T20' }, ['PC-CAJA', 'PC-COCINA']);
        assert.equal(res.ok, true);
        assert.equal(res.targetAgentId, 'PC-COCINA');
        assert.equal(res.printerName, 'EPSON TM-T20');
    });

    it('explicit agentId wins over [HOST] prefix AND still strips prefix from printerName', () => {
        const res = resolveTarget(
            { type: 'windows_print', agentId: 'PC-EXPLICITA', printerName: '[PC-VIEJA] POS80' },
            ['PC-EXPLICITA', 'PC-VIEJA']
        );
        assert.equal(res.ok, true);
        assert.equal(res.targetAgentId, 'PC-EXPLICITA');
        assert.equal(res.printerName, 'POS80');
    });

    it('auto-assigns windows_print with 1 active agent when no owner given', () => {
        const res = resolveTarget({ type: 'windows_print', printerName: 'POS80' }, ['PC-1']);
        assert.equal(res.ok, true);
        assert.equal(res.targetAgentId, 'PC-1');
        assert.equal(res.printerName, 'POS80');
    });
});

describe('canClaim', () => {
    it('allows matching targetAgentId regardless of printerType', () => {
        assert.equal(canClaim({ targetAgentId: 'PC-A', printerType: 'usb' }, 'PC-A'), true);
        assert.equal(canClaim({ targetAgentId: 'PC-A', printerType: 'usb' }, 'PC-B'), false);
    });

    it('allows unassigned job ONLY when printerType is ethernet', () => {
        assert.equal(canClaim({ targetAgentId: null, printerType: 'ethernet' }, 'PC-A'), true);
        assert.equal(canClaim({ targetAgentId: null, printerType: 'usb' }, 'PC-A'), false);
        assert.equal(canClaim({ targetAgentId: null, printerType: 'windows_print' }, 'PC-A'), false);
    });

    it('rejects legacy unassigned jobs without printerType', () => {
        assert.equal(canClaim({ targetAgentId: null, printerType: null }, 'PC-A'), false);
        assert.equal(canClaim({ targetAgentId: null }, 'PC-A'), false);
    });
});
