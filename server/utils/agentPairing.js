'use strict';

const crypto = require('crypto');

// 32 unambiguous symbols (no 0/O, 1/I/L) -> 32^6 = 1,073,741,824 combinations
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LEN = 6;
const NORMALIZED_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;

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

module.exports = {
    generatePairingCode,
    normalizePairingCode,
    hashPairingCode,
    isPairingCodeValid
};
