'use strict';

const {
    parseBearer,
    createVerifier,
    bindAgent,
    evaluateAccess,
    createRateLimiter,
    getAuthMode
} = require('./agentAuth');

function getModels() {
    return require('../models');
}

const verifier = createVerifier({
    findByHash: async (tokenHash) => {
        const { PrintAgentToken } = getModels();
        const row = await PrintAgentToken.findOne({ where: { tokenHash } });
        return row ? row.toJSON() : null;
    }
});

const rateLimiter = createRateLimiter({ max: 20, windowMs: 60000 });
const _limiterSweep = setInterval(() => rateLimiter.sweep(), 60000);
if (typeof _limiterSweep.unref === 'function') _limiterSweep.unref();

// Cache tenant auth mode for 30s to avoid hitting DB on every long-poll
const _modeCache = new Map(); // tenantKey -> { mode, expiresAt }
const MODE_CACHE_TTL_MS = 30000;

async function getTenantAuthMode(tenantId) {
    const key = String(tenantId);
    const cached = _modeCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.mode;
    }

    let settingVal = null;
    try {
        const { Setting } = getModels();
        const row = await Setting.findOne({
            where: { key: 'agent_auth_mode', TenantId: tenantId }
        });
        settingVal = row ? row.value : null;
    } catch (err) {
        console.error('[AgentAuth] Error reading agent_auth_mode:', err.message);
    }

    const mode = getAuthMode(settingVal, process.env.PRINT_AGENT_AUTH_DEFAULT);
    _modeCache.set(key, { mode, expiresAt: Date.now() + MODE_CACHE_TTL_MS });
    return mode;
}

function invalidateTenantAuthMode(tenantId) {
    if (tenantId != null) {
        _modeCache.delete(String(tenantId));
    } else {
        _modeCache.clear();
    }
}

// Throttle DB updates of lastSeenAt/lastIp to at most once per 60s per tokenId
const _lastTouchMap = new Map(); // tokenId -> timestamp
const TOUCH_INTERVAL_MS = 60000;

async function touchTokenUsage(record, { agentId, bindNeeded, ip }) {
    const now = Date.now();
    const last = _lastTouchMap.get(record.id) || 0;
    if (!bindNeeded && (now - last) < TOUCH_INTERVAL_MS) {
        return;
    }
    _lastTouchMap.set(record.id, now);
    try {
        const { PrintAgentToken } = getModels();
        const updates = {
            lastSeenAt: new Date(now),
            lastIp: typeof ip === 'string' ? ip.slice(0, 45) : null
        };
        if (bindNeeded && agentId) {
            updates.agentId = agentId.slice(0, 100);
        }
        await PrintAgentToken.update(updates, { where: { id: record.id } });
        if (bindNeeded && agentId) {
            // Update cached record so subsequent checks see the bound agentId immediately
            record.agentId = updates.agentId;
        }
    } catch (err) {
        console.error('[AgentAuth] Error updating token usage:', err.message);
    }
}

/**
 * Per-route middleware factory for print agent endpoints.
 * NEVER mount via printerAgentRouter.use(...) because printerAgentRouter is mounted at '/api'
 * before user routes! Always pass per route:
 *   - agent-ping: requireAgentBind: true
 *   - pending:    requireAgentBind: true
 *   - jobs/:id/ack: requireAgentBind: false
 */
function createAgentAuthMiddleware({ requireAgentBind = true } = {}) {
    return async function agentAuthMiddleware(req, res, next) {
        try {
            const tenantId = req.tenant && req.tenant.id;
            if (!tenantId) {
                return res.status(400).json({ error: 'TENANT_REQUIRED' });
            }

            const ip = req.ip || 'unknown';
            const rateKey = `${tenantId}:${ip}`;

            if (rateLimiter.isBlocked(rateKey)) {
                res.setHeader('Retry-After', '60');
                return res.status(429).json({ code: 'AGENT_AUTH_RATE_LIMITED', error: 'Too many failed attempts' });
            }

            const rawToken = parseBearer(req.headers['authorization']);
            const mode = await getTenantAuthMode(tenantId);

            let verifyResult = await verifier.verify(rawToken, tenantId);
            let bindNeeded = false;
            const incomingAgentId =
                (req.body && typeof req.body.agentId === 'string' && req.body.agentId.trim()) ||
                (req.query && typeof req.query.agentId === 'string' && req.query.agentId.trim()) ||
                '';

            if (verifyResult.ok && requireAgentBind) {
                const bindRes = bindAgent(verifyResult.record, incomingAgentId);
                if (!bindRes.ok) {
                    verifyResult = { ok: false, reason: bindRes.reason };
                } else {
                    bindNeeded = bindRes.bindNeeded;
                }
            }

            const decision = evaluateAccess({ mode, verifyResult });
            if (!decision.allow) {
                rateLimiter.fail(rateKey);
                return res.status(decision.status).json({ code: decision.code, error: decision.code });
            }

            if (decision.authenticated && verifyResult.record) {
                req.agentAuth = { authenticated: true, tokenId: verifyResult.record.id };
                await touchTokenUsage(verifyResult.record, {
                    agentId: incomingAgentId,
                    bindNeeded,
                    ip
                });
            } else {
                req.agentAuth = { authenticated: false, tokenId: null };
            }

            return next();
        } catch (err) {
            console.error('[AgentAuth] Middleware error:', err);
            return res.status(500).json({ error: 'Internal print agent error' });
        }
    };
}

function resetRuntimeState() {
    verifier.clear();
    _modeCache.clear();
    _lastTouchMap.clear();
}

module.exports = {
    verifier,
    rateLimiter,
    getTenantAuthMode,
    invalidateTenantAuthMode,
    createAgentAuthMiddleware,
    resetRuntimeState
};
