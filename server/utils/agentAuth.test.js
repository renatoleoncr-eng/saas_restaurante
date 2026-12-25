'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
    generateToken,
    hashToken,
    parseBearer,
    createVerifier,
    bindAgent,
    evaluateAccess,
    createRateLimiter,
    getAuthMode
} = require('./agentAuth');

describe('agentAuth', () => {
    it('generateToken returns unique pa_ tokens with matching sha256 hash and prefix', () => {
        const a = generateToken();
        const b = generateToken();
        assert.notEqual(a.token, b.token);
        assert.ok(a.token.startsWith('pa_'));
        assert.equal(a.tokenHash, hashToken(a.token));
        assert.equal(a.tokenHash.length, 64);
        assert.equal(a.tokenHash.includes(a.token), false);
        assert.equal(a.tokenPrefix, a.token.slice(0, 11));
    });

    it('parseBearer extracts valid tokens case-insensitively and rejects garbage/oversized headers', () => {
        assert.equal(parseBearer('Bearer pa_abc123'), 'pa_abc123');
        assert.equal(parseBearer('  bearer   pa_xyz  '), 'pa_xyz');
        assert.equal(parseBearer('Basic dXNlcjpwYXNz'), null);
        assert.equal(parseBearer('Bearer '), null);
        assert.equal(parseBearer('Bearer two parts'), null);
        assert.equal(parseBearer('Bearer ' + 'x'.repeat(250)), null);
        assert.equal(parseBearer(null), null);
    });

    it('verifier caches valid hits and avoids second DB lookup within TTL', async () => {
        const { token, tokenHash } = generateToken();
        let calls = 0;
        let clock = 1000;
        const verifier = createVerifier({
            now: () => clock,
            cacheTtlMs: 60000,
            findByHash: async (h) => {
                calls++;
                return h === tokenHash ? { id: 1, TenantId: 10, tokenHash, revokedAt: null } : null;
            }
        });

        const r1 = await verifier.verify(token, 10);
        assert.equal(r1.ok, true);
        assert.equal(calls, 1);

        clock += 5000;
        const r2 = await verifier.verify(token, 10);
        assert.equal(r2.ok, true);
        assert.equal(calls, 1);
    });

    it('verifier invalidate forces immediate re-lookup and catches revocation', async () => {
        const { token, tokenHash } = generateToken();
        let revokedAt = null;
        const verifier = createVerifier({
            findByHash: async (h) => (h === tokenHash ? { id: 1, TenantId: 10, tokenHash, revokedAt } : null)
        });

        assert.equal((await verifier.verify(token, 10)).ok, true);
        revokedAt = new Date();
        verifier.invalidate(tokenHash);
        const res = await verifier.verify(token, 10);
        assert.equal(res.ok, false);
        assert.equal(res.reason, 'revoked');
    });

    it('verifier rejects token belonging to another tenant (tenant_mismatch)', async () => {
        const { token, tokenHash } = generateToken();
        const verifier = createVerifier({
            findByHash: async (h) => (h === tokenHash ? { id: 1, TenantId: 10, tokenHash, revokedAt: null } : null)
        });

        const res = await verifier.verify(token, 20);
        assert.equal(res.ok, false);
        assert.equal(res.reason, 'tenant_mismatch');
    });

    it('verifier does not cache invalid lookups', async () => {
        let calls = 0;
        const verifier = createVerifier({
            findByHash: async () => { calls++; return null; }
        });
        assert.equal((await verifier.verify('pa_unknown', 1)).reason, 'invalid');
        assert.equal((await verifier.verify('pa_unknown', 1)).reason, 'invalid');
        assert.equal(calls, 2);
    });

    it('verifier returns missing when rawToken is empty', async () => {
        const verifier = createVerifier({ findByHash: async () => null });
        assert.deepEqual(await verifier.verify(null, 1), { ok: false, reason: 'missing' });
    });

    it('bindAgent supports TOFU when agentId is null and rejects mismatches', () => {
        assert.deepEqual(bindAgent({ agentId: null }, 'PC-CAJA'), { ok: true, bindNeeded: true });
        assert.deepEqual(bindAgent({ agentId: 'PC-CAJA' }, 'PC-CAJA'), { ok: true, bindNeeded: false });
        assert.deepEqual(bindAgent({ agentId: 'PC-CAJA' }, 'PC-OTRA'), { ok: false, reason: 'agent_mismatch' });
        assert.deepEqual(bindAgent({ agentId: 'PC-CAJA' }, ''), { ok: false, reason: 'agent_mismatch' });
    });

    it('evaluateAccess handles all 4 mode x token combinations correctly', () => {
        // warn + missing -> allow unauthenticated
        const wMiss = evaluateAccess({ mode: 'warn', verifyResult: { ok: false, reason: 'missing' } });
        assert.equal(wMiss.allow, true);
        assert.equal(wMiss.authenticated, false);

        // enforce + missing -> 401 AGENT_TOKEN_REQUIRED
        const eMiss = evaluateAccess({ mode: 'enforce', verifyResult: { ok: false, reason: 'missing' } });
        assert.equal(eMiss.allow, false);
        assert.equal(eMiss.status, 401);
        assert.equal(eMiss.code, 'AGENT_TOKEN_REQUIRED');

        // warn + invalid/revoked/mismatch -> ALWAYS 401
        const wInv = evaluateAccess({ mode: 'warn', verifyResult: { ok: false, reason: 'invalid' } });
        assert.equal(wInv.allow, false);
        assert.equal(wInv.status, 401);
        assert.equal(wInv.code, 'AGENT_TOKEN_INVALID');

        // enforce + ok -> allow authenticated
        const eOk = evaluateAccess({ mode: 'enforce', verifyResult: { ok: true } });
        assert.equal(eOk.allow, true);
        assert.equal(eOk.authenticated, true);
    });

    it('evaluateAccess returns AGENT_MISMATCH on agent_mismatch', () => {
        const res = evaluateAccess({ mode: 'warn', verifyResult: { ok: false, reason: 'agent_mismatch' } });
        assert.equal(res.allow, false);
        assert.equal(res.code, 'AGENT_MISMATCH');
    });

    it('rateLimiter blocks at 20 failures/min and unblocks after window expires or reset', () => {
        let clock = 10000;
        const limiter = createRateLimiter({ max: 20, windowMs: 60000, now: () => clock });

        for (let i = 0; i < 19; i++) {
            limiter.fail('1:1.2.3.4');
            assert.equal(limiter.isBlocked('1:1.2.3.4'), false);
        }
        limiter.fail('1:1.2.3.4');
        assert.equal(limiter.isBlocked('1:1.2.3.4'), true);
        assert.equal(limiter.isBlocked('2:1.2.3.4'), false);

        clock += 61000;
        assert.equal(limiter.isBlocked('1:1.2.3.4'), false);

        for (let i = 0; i < 20; i++) limiter.fail('1:9.9.9.9');
        assert.equal(limiter.isBlocked('1:9.9.9.9'), true);
        limiter.reset('1:9.9.9.9');
        assert.equal(limiter.isBlocked('1:9.9.9.9'), false);
    });

    it('rateLimiter sweep removes expired keys', () => {
        let clock = 1000;
        const limiter = createRateLimiter({ max: 20, windowMs: 10000, now: () => clock });
        limiter.fail('k1');
        clock += 20000;
        assert.equal(limiter.sweep(), 1);
    });

    it('getAuthMode respects tenant setting, envDefault, and safe fallback', () => {
        assert.equal(getAuthMode('enforce', 'warn'), 'enforce');
        assert.equal(getAuthMode('warn', 'enforce'), 'warn');
        assert.equal(getAuthMode(null, 'enforce'), 'enforce');
        assert.equal(getAuthMode('invalid', 'warn'), 'warn');
        assert.equal(getAuthMode(undefined, undefined), 'warn');
    });
});
