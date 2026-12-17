// Validation for panel input: custom alert rules, watchlist entries and notification settings.
const { PAYMENT_LABELS } = require('./sources/parse-utils');

const IATA = /^[A-Z]{3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]?\d|2[0-3]):[0-5]\d$/;
const KINDS = ['train', 'airline', 'bank', 'hotel'];
const ALERT_TYPES = ['new_promo', 'big_discount', 'source_summary', 'price_drop', 'new_low', 'target_price', 'rule', 'expiring'];

function optNumber(v, min, max, name, errors) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) {
    errors.push(`${name} must be between ${min} and ${max}`);
    return null;
  }
  return n;
}

function strList(v, allowed, name, errors) {
  if (v === undefined || v === null || v === '') return [];
  const arr = Array.isArray(v) ? v : String(v).split(',');
  const out = [...new Set(arr.map((x) => String(x).trim()).filter(Boolean))];
  if (allowed) {
    const bad = out.filter((x) => !allowed.includes(x));
    if (bad.length) errors.push(`${name}: unknown value(s) ${bad.join(', ')}`);
  }
  if (out.length > 30) errors.push(`${name}: too many values`);
  return out;
}

/** @returns {{ ok: boolean, value?: object, errors: string[] }} */
function validateRule(body, { sourceIds = [] } = {}) {
  const errors = [];
  const b = body || {};
  const name = String(b.name || '').trim().slice(0, 80);
  if (!name) errors.push('name is required');
  const kind = b.kind;
  if (!['promo', 'price'].includes(kind)) return { ok: false, errors: [...errors, 'kind must be "promo" or "price"'] };
  const c = b.conditions || {};
  let conditions;
  if (kind === 'promo') {
    conditions = {
      keywords: String(c.keywords || '').slice(0, 200),
      sources: strList(c.sources, sourceIds, 'sources', errors),
      kinds: strList(c.kinds, KINDS, 'kinds', errors),
      paymentMethods: strList(c.paymentMethods, PAYMENT_LABELS, 'paymentMethods', errors),
      minDiscountPct: optNumber(c.minDiscountPct, 1, 100, 'minDiscountPct', errors),
      minDiscountIdr: optNumber(c.minDiscountIdr, 1, 1e9, 'minDiscountIdr', errors),
      maxMinSpendIdr: optNumber(c.maxMinSpendIdr, 0, 1e10, 'maxMinSpendIdr', errors),
      requireCode: !!c.requireCode,
    };
  } else {
    const origin = c.origin ? String(c.origin).toUpperCase() : null;
    const destination = c.destination ? String(c.destination).toUpperCase() : null;
    if (origin && !IATA.test(origin)) errors.push('origin must be an IATA code');
    if (destination && !IATA.test(destination)) errors.push('destination must be an IATA code');
    conditions = {
      origin,
      destination,
      sites: strList(c.sites, null, 'sites', errors),
      maxPriceIdr: optNumber(c.maxPriceIdr, 1, 1e9, 'maxPriceIdr', errors),
      maxPctOfMedian: optNumber(c.maxPctOfMedian, 10, 100, 'maxPctOfMedian', errors),
    };
    if (conditions.maxPriceIdr == null && conditions.maxPctOfMedian == null && !errors.length) {
      errors.push('a price rule needs maxPriceIdr or maxPctOfMedian');
    }
  }
  const value = { name, kind, conditions, enabled: b.enabled === undefined ? true : !!b.enabled };
  return errors.length ? { ok: false, errors } : { ok: true, value, errors };
}

function validateWatch(body) {
  const errors = [];
  const b = body || {};
  const origin = String(b.origin || '').toUpperCase();
  const destination = String(b.destination || '').toUpperCase();
  if (!IATA.test(origin) || !IATA.test(destination) || origin === destination) errors.push('origin and destination must be different IATA codes');
  const targetPriceIdr = optNumber(b.targetPriceIdr, 1, 1e9, 'targetPriceIdr', errors);
  const departFrom = b.departFrom ? String(b.departFrom) : null;
  const departTo = b.departTo ? String(b.departTo) : null;
  if (departFrom && !DATE.test(departFrom)) errors.push('departFrom must be YYYY-MM-DD');
  if (departTo && !DATE.test(departTo)) errors.push('departTo must be YYYY-MM-DD');
  if (departFrom && departTo && departFrom > departTo) errors.push('departFrom must be before departTo');
  return errors.length ? { ok: false, errors } : { ok: true, value: { origin, destination, targetPriceIdr, departFrom, departTo }, errors };
}

function validateNotify(input, current) {
  const errors = [];
  const next = { ...current, quietHours: { ...current.quietHours } };
  if (input.quietHours) {
    const q = input.quietHours;
    if (q.enabled !== undefined) next.quietHours.enabled = !!q.enabled;
    for (const k of ['start', 'end']) {
      if (q[k] === undefined) continue;
      if (!HHMM.test(String(q[k]))) errors.push(`quietHours.${k} must be HH:MM`);
      else next.quietHours[k] = String(q[k]).padStart(5, '0');
    }
  }
  if (input.digest !== undefined) {
    if (!['off', 'hourly', 'daily'].includes(input.digest)) errors.push('digest must be off, hourly or daily');
    else next.digest = input.digest;
  }
  if (input.digestHour !== undefined) {
    const h = optNumber(input.digestHour, 0, 23, 'digestHour', errors);
    if (h != null) next.digestHour = Math.round(h);
  }
  if (input.timezone !== undefined) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: String(input.timezone) });
      next.timezone = String(input.timezone);
    } catch {
      errors.push('timezone is not a valid IANA zone');
    }
  }
  if (input.types !== undefined) next.types = strList(input.types, ALERT_TYPES, 'types', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: next, errors };
}

module.exports = { validateRule, validateWatch, validateNotify, KINDS, ALERT_TYPES, IATA };
