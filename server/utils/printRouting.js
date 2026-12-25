'use strict';

const PREFIX_RE = /^\[(.*?)\]\s*(.*)$/;

/**
 * Extracts optional "[HOSTNAME] PrinterName" prefix from a Windows printer name.
 * Always returns the clean printerName without the "[HOST] " prefix.
 */
function parseAgentFromName(rawName) {
    const str = typeof rawName === 'string' ? rawName.trim() : '';
    if (!str) {
        return { agentId: null, printerName: '' };
    }
    const match = str.match(PREFIX_RE);
    if (match) {
        const agentId = match[1].trim() || null;
        const printerName = match[2].trim();
        return { agentId, printerName };
    }
    return { agentId: null, printerName: str };
}

/**
 * Resolves the target agent and clean printer name for a print job.
 *
 * Rules:
 * - 'disabled' or unknown type -> { ok: false, error: 'disabled' }
 * - 'ethernet' (or legacy 'network') -> targetAgentId = explicit agentId || prefix || null (null = any PC on LAN)
 * - 'usb' | 'windows_print' -> targetAgentId = explicit agentId || prefix || (activeAgentIds.length === 1 ? activeAgentIds[0] : null)
 *   If still null -> { ok: false, error: 'AGENT_REQUIRED' }
 * - printerName is ALWAYS stripped of "[HOST] " prefix; if explicit agentId and prefix differ, explicit agentId wins.
 */
function resolveTarget(config, activeAgentIds = []) {
    if (!config || typeof config !== 'object') {
        return { ok: false, error: 'disabled' };
    }

    const rawType = typeof config.type === 'string' ? config.type.trim().toLowerCase() : 'disabled';
    const normalizedType = rawType === 'network' ? 'ethernet' : rawType;

    if (normalizedType !== 'ethernet' && normalizedType !== 'usb' && normalizedType !== 'windows_print') {
        return { ok: false, error: 'disabled' };
    }

    const explicitAgentId = typeof config.agentId === 'string' ? config.agentId.trim() : '';
    const { agentId: fromName, printerName } = parseAgentFromName(config.printerName);

    if (normalizedType === 'ethernet') {
        const targetAgentId = explicitAgentId || fromName || null;
        return {
            ok: true,
            targetAgentId,
            printerName,
            printerType: 'ethernet'
        };
    }

    // Physical local printers ('usb' | 'windows_print') require a deterministic owner PC
    const activeList = Array.isArray(activeAgentIds)
        ? activeAgentIds.map(id => (typeof id === 'string' ? id.trim() : '')).filter(Boolean)
        : [];

    let targetAgentId = explicitAgentId || fromName || null;
    if (!targetAgentId && activeList.length === 1) {
        targetAgentId = activeList[0];
    }

    if (!targetAgentId) {
        return {
            ok: false,
            error: 'AGENT_REQUIRED',
            printerName,
            printerType: normalizedType
        };
    }

    return {
        ok: true,
        targetAgentId,
        printerName,
        printerType: normalizedType
    };
}

/**
 * Pure predicate matching DB claim semantics:
 * - Job assigned to this agentId -> true
 * - Unassigned job (targetAgentId == null) ONLY if printerType === 'ethernet' -> true
 * - Legacy unassigned jobs without printerType or usb/windows_print -> false
 */
function canClaim(job, agentId) {
    if (!job || !agentId) return false;
    if (job.targetAgentId != null && job.targetAgentId !== '') {
        return job.targetAgentId === agentId;
    }
    return job.printerType === 'ethernet';
}

module.exports = {
    parseAgentFromName,
    resolveTarget,
    canClaim
};
