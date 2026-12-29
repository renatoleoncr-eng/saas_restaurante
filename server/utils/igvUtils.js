const IGV_2027_EFFECTIVE_DATE = '2027-01-01';
const MYPE_RATE_2026 = 10.5;
const MYPE_RATE_2027 = 15;
const KNOWN_PERU_IGV_RATES = [10, 10.5, 15, 18];

/**
 * Returns current date in America/Lima as YYYY-MM-DD.
 */
function getLimaDateString(now = new Date()) {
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

/**
 * Normalizes a Date, ISO timestamp, or YYYY-MM-DD string to YYYY-MM-DD (America/Lima).
 */
function normalizeDateOnly(value) {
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

function isMypeSpecialRate(rate) {
    const num = parseFloat(rate);
    return Math.abs(num - MYPE_RATE_2026) < 0.01 || Math.abs(num - MYPE_RATE_2027) < 0.01;
}

/**
 * Resolves the effective IGV percentage for a given emission date.
 * - Exonerado (Ley Amazonía) or 0% -> 0
 * - General regime (18%) or any non-MYPE custom rate -> untouched
 * - MYPE special rate (10.5% or 15%):
 *     fechaEmision < '2027-01-01'  -> 10.5
 *     fechaEmision >= '2027-01-01' -> 15
 */
function resolveEffectiveIgvRate(configuredRate, fechaEmision, isExonerado = false) {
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

/**
 * Infers the original IGV percentage of an already-emitted invoice (for Credit Notes & thermal printing).
 */
function inferOriginalIgvRate(totalAmount, igvAmount, fallbackRate, originalDate, isExonerado = false) {
    if (isExonerado) return 0;
    const total = parseFloat(totalAmount || 0);
    const igv = parseFloat(igvAmount || 0);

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

    return resolveEffectiveIgvRate(fallbackRate, originalDate, false);
}

/**
 * Idempotent migration: updates all restaurant tenants with MYPE 10.5% IGV (non-exonerated) to 15%
 * once America/Lima reaches 2027-01-01. Never touches 18% or exonerated tenants.
 */
async function migrateMypeIgvTo2027(BillingConfigModel, now = new Date()) {
    const todayLima = getLimaDateString(now);
    if (todayLima < IGV_2027_EFFECTIVE_DATE) {
        return { migrated: 0, skipped: true, todayLima };
    }

    const configs = await BillingConfigModel.findAll();
    let migrated = 0;

    for (const cfg of configs) {
        if (cfg.operacionesExoneradas) continue;
        const currentVal = parseFloat(cfg.igvTasa);
        if (!isNaN(currentVal) && Math.abs(currentVal - MYPE_RATE_2026) < 0.01) {
            await cfg.update({ igvTasa: MYPE_RATE_2027 });
            migrated++;
            console.log(`[IGV 2027 Migration] TenantId=${cfg.TenantId}: igvTasa actualizado ${currentVal}% -> ${MYPE_RATE_2027}%`);
        }
    }

    if (migrated > 0) {
        console.log(`[IGV 2027 Migration] Completado: ${migrated} restaurante(s) migrado(s) a ${MYPE_RATE_2027}%.`);
    }

    return { migrated, skipped: false, todayLima };
}

module.exports = {
    IGV_2027_EFFECTIVE_DATE,
    MYPE_RATE_2026,
    MYPE_RATE_2027,
    getLimaDateString,
    normalizeDateOnly,
    resolveEffectiveIgvRate,
    inferOriginalIgvRate,
    migrateMypeIgvTo2027
};
