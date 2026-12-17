// Alert rules. Pure functions: they take data and thresholds and return alert drafts.
// Each draft has a ref_key so the same alert is never stored twice.

const formatIdr = (n) => 'Rp' + Math.round(n).toLocaleString('id-ID');

function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : Math.round((v[mid - 1] + v[mid]) / 2);
}

function isBigDiscount(promo, { bigDiscountPct, bigDiscountIdr }) {
  return (
    (promo.discountPct != null && promo.discountPct >= bigDiscountPct) ||
    (promo.discountAmountIdr != null && promo.discountAmountIdr >= bigDiscountIdr)
  );
}

/**
 * @param promo   normalised promo (camelCase fields, plus source and sourceName)
 * @param ctx     { isNew, firstRun } — on a source's first run, new-promo alerts are folded into one summary
 * @param cfg     { bigDiscountPct, bigDiscountIdr }
 */
function promoAlerts(promo, { isNew, firstRun }, cfg) {
  const out = [];
  const key = `${promo.source}:${promo.externalId}`;
  const label = promo.code ? `${promo.title} — kode ${promo.code}` : promo.title;
  if (isNew && !firstRun) {
    out.push({
      type: 'new_promo',
      title: `Promo baru · ${promo.sourceName}`,
      body: label,
      link: promo.link,
      refKey: `new:${key}`,
    });
  }
  if (isBigDiscount(promo, cfg)) {
    const amount = promo.discountPct != null ? `${promo.discountPct}%` : formatIdr(promo.discountAmountIdr);
    out.push({
      type: 'big_discount',
      title: `Diskon besar ${amount} · ${promo.sourceName}`,
      body: label,
      link: promo.link,
      // Includes the value so a later, bigger discount on the same promo alerts again.
      refKey: `big:${key}:${promo.discountPct ?? ''}:${promo.discountAmountIdr ?? ''}`,
    });
  }
  return out;
}

function sourceSummaryAlert({ source, sourceName, count, runId }) {
  return {
    type: 'source_summary',
    title: `${sourceName}: ${count} promo dipantau`,
    body: 'First run for this source. From now on you get one alert per new promo.',
    link: null,
    refKey: `summary:${source}:${runId}`,
  };
}

/**
 * Price rules for one new observation.
 * @param obs      { origin, destination, departDate, priceIdr, site, airline, url, id }
 * @param history  previous prices (numbers) for the same route in the last 30 days, without obs
 * @param cfg      { priceDropPct, minObservationsForLow }
 */
function priceAlerts(obs, history, cfg) {
  const out = [];
  const route = `${obs.origin}→${obs.destination}`;
  const when = obs.departDate ? ` (${obs.departDate})` : '';
  const med = median(history);
  const enough = history.length >= cfg.minObservationsForLow;

  if (enough && med && obs.priceIdr <= (med * cfg.priceDropPct) / 100) {
    const pct = Math.round((1 - obs.priceIdr / med) * 100);
    out.push({
      type: 'price_drop',
      title: `${route}${when}: ${formatIdr(obs.priceIdr)} (${pct}% di bawah median)`,
      body: `Median 30 hari ${formatIdr(med)} · ${obs.airline || obs.site}`,
      link: obs.url || null,
      refKey: `drop:${obs.origin}:${obs.destination}:${obs.departDate || ''}:${obs.priceIdr}`,
    });
  }
  if (enough && obs.priceIdr < Math.min(...history)) {
    out.push({
      type: 'new_low',
      title: `${route}${when}: harga terendah baru ${formatIdr(obs.priceIdr)}`,
      body: `Sebelumnya ${formatIdr(Math.min(...history))} · ${obs.airline || obs.site}`,
      link: obs.url || null,
      refKey: `low:${obs.origin}:${obs.destination}:${obs.priceIdr}`,
    });
  }
  return out;
}

/** Alert when a watched route hits its target price (inside the travel window, if one is set). */
function targetPriceAlert(obs, watched) {
  if (!watched?.targetPriceIdr || obs.priceIdr > watched.targetPriceIdr) return [];
  if (obs.departDate && watched.departFrom && obs.departDate < watched.departFrom) return [];
  if (obs.departDate && watched.departTo && obs.departDate > watched.departTo) return [];
  const when = obs.departDate ? ` (${obs.departDate})` : '';
  return [{
    type: 'target_price',
    title: `${obs.origin}→${obs.destination}${when}: ${formatIdr(obs.priceIdr)} ≤ target ${formatIdr(watched.targetPriceIdr)}`,
    body: `${obs.airline || ''}${obs.airline ? ' · ' : ''}${obs.site}`,
    link: obs.url || null,
    refKey: `target:${obs.origin}:${obs.destination}:${obs.departDate || ''}:${obs.priceIdr}`,
  }];
}

