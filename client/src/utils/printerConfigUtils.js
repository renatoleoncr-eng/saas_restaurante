/**
 * Pure utilities for validating and normalizing printer configuration in the UI.
 */

const IPV4_PORT_RE = /^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)(:(\d{1,5}))?$/;
const PREFIX_RE = /^\[(.*?)\]\s*(.*)$/;
const PRINTER_KEYS = ['caja', 'cocina', 'barra'];

export function parseWindowsPrinterOption(value) {
    const raw = typeof value === 'string' ? value.trim() : '';
    const match = raw.match(PREFIX_RE);
    if (match) {
        return {
            agentId: match[1].trim(),
            printerName: match[2].trim()
        };
    }
    return { agentId: '', printerName: raw };
}

export function formatQueueErrorMessage(errorCode) {
    const raw = typeof errorCode === 'string' ? errorCode.trim() : '';
    if (!raw) return 'Error de impresión desconocido';
    if (raw === 'AGENT_REQUIRED') return 'Asigna una computadora a esta impresora';
    if (raw === 'agent_timeout') return 'La PC no respondió a tiempo';
    if (raw === 'usb_path_empty') return 'La ruta del puerto USB está vacía';
    if (raw === 'stale_pending') return 'El trabajo expiró sin ser tomado por ninguna PC';
    if (raw.startsWith('printer_not_found_on_agent:')) {
        const detail = raw.slice('printer_not_found_on_agent:'.length).trim();
        return detail ? `La impresora no existe en esa PC (${detail})` : 'La impresora no existe en esa PC';
    }
    if (raw.startsWith('invalid_ip:')) {
        const detail = raw.slice('invalid_ip:'.length).trim();
        return detail ? `Dirección IP inválida (${detail})` : 'Dirección IP inválida';
    }
    return raw;
}

/**
 * If there is exactly 1 active agent, fills missing agentId on usb/windows_print printers
 * without overwriting an already-selected agentId.
 */
export function autoAssignAgent(printers = {}, activeAgentIds = []) {
    const active = Array.isArray(activeAgentIds)
        ? activeAgentIds.map(a => (typeof a === 'string' ? a.trim() : '')).filter(Boolean)
        : [];
    const next = {};

    for (const key of PRINTER_KEYS) {
        const current = printers[key] || { type: 'disabled', path: '', printerName: '', agentId: '' };
        const copy = { ...current };

        // Normalize legacy "[HOST] PrinterName" format before checking/assigning agentId
        if (copy.type === 'windows_print' && typeof copy.printerName === 'string') {
            const parsed = parseWindowsPrinterOption(copy.printerName);
            if (parsed.agentId) {
                copy.printerName = parsed.printerName;
                if (!(typeof copy.agentId === 'string' && copy.agentId.trim())) {
                    copy.agentId = parsed.agentId;
                }
            }
        }

        if (
            active.length === 1 &&
            (copy.type === 'usb' || copy.type === 'windows_print') &&
            !(typeof copy.agentId === 'string' && copy.agentId.trim())
        ) {
            copy.agentId = active[0];
        }
        next[key] = copy;
    }

    return next;
}

function isValidIpv4WithOptionalPort(value) {
    const raw = typeof value === 'string' ? value.trim() : '';
    const match = raw.match(IPV4_PORT_RE);
    if (!match) return false;
    if (match[5]) {
        const port = parseInt(match[5], 10);
        if (port < 1 || port > 65535) return false;
    }
    return true;
}

/**
 * Validates printer configuration before saving.
 * Returns { valid, errors, warnings }.
 */
export function validatePrinterConfig(printers = {}, activeAgentIds = []) {
    const active = Array.isArray(activeAgentIds)
        ? activeAgentIds.map(a => (typeof a === 'string' ? a.trim() : '')).filter(Boolean)
        : [];
    const errors = {};
    const warnings = {};

    for (const key of PRINTER_KEYS) {
        const prt = printers[key];
        if (!prt || prt.type === 'disabled') continue;

        const type = prt.type;
        const path = typeof prt.path === 'string' ? prt.path.trim() : '';
        const printerName = typeof prt.printerName === 'string' ? prt.printerName.trim() : '';
        const agentId = typeof prt.agentId === 'string' ? prt.agentId.trim() : '';

        if (type === 'usb') {
            if (!path) {
                errors[key] = 'Ingresa la ruta del puerto USB.';
                continue;
            }
            if (!agentId && active.length >= 2) {
                errors[key] = 'Elige la computadora a la que está conectada esta impresora';
                continue;
            }
        } else if (type === 'windows_print') {
            if (!printerName) {
                errors[key] = 'Selecciona o ingresa el nombre de la impresora en Windows.';
                continue;
            }
            if (!agentId && active.length >= 2) {
                errors[key] = 'Elige la computadora a la que está conectada esta impresora';
                continue;
            }
        } else if (type === 'ethernet') {
            if (!isValidIpv4WithOptionalPort(path)) {
                errors[key] = 'Ingresa una dirección IPv4 válida (ej. 192.168.1.50 o 192.168.1.50:9100).';
                continue;
            }
        }

        // Chosen agentId not currently active is allowed (PC temporarily offline), but emits a warning
        if (agentId && active.length > 0 && !active.includes(agentId)) {
            warnings[key] = `La computadora "${agentId}" no está conectada en este momento.`;
        }
    }

    return {
        valid: Object.keys(errors).length === 0,
        errors,
        warnings
    };
}
