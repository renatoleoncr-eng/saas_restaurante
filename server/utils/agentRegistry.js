'use strict';

// Map<tenantKey, Map<agentId, { lastSeen, version, printers, authenticated }>>
const _tenants = new Map();
// Map<tenantKey, Set<agentId>>
const _restarts = new Map();
let _sweeperTimer = null;

const MAX_AGENT_ID_LEN = 100;
const MAX_VERSION_LEN = 40;
const MAX_PRINTERS = 50;
const MAX_PRINTER_NAME_LEN = 150;

function normalizeTenantKey(tenantId) {
    if (tenantId === null || tenantId === undefined || tenantId === '') return null;
    return String(tenantId);
}

/**
 * Registers or updates a heartbeat from a print agent for a specific tenant.
 * `authenticated` MUST be set by the server middleware, never trusted from client body.
 */
function ping(tenantId, payload = {}, now = Date.now()) {
    const tKey = normalizeTenantKey(tenantId);
    if (!tKey) return false;

    const rawId = typeof payload.agentId === 'string' ? payload.agentId.trim() : '';
    if (!rawId) return false;
    const agentId = rawId.slice(0, MAX_AGENT_ID_LEN);

    const version = typeof payload.version === 'string'
        ? payload.version.trim().slice(0, MAX_VERSION_LEN) || '0.0.0'
        : '0.0.0';

    const rawPrinters = Array.isArray(payload.printers) ? payload.printers : [];
    const printers = [];
    for (let i = 0; i < rawPrinters.length && printers.length < MAX_PRINTERS; i++) {
        if (typeof rawPrinters[i] === 'string') {
            const p = rawPrinters[i].trim().slice(0, MAX_PRINTER_NAME_LEN);
            if (p) printers.push(p);
        }
    }

    const authenticated = payload.authenticated === true;

    let agents = _tenants.get(tKey);
    if (!agents) {
        agents = new Map();
        _tenants.set(tKey, agents);
    }

    agents.set(agentId, {
        lastSeen: now,
        version,
        printers,
        authenticated
    });

    return true;
}

/**
 * Lists active agents for a tenant within ttlMs, pruning expired entries for that tenant.
 */
function listActive(tenantId, ttlMs = 30000, now = Date.now()) {
    const tKey = normalizeTenantKey(tenantId);
    if (!tKey) return [];

    const agents = _tenants.get(tKey);
    if (!agents) return [];

    const active = [];
    for (const [agentId, info] of agents.entries()) {
        if ((now - info.lastSeen) < ttlMs) {
            active.push({
                agentId,
                version: info.version,
                printers: info.printers,
                authenticated: info.authenticated
            });
        } else {
            agents.delete(agentId);
        }
    }

    if (agents.size === 0) {
        _tenants.delete(tKey);
    }

    return active;
}

/**
 * Returns just the active agentIds for a tenant.
 */
function getActiveAgentIds(tenantId, ttlMs = 30000, now = Date.now()) {
    return listActive(tenantId, ttlMs, now).map(a => a.agentId);
}

/**
 * Queues a one-shot remote restart request for a specific agent within a tenant.
 */
function requestRestart(tenantId, agentId) {
    const tKey = normalizeTenantKey(tenantId);
    const id = typeof agentId === 'string' ? agentId.trim().slice(0, MAX_AGENT_ID_LEN) : '';
    if (!tKey || !id) return false;

    let set = _restarts.get(tKey);
    if (!set) {
        set = new Set();
        _restarts.set(tKey, set);
    }
    set.add(id);
    return true;
}

/**
 * Consumes a pending restart request for (tenantId, agentId). Returns true once, then false.
 */
function consumeRestart(tenantId, agentId) {
    const tKey = normalizeTenantKey(tenantId);
    const id = typeof agentId === 'string' ? agentId.trim().slice(0, MAX_AGENT_ID_LEN) : '';
    if (!tKey || !id) return false;

    const set = _restarts.get(tKey);
    if (!set || !set.has(id)) return false;

    set.delete(id);
    if (set.size === 0) {
        _restarts.delete(tKey);
    }
    return true;
}

/**
 * Purges expired agents across all tenants and deletes empty tenant maps.
 */
function sweep(ttlMs = 120000, now = Date.now()) {
    let removedAgents = 0;
    let removedTenants = 0;

    for (const [tKey, agents] of _tenants.entries()) {
        for (const [agentId, info] of agents.entries()) {
            if ((now - info.lastSeen) >= ttlMs) {
                agents.delete(agentId);
                removedAgents++;
            }
        }
        if (agents.size === 0) {
            _tenants.delete(tKey);
            removedTenants++;
        }
    }

    return { removedAgents, removedTenants, activeTenants: _tenants.size };
}

/**
 * Starts the background periodic sweeper (unref'd so it never blocks process exit).
 */
function startSweeper(intervalMs = 60000, ttlMs = 120000) {
    if (_sweeperTimer) return _sweeperTimer;
    _sweeperTimer = setInterval(() => {
        sweep(ttlMs);
    }, intervalMs);
    if (typeof _sweeperTimer.unref === 'function') {
        _sweeperTimer.unref();
    }
    return _sweeperTimer;
}

/**
 * Clears all in-memory state (for unit/integration tests).
 */
function clearAll() {
    _tenants.clear();
    _restarts.clear();
}

module.exports = {
    ping,
    listActive,
    getActiveAgentIds,
    requestRestart,
    consumeRestart,
    sweep,
    startSweeper,
    clearAll
};
