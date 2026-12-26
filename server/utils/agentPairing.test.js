'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
    generatePairingCode,
    normalizePairingCode,
    hashPairingCode,
    isPairingCodeValid
} = require('./agentPairing');

describe('agentPairing', () => {
    it('generates formatted XXX-XXX codes with matching sha256 hash', () => {
        const a = generatePairingCode();
        const b = generatePairingCode();
        assert.match(a.code, /^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
        assert.equal(a.normalized.length, 6);
        assert.equal(a.codeHash, hashPairingCode(a.normalized));
        assert.equal(a.codeHash.length, 64);
        assert.notEqual(a.code, b.code);
    });

    it('normalizes lowercase, spaces and hyphens cleanly', () => {
        assert.equal(normalizePairingCode('abc-234'), 'ABC234');
        assert.equal(normalizePairingCode('  a b c - 2 3 4 '), 'ABC234');
        assert.equal(normalizePairingCode('XYZ789'), 'XYZ789');
    });

    it('rejects ambiguous characters (0, O, 1, I, L) and wrong lengths', () => {
        assert.equal(normalizePairingCode('ABC-012'), null);
        assert.equal(normalizePairingCode('ABC-O23'), null);
        assert.equal(normalizePairingCode('ABC-I23'), null);
        assert.equal(normalizePairingCode('ABC-L23'), null);
        assert.equal(normalizePairingCode('ABC-23'), null);
        assert.equal(normalizePairingCode('ABC-2345'), null);
        assert.equal(normalizePairingCode(null), null);
    });

    it('validates unused and unexpired records', () => {
        const now = 100000;
        assert.equal(isPairingCodeValid({ usedAt: null, expiresAt: new Date(now + 60000) }, now), true);
    });

    it('rejects used, expired, or missing records', () => {
        const now = 100000;
        assert.equal(isPairingCodeValid({ usedAt: new Date(now - 1000), expiresAt: new Date(now + 60000) }, now), false);
        assert.equal(isPairingCodeValid({ usedAt: null, expiresAt: new Date(now - 1) }, now), false);
        assert.equal(isPairingCodeValid({ usedAt: null, expiresAt: new Date(now) }, now), false);
        assert.equal(isPairingCodeValid(null, now), false);
    });
});
