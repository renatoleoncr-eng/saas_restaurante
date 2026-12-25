import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyToken, formatLastSeen, canEnforce, maskToken } from './agentTokenUtils.js';

describe('agentTokenUtils', () => {
    const NOW = Date.parse('2026-12-25T18:00:00.000Z');

    it('classifies revoked token as revoked even if recently seen', () => {
        assert.equal(
            classifyToken({ revokedAt: '2026-12-25T17:59:50.000Z', lastSeenAt: '2026-12-25T17:59:55.000Z' }, NOW),
            'revoked'
        );
    });

    it('classifies token without lastSeenAt as unused', () => {
        assert.equal(classifyToken({ revokedAt: null, lastSeenAt: null }, NOW), 'unused');
    });

    it('classifies token seen within 60s as active', () => {
        assert.equal(classifyToken({ revokedAt: null, lastSeenAt: '2026-12-25T17:59:00.000Z' }, NOW), 'active');
        assert.equal(classifyToken({ revokedAt: null, lastSeenAt: '2026-12-25T17:59:30.000Z' }, NOW), 'active');
    });

    it('classifies token seen more than 60s ago as inactive', () => {
        assert.equal(classifyToken({ revokedAt: null, lastSeenAt: '2026-12-25T17:58:59.000Z' }, NOW), 'inactive');
    });

    it('formats lastSeenAt in seconds, minutes, hours, days and nunca', () => {
        assert.equal(formatLastSeen(null, NOW), 'nunca');
        assert.equal(formatLastSeen('2026-12-25T17:59:55.000Z', NOW), 'hace 5 s');
        assert.equal(formatLastSeen('2026-12-25T17:57:00.000Z', NOW), 'hace 3 min');
        assert.equal(formatLastSeen('2026-12-25T16:00:00.000Z', NOW), 'hace 2 h');
        assert.equal(formatLastSeen('2026-12-23T18:00:00.000Z', NOW), 'hace 2 d');
    });

    it('clamps future timestamps to hace 0 s', () => {
        assert.equal(formatLastSeen('2026-12-25T18:01:00.000Z', NOW), 'hace 0 s');
    });

    it('allows enforce when all active agents are authenticated or list is empty', () => {
        assert.deepEqual(canEnforce([]), { allowed: true, blockingAgents: [] });
        assert.deepEqual(
            canEnforce([{ agentId: 'PC-CAJA', authenticated: true }]),
            { allowed: true, blockingAgents: [] }
        );
    });

    it('blocks enforce and lists unauthenticated active agents', () => {
        assert.deepEqual(
            canEnforce([
                { agentId: 'PC-CAJA', authenticated: true },
                { agentId: 'PC-BARRA', authenticated: false }
            ]),
            { allowed: false, blockingAgents: ['PC-BARRA'] }
        );
    });

    it('masks token prefix consistently', () => {
        assert.equal(maskToken('pa_AbCd1234'), 'pa_AbCd1234••••••••');
        assert.equal(maskToken(''), 'pa_••••••••');
    });

    it('handles invalid inputs gracefully', () => {
        assert.equal(classifyToken(null, NOW), 'inactive');
        assert.equal(formatLastSeen('not-a-date', NOW), 'nunca');
        assert.deepEqual(canEnforce(null), { allowed: true, blockingAgents: [] });
    });
});
