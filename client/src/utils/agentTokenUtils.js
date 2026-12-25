/**
 * Pure utilities for Print Agent Token management UI.
 */

export function classifyToken(token, now = Date.now()) {
    if (!token || typeof token !== 'object') return 'inactive';
    if (token.revokedAt) return 'revoked';
    if (!token.lastSeenAt) return 'unused';
    const ts = new Date(token.lastSeenAt).getTime();
    if (!Number.isFinite(ts)) return 'unused';
    return (now - ts) <= 60 * 1000 ? 'active' : 'inactive';
}

export function formatLastSeen(lastSeenAt, now = Date.now()) {
    if (!lastSeenAt) return 'nunca';
    const ts = new Date(lastSeenAt).getTime();
    if (!Number.isFinite(ts)) return 'nunca';

    const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
    if (diffSec < 60) return `hace ${diffSec} s`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `hace ${diffMin} min`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `hace ${diffHours} h`;
    const diffDays = Math.floor(diffHours / 24);
    return `hace ${diffDays} d`;
}

export function canEnforce(agents = []) {
    const list = Array.isArray(agents) ? agents : [];
    const blockingAgents = list
        .filter(a => a && a.authenticated === false)
        .map(a => a.agentId || 'PC desconocida');
    return {
        allowed: blockingAgents.length === 0,
        blockingAgents
    };
}

export function maskToken(prefix) {
    const clean = typeof prefix === 'string' ? prefix.trim() : '';
    if (!clean) return 'pa_••••••••';
    return `${clean}••••••••`;
}
