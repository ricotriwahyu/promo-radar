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

module.exports = { median, isBigDiscount, promoAlerts, sourceSummaryAlert, priceAlerts, formatIdr };
