// Provider interface:
//   { id, label, isDemo, isActive(): boolean, getPrices({ origin, destination, month }): Promise<Price[]> }
// Price: { origin, destination, departDate, returnDate?, airline, priceIdr, url?, observedAt }

const demo = require('./demo');
const { createTravelpayouts } = require('./travelpayouts');

/** Picks the official provider when its token is set, otherwise the labelled demo provider. */
function selectProvider(cfg, { fetchImpl } = {}) {
  const tp = createTravelpayouts({ token: cfg.provider.travelpayoutsToken, fetchImpl, userAgent: cfg.userAgent });
  return tp.isActive() ? tp : demo;
}

/** Fetches prices for one route and stores them, running the price alert rules. */
async function pollRoute(provider, { store, cfg, origin, destination }) {
  const { recordPrice } = require('../engine');
  const prices = await provider.getPrices({ origin, destination });
  const rules = store.listRules({ enabledOnly: true });
  const alerts = [];
  for (const p of prices) {
    const obs = { ...p, site: p.site || provider.id, originKind: provider.isDemo ? 'demo' : 'provider' };
    const r = recordPrice(store, obs, { at: p.observedAt || new Date().toISOString(), acfg: cfg.alerts, rules });
    alerts.push(...r.alerts);
  }
  return { count: prices.length, alerts };
}

/** Fills 30 days of synthetic history for a route (demo provider only). */
function backfillDemo(store, origin, destination, days = 30) {
  let n = 0;
  for (const p of demo.syntheticSeries(origin, destination, { days, sites: 3 })) {
    if (store.addPrice({ ...p, site: p.site || 'demo', originKind: 'demo' }, p.observedAt).inserted) n++;
  }
  return n;
}

module.exports = { selectProvider, pollRoute, backfillDemo };