// ---- Custom rules (built in the panel) ----

const list = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);

/** Keywords: comma-separated, any one must appear in title/description/terms/code (case-insensitive). */
function keywordHit(keywords, promo) {
  const words = String(keywords || '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
  if (!words.length) return true;
  const hay = [promo.title, promo.description, promo.terms, promo.code].join(' ').toLowerCase();
  return words.some((w) => hay.includes(w));
}

function promoMatchesRule(c, promo) {
  if (!keywordHit(c.keywords, promo)) return false;
  if (list(c.sources).length && !c.sources.includes(promo.source)) return false;
  if (list(c.kinds).length && !c.kinds.includes(promo.kind)) return false;
  if (list(c.paymentMethods).length && !c.paymentMethods.some((m) => (promo.paymentMethods || []).includes(m))) return false;
  if (c.minDiscountPct != null && !(promo.discountPct >= c.minDiscountPct)) return false;
  if (c.minDiscountIdr != null && !(promo.discountAmountIdr >= c.minDiscountIdr)) return false;
  if (c.maxMinSpendIdr != null && promo.minSpendIdr != null && promo.minSpendIdr > c.maxMinSpendIdr) return false;
  if (c.requireCode && !promo.code) return false;
  return true;
}

function priceMatchesRule(c, obs, med) {
  if (c.origin && c.origin !== obs.origin) return false;
  if (c.destination && c.destination !== obs.destination) return false;
  if (list(c.sites).length && !c.sites.includes(obs.site)) return false;
  if (c.maxPriceIdr != null && obs.priceIdr > c.maxPriceIdr) return false;
  if (c.maxPctOfMedian != null && !(med && obs.priceIdr <= (med * c.maxPctOfMedian) / 100)) return false;
  // A rule with no price condition would fire on every observation.
  return c.maxPriceIdr != null || c.maxPctOfMedian != null;
}

/** Alert drafts for every enabled promo rule that matches. */
function promoRuleAlerts(promo, rules) {
  return rules
    .filter((r) => r.enabled && r.kind === 'promo' && promoMatchesRule(r.conditions, promo))
    .map((r) => ({
      type: 'rule',
      title: `Aturan “${r.name}” · ${promo.title}`,
      body: [promo.code && `kode ${promo.code}`, promo.discountText, promo.validUntil && `s.d. ${promo.validUntil}`].filter(Boolean).join(' · ') || null,
      link: promo.link || null,
      refKey: `rule:${r.id}:promo:${promo.source}:${promo.externalId}`,
    }));
}

function priceRuleAlerts(obs, history, rules) {
  const med = median(history);
  return rules
    .filter((r) => r.enabled && r.kind === 'price' && priceMatchesRule(r.conditions, obs, med))
    .map((r) => ({
      type: 'rule',
      title: `Aturan “${r.name}” · ${obs.origin}→${obs.destination} ${formatIdr(obs.priceIdr)}`,
      body: [obs.departDate, obs.airline, obs.site, med && `median ${formatIdr(med)}`].filter(Boolean).join(' · '),
      link: obs.url || null,
      refKey: `rule:${r.id}:price:${obs.origin}:${obs.destination}:${obs.departDate || ''}:${obs.priceIdr}`,
    }));
}

/** Reminder for a saved promo that ends within `days` days (today counts as 0). */
function expiryAlerts(promos, { days, today }) {
  const t0 = Date.parse(`${today}T00:00:00Z`);
  return promos
    .filter((p) => p.validUntil)
    .map((p) => ({ p, left: Math.round((Date.parse(`${p.validUntil}T00:00:00Z`) - t0) / 86400000) }))
    .filter(({ left }) => left >= 0 && left <= days)
    .map(({ p, left }) => ({
      type: 'expiring',
      title: left === 0 ? `Berakhir hari ini · ${p.title}` : `Berakhir ${left} hari lagi · ${p.title}`,
      body: [p.code && `kode ${p.code}`, `s.d. ${p.validUntil}`].filter(Boolean).join(' · '),
      link: p.link || null,
      refKey: `expiring:${p.id}:${p.validUntil}`,
    }));
}

module.exports = {
  median, isBigDiscount, promoAlerts, sourceSummaryAlert, priceAlerts, formatIdr,
  targetPriceAlert, promoMatchesRule, priceMatchesRule, promoRuleAlerts, priceRuleAlerts, expiryAlerts,
};
