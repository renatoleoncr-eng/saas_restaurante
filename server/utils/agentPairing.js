'use strict';

const crypto = require('crypto');
const { generateToken, createRateLimiter } = require('./agentAuth');

// 32 unambiguous symbols (no 0/O, 1/I/L) -> 32^6 = 1,073,741,824 combinations
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LEN = 6;
const NORMALIZED_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;
const SLUG_RE = /^[a-z0-9-]+$/;
const MAX_ACTIVE_TOKENS = 20;

function hashPairingCode(normalizedCode) {
    return crypto.createHash('sha256').update(String(normalizedCode), 'utf8').digest('hex');
}

/**
 * Generates a cryptographically random 6-character pairing code formatted as "ABC-234".
 * Only `codeHash` (SHA-256 of normalized 6 chars) is persisted in DB.
 */
function generatePairingCode() {
    let raw = '';
    for (let i = 0; i < CODE_LEN; i++) {
        raw += ALPHABET[crypto.randomInt(0, ALPHABET.length)];
    }
    return {
        code: `${raw.slice(0, 3)}-${raw.slice(3)}`,
        normalized: raw,
        codeHash: hashPairingCode(raw)
    };
}

/**
 * Strips spaces/hyphens, uppercases, and validates against the unambiguous 6-char alphabet.
 * Returns normalized 6-char string or null if invalid.
 */
function normalizePairingCode(input) {
    if (typeof input !== 'string') return null;
    const cleaned = input.replace(/[\s-]+/g, '').toUpperCase();
    if (!NORMALIZED_RE.test(cleaned)) return null;
    return cleaned;
}

/**
 * Checks whether a pairing code record is still usable at `now`.
 */
function isPairingCodeValid(record, now = Date.now()) {
    if (!record || typeof record !== 'object') return false;
    if (record.usedAt) return false;
    const exp = new Date(record.expiresAt).getTime();
    if (!Number.isFinite(exp)) return false;
    return exp > now;
}

/**
 * Creates the Express handler for POST /api/agent/pair (global, no subdomain required).
 * Enforces 5 failed attempts/min per IP, atomic one-time consumption, and issues a bound PrintAgentToken.
 */
function createPairHandler({ maxFailuresPerMin = 5 } = {}) {
    const limiter = createRateLimiter({ max: maxFailuresPerMin, windowMs: 60000 });
    const sweepTimer = setInterval(() => limiter.sweep(), 60000);
    if (typeof sweepTimer.unref === 'function') sweepTimer.unref();

    async function handler(req, res) {
        const ip = req.ip || 'unknown';
        if (limiter.isBlocked(ip)) {
            res.setHeader('Retry-After', '60');
            return res.status(429).json({
                code: 'PAIR_RATE_LIMITED',
                error: 'Demasiados intentos. Espera 1 minuto antes de volver a intentar.'
            });
        }

        try {
            const rawCode = req.body && req.body.code;
            const normalized = normalizePairingCode(rawCode);
            const rawAgentId = req.body && typeof req.body.agentId === 'string' ? req.body.agentId.trim().slice(0, 100) : '';

            if (!normalized || !rawAgentId) {
                limiter.fail(ip);
                return res.status(401).json({
                    code: 'PAIR_CODE_INVALID',
                    error: 'Código inválido o vencido. Genera uno nuevo en la web.'
                });
            }

            const { PrintAgentPairingCode, PrintAgentToken, Tenant } = require('../models');
            const codeHash = hashPairingCode(normalized);
            const record = await PrintAgentPairingCode.findOne({ where: { codeHash } });

            if (!isPairingCodeValid(record, Date.now())) {
                limiter.fail(ip);
                return res.status(401).json({
                    code: 'PAIR_CODE_INVALID',
                    error: 'Código inválido o vencido. Genera uno nuevo en la web.'
                });
            }

            // Atomic one-time consumption
            const [affected] = await PrintAgentPairingCode.update(
                { usedAt: new Date() },
                { where: { id: record.id, usedAt: null } }
            );
            if (affected === 0) {
                limiter.fail(ip);
                return res.status(401).json({
                    code: 'PAIR_CODE_USED',
                    error: 'Este código ya fue utilizado. Genera uno nuevo en la web.'
                });
            }

            const tenant = await Tenant.findByPk(record.TenantId);
            if (!tenant || tenant.status !== 'active' || !SLUG_RE.test(tenant.slug || '')) {
                return res.status(404).json({ error: 'Restaurante no disponible.' });
            }

            const activeCount = await PrintAgentToken.count({
                where: { TenantId: tenant.id, revokedAt: null }
            });
            if (activeCount >= MAX_ACTIVE_TOKENS) {
                return res.status(409).json({
                    code: 'TOKEN_LIMIT_REACHED',
                    error: `Límite máximo de ${MAX_ACTIVE_TOKENS} computadoras activas alcanzado.`
                });
            }

            const { token, tokenHash, tokenPrefix } = generateToken();
            await PrintAgentToken.create({
                label: record.label || rawAgentId.slice(0, 60),
                tokenHash,
                tokenPrefix,
                agentId: rawAgentId,
                lastSeenAt: new Date(),
                lastIp: typeof ip === 'string' ? ip.slice(0, 45) : null,
                createdBy: record.createdBy || null,
                TenantId: tenant.id
            });

            const baseDomain = (process.env.MAIN_DOMAIN || 'maksuites.com.pe').split(',')[0].trim();
            const serverUrl = `https://${tenant.slug}.${baseDomain}`;

            res.setHeader('Cache-Control', 'no-store');
            return res.status(200).json({
                serverUrl,
                token,
                tenantName: tenant.name,
                label: record.label
            });
        } catch (err) {
            console.error('[AgentPair] Error:', err);
            return res.status(500).json({ error: 'Error interno al vincular computadora.' });
        }
    }

    handler.limiter = limiter;
    return handler;
}

module.exports = {
    generatePairingCode,
    normalizePairingCode,
    hashPairingCode,
    isPairingCodeValid,
    createPairHandler
};
