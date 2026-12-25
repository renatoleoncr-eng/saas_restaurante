'use strict';

const crypto = require('crypto');

const MAX_BEARER_LEN = 200;

/**
 * Generates a cryptographically strong per-agent token.
 * Only tokenHash (SHA-256 hex) + tokenPrefix are ever persisted in DB.
 */
function generateToken() {
    const token = 'pa_' + crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashToken(token);
    const tokenPrefix = token.slice(0, 11);
    return { token, tokenHash, tokenPrefix };
}

function hashToken(rawToken) {
    return crypto.createHash('sha256').update(String(rawToken), 'utf8').digest('hex');
}

/**
 * Parses "Authorization: Bearer <token>" (case-insensitive scheme, trims whitespace, caps length).
 */
function parseBearer(headerValue) {
    if (typeof headerValue !== 'string') return null;
    const trimmed = headerValue.trim();
    if (!trimmed || trimmed.length > MAX_BEARER_LEN) return null;
    const match = trimmed.match(/^Bearer\s+(\S+)$/i);
    if (!match) return null;
    const tok = match[1].trim();
    return tok.length > 0 && tok.length <= MAX_BEARER_LEN ? tok : null;
}

/**
 * Creates a token verifier with positive-only TTL cache (60s default).
 * Never caches negative results to prevent cache-stuffing DoS.
 */
function createVerifier({ findByHash, now = Date.now, cacheTtlMs = 60000 } = {}) {
    if (typeof findByHash !== 'function') {
        throw new Error('createVerifier requires a findByHash function');
    }
    const cache = new Map(); // tokenHash -> { record, expiresAt }

    async function verify(rawToken, tenantId) {
        if (!rawToken || typeof rawToken !== 'string') {
            return { ok: false, reason: 'missing' };
        }
        const hash = hashToken(rawToken);
        const currentTime = now();

        let record = null;
        const cached = cache.get(hash);
        if (cached && cached.expiresAt > currentTime) {
            record = cached.record;
        } else {
            if (cached) cache.delete(hash);
            record = await findByHash(hash);
            if (record && !record.revokedAt) {
                cache.set(hash, { record, expiresAt: currentTime + cacheTtlMs });
            }
        }

        if (!record) {
            return { ok: false, reason: 'invalid' };
        }
        if (record.revokedAt) {
            cache.delete(hash);
            return { ok: false, reason: 'revoked' };
        }
        if (String(record.TenantId) !== String(tenantId)) {
            return { ok: false, reason: 'tenant_mismatch' };
        }

        return { ok: true, record };
    }

    function invalidate(tokenHash) {
        if (tokenHash) cache.delete(tokenHash);
    }

    function clear() {
        cache.clear();
    }

    return { verify, invalidate, clear };
}

/**
 * Trust-on-first-use (TOFU) PC binding:
 * - record.agentId null/empty -> bindNeeded: true
 * - record.agentId === agentId -> bindNeeded: false
 * - mismatch -> { ok: false, reason: 'agent_mismatch' }
 */
function bindAgent(record, agentId) {
    if (!record) return { ok: false, reason: 'invalid' };
    const incoming = typeof agentId === 'string' ? agentId.trim() : '';
    if (!incoming) return { ok: false, reason: 'agent_mismatch' };

    if (!record.agentId) {
        return { ok: true, bindNeeded: true };
    }
    if (record.agentId === incoming) {
        return { ok: true, bindNeeded: false };
    }
    return { ok: false, reason: 'agent_mismatch' };
}

/**
 * Evaluates access policy given tenant mode ('warn' | 'enforce') and verifyResult.
 * - Any presented but invalid/revoked/mismatched token is ALWAYS rejected (401) in BOTH modes.
 * - Missing token is allowed (authenticated: false) only in 'warn' mode, rejected in 'enforce'.
 */
function evaluateAccess({ mode, verifyResult }) {
    const normalizedMode = mode === 'enforce' ? 'enforce' : 'warn';

    if (verifyResult && verifyResult.ok) {
        return { allow: true, authenticated: true, status: 200, code: 'OK' };
    }

    const reason = verifyResult ? verifyResult.reason : 'missing';

    if (reason === 'missing') {
        if (normalizedMode === 'enforce') {
            return { allow: false, authenticated: false, status: 401, code: 'AGENT_TOKEN_REQUIRED' };
        }
        return { allow: true, authenticated: false, status: 200, code: 'WARN_UNAUTHENTICATED' };
    }

    if (reason === 'agent_mismatch') {
        return { allow: false, authenticated: false, status: 401, code: 'AGENT_MISMATCH' };
    }

    return { allow: false, authenticated: false, status: 401, code: 'AGENT_TOKEN_INVALID' };
}

/**
 * Sliding-window in-memory rate limiter for failed auth attempts (default: 20/min per key).
 */
function createRateLimiter({ max = 20, windowMs = 60000, now = Date.now } = {}) {
    const buckets = new Map(); // key -> number[] timestamps

    function prune(timestamps, cutoff) {
        let idx = 0;
        while (idx < timestamps.length && timestamps[idx] <= cutoff) {
            idx++;
        }
        return idx > 0 ? timestamps.slice(idx) : timestamps;
    }

    function fail(key) {
        const current = now();
        const cutoff = current - windowMs;
        const prev = buckets.get(key) || [];
        const next = prune(prev, cutoff);
        next.push(current);
        buckets.set(key, next);
        return next.length;
    }

    function isBlocked(key) {
        const current = now();
        const cutoff = current - windowMs;
        const prev = buckets.get(key);
        if (!prev) return false;
        const next = prune(prev, cutoff);
        if (next.length === 0) {
            buckets.delete(key);
            return false;
        }
        buckets.set(key, next);
        return next.length >= max;
    }

    function reset(key) {
        buckets.delete(key);
    }

    function sweep() {
        const cutoff = now() - windowMs;
        let removed = 0;
        for (const [key, timestamps] of buckets.entries()) {
            const next = prune(timestamps, cutoff);
            if (next.length === 0) {
                buckets.delete(key);
                removed++;
            } else {
                buckets.set(key, next);
            }
        }
        return removed;
    }

    return { fail, isBlocked, reset, sweep };
}

/**
 * Resolves effective tenant auth mode ('warn' | 'enforce').
 */
function getAuthMode(settingValue, envDefault) {
    if (settingValue === 'enforce' || settingValue === 'warn') {
        return settingValue;
    }
    if (envDefault === 'enforce') {
        return 'enforce';
    }
    return 'warn';
}

module.exports = {
    generateToken,
    hashToken,
    parseBearer,
    createVerifier,
    bindAgent,
    evaluateAccess,
    createRateLimiter,
    getAuthMode
};
