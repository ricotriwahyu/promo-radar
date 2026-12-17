// Provider interface:
//   { id, label, isActive(): boolean, getPrices({ origin, destination, month }): Promise<Price[]> }
// Price: { origin, destination, departDate, returnDate?, airline, priceIdr, url?, observedAt }

const none = require('./none');
const { createTravelpayouts } = require('./travelpayouts');

/** Picks the official provider when its token is set; otherwise prices come only from the extension. */
function selectProvider(cfg, { fetchImpl } = {}) {
  const tp = createTravelpayouts({ token: cfg.provider.travelpayoutsToken, fetchImpl, userAgent: cfg.userAgent });
  return tp.isActive() ? tp : none;
}

/** Fetches prices for one route and stores them, running the price alert rules. */
async function pollRoute(provider, { store, cfg, origin, destination }) {
  const { recordPrice } = require('../engine');
  const prices = await provider.getPrices({ origin, destination });
  const rules = store.listRules({ enabledOnly: true });
  const alerts = [];
  for (const p of prices) {
    const obs = { ...p, site: p.site || provider.id, originKind: 'provider' };
    const r = recordPrice(store, obs, { at: p.observedAt || new Date().toISOString(), acfg: cfg.alerts, rules });
    alerts.push(...r.alerts);
  }
  return { count: prices.length, alerts };
}

module.exports = { selectProvider, pollRoute };
