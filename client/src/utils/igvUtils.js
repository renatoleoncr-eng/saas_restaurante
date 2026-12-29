export const IGV_2027_EFFECTIVE_DATE = '2027-01-01';
export const MYPE_RATE_2026 = 10.5;
export const MYPE_RATE_2027 = 15;
const KNOWN_PERU_IGV_RATES = [10, 10.5, 15, 18];

export function getLimaDateString(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Lima',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(now);
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    const d = parts.find(p => p.type === 'day')?.value;
    return `${y}-${m}-${d}`;
}

export function normalizeDateOnly(value) {
    if (!value) return getLimaDateString();
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
        const parsed = new Date(trimmed);
        if (!isNaN(parsed.getTime())) return getLimaDateString(parsed);
        return getLimaDateString();
    }
    if (value instanceof Date && !isNaN(value.getTime())) {
        return getLimaDateString(value);
    }
    return getLimaDateString();
}

export function isMypeSpecialRate(rate) {
    const num = parseFloat(rate);
    return Math.abs(num - MYPE_RATE_2026) < 0.01 || Math.abs(num - MYPE_RATE_2027) < 0.01;
}

export function resolveEffectiveIgvRate(configuredRate, fechaEmision, isExonerado = false) {
    if (isExonerado) return 0;
    const parsed = parseFloat(configuredRate);
    const dateStr = normalizeDateOnly(fechaEmision);

    if (isNaN(parsed)) {
        return dateStr >= IGV_2027_EFFECTIVE_DATE ? MYPE_RATE_2027 : MYPE_RATE_2026;
    }
    if (parsed === 0) return 0;
    if (!isMypeSpecialRate(parsed)) return parsed;

    return dateStr >= IGV_2027_EFFECTIVE_DATE ? MYPE_RATE_2027 : MYPE_RATE_2026;
}

export function inferInvoiceIgvPercent(invoice, fallbackRate = 18, isExonerado = false) {
    if (isExonerado) return 0;
    const total = parseFloat(invoice?.total || 0);
    const igv = parseFloat(invoice?.igv || 0);
    if (igv <= 0) return 0;

    const base = total - igv;
    if (total >= 20 && base > 0) {
        const rawPct = (igv / base) * 100;
        let closest = null;
        let minDiff = Infinity;
        for (const candidate of KNOWN_PERU_IGV_RATES) {
            const diff = Math.abs(rawPct - candidate);
            if (diff < minDiff) {
                minDiff = diff;
                closest = candidate;
            }
        }
        if (closest !== null && minDiff <= 0.8) {
            return closest;
        }
    }

    return resolveEffectiveIgvRate(fallbackRate, invoice?.emitidoAt || invoice?.createdAt, false);
}
