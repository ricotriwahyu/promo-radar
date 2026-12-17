// Glue between storage and the pure alert rules: every place that stores a promo or a price
// (watcher, extension endpoint, provider poll, reminders) goes through here, so all of them
// apply the same built-in thresholds, watchlist targets and custom rules.

const {
  promoAlerts, priceAlerts, targetPriceAlert, promoRuleAlerts, priceRuleAlerts, expiryAlerts,
} = require('./alerts');

/** Alert drafts for one stored promo: built-in rules plus custom promo rules. */
function promoDrafts(promo, ctx, acfg, rules) {
  return [...promoAlerts(promo, ctx, acfg), ...promoRuleAlerts(promo, rules)];
}

/**
 * Stores one price observation and returns { inserted, alerts } (alerts already stored).
 * With evaluate=false the price is only kept for history (e.g. the non-cheapest prices on a page).
 */
function recordPrice(store, obs, { at = new Date().toISOString(), acfg, rules = store.listRules({ enabledOnly: true }), evaluate = true } = {}) {
  const r = store.addPrice(obs, at);
  if (!r.inserted) return { inserted: false, alerts: [] };
  if (!evaluate) return { inserted: true, alerts: [] };
  const drafts = [
    ...priceAlerts(obs, r.history, acfg),
    ...targetPriceAlert(obs, store.getWatched(obs.origin, obs.destination)),
    ...priceRuleAlerts(obs, r.history, rules),
  ];
  return { inserted: true, alerts: store.addAlerts(drafts, at) };
}

/** Runs every enabled promo rule over the promos stored now (used when a rule is created or edited). */
function backfillRule(store, rule) {
  if (!rule.enabled || rule.kind !== 'promo') return [];
  const drafts = store.listPromos({ limit: 1000 }).flatMap((p) => promoRuleAlerts(p, [rule]));
  return store.addAlerts(drafts);
}

/** Reminders for saved promos that end soon. Safe to call often: each reminder is stored once. */
function checkExpiry(store, acfg, today = new Date().toISOString().slice(0, 10)) {
  const days = acfg.expiryReminderDays ?? 3;
  return store.addAlerts(expiryAlerts(store.savedActivePromos(today), { days, today }));
}

module.exports = { promoDrafts, recordPrice, backfillRule, checkExpiry };
