const path = require('node:path');
const express = require('express');
const { validatePriceMessage } = require('../extension/lib/validate');
const { buildLinks } = require('../public/deeplinks');
const { priceAlerts } = require('./alerts');
const { promosFeed, alertsFeed } = require('./rss');
const { DROPPED, SOURCES } = require('./sources');
const { backfillDemo } = require('./providers');

const IATA = /^[A-Z]{3}$/;

/** Alert thresholds: .env defaults, overridden by values saved from the panel. */
function alertConfig(cfg, store) {
  return { ...cfg.alerts, ...store.getSetting('alerts', {}) };
}

/**
 * @param ctx { store, cfg, provider, notifier, runWatcher(sourceIds?) }
 */
function createApp(ctx) {
  const { store, cfg } = ctx;
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' https: data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    });
    // The price logger extension posts from a chrome-extension:// origin.
    const origin = req.get('origin');
    if (origin && /^(chrome|moz)-extension:\/\//.test(origin) && req.path.startsWith('/api/prices')) {
      res.set({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' });
      if (req.method === 'OPTIONS') return res.sendStatus(204);
    }
    next();
  });

  const baseUrl = (req) => cfg.publicUrl || `${req.protocol}://${req.get('host')}`;
  const notify = (alerts) => ctx.notifier?.notify(alerts).catch(() => {});

  app.get('/api/health', (req, res) => res.json({ ok: true, name: 'promo-radar', time: new Date().toISOString() }));

  app.get('/api/overview', (req, res) => {
    const sources = cfg.watcher.sources
      .filter((id) => SOURCES[id])
      .map((id) => {
        const s = SOURCES[id];
        const last = store.lastRun(id);
        const lastOk = store.lastRun(id, { okOnly: true });
        return {
          id, name: s.name, homepage: s.homepage, kind: s.kind,
          lastRun: last ? { at: last.started_at, status: last.status, found: last.found, newCount: last.new_count, message: last.message } : null,
          lastOkAt: lastOk?.started_at || null,
        };
      });
    res.json({
      counts: store.counts(),
      provider: { id: ctx.provider.id, label: ctx.provider.label, isDemo: ctx.provider.isDemo },
      watcher: { enabled: cfg.watcher.enabled, intervalHours: cfg.watcher.sourceIntervalHours, hostDelayMs: cfg.watcher.hostDelayMs, userAgent: cfg.userAgent },
      sources,
      dropped: DROPPED,
      notifyChannels: ctx.notifier?.channels || [],
      alerts: alertConfig(cfg, store),
      watched: store.listWatched(),
    });
  });

  app.get('/api/promos', (req, res) => {
    res.json(
      store.listPromos({
        source: req.query.source || undefined,
        q: req.query.q ? String(req.query.q).slice(0, 80) : undefined,
        minDiscount: req.query.minDiscount,
        activeOnly: req.query.all !== '1',
        limit: req.query.limit,
      }),
    );
  });

  app.get('/api/alerts', (req, res) => {
    res.json(store.listAlerts({ sinceId: req.query.sinceId, limit: req.query.limit, unreadOnly: req.query.unread === '1' }));
  });

  app.post('/api/alerts/read', (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => Number.isInteger(x)) : null;
    res.json({ updated: store.markAlertsRead(ids) });
  });

  // Price logger extension endpoint.
  app.post('/api/prices', (req, res) => {
    const v = validatePriceMessage(req.body);
    if (!v.ok) return res.status(400).json({ error: 'invalid price message', details: v.errors });
    const m = v.value;
    const acfg = alertConfig(cfg, store);
    const at = new Date().toISOString();
    const created = [];
    let stored = 0;
    // Only the cheapest price on a page drives alerts; every price is kept for history.
    const sorted = [...m.prices].sort((a, b) => a.priceIdr - b.priceIdr);
    sorted.forEach((p, i) => {
      const obs = { origin: m.origin, destination: m.destination, departDate: m.departDate, returnDate: m.returnDate, airline: p.airline, priceIdr: p.priceIdr, site: m.site, url: m.url, originKind: 'extension' };
      const r = store.addPrice(obs, at);
      if (!r.inserted) return;
      stored++;
      if (i === 0) created.push(...store.addAlerts(priceAlerts(obs, r.history, acfg), at));
    });
    notify(created);
    res.status(201).json({ stored, alerts: created });
  });

  app.get('/api/routes', (req, res) => res.json(store.listRoutes()));

  app.get('/api/routes/:origin/:destination/history', (req, res) => {
    const o = req.params.origin.toUpperCase();
    const d = req.params.destination.toUpperCase();
    if (!IATA.test(o) || !IATA.test(d)) return res.status(400).json({ error: 'route must be two IATA codes' });
    const days = Math.min(Number(req.query.days) || 60, 365);
    res.json({ origin: o, destination: d, history: store.routeHistory(o, d, days), summary: store.listRoutes().find((r) => r.origin === o && r.destination === d) || null });
  });

  app.post('/api/routes/watch', async (req, res) => {
    const o = String(req.body?.origin || '').toUpperCase();
    const d = String(req.body?.destination || '').toUpperCase();
    if (!IATA.test(o) || !IATA.test(d) || o === d) return res.status(400).json({ error: 'origin and destination must be different IATA codes' });
    store.watchRoute(o, d);
    let backfilled = 0;
    if (ctx.provider.isDemo) backfilled = backfillDemo(store, o, d);
    res.status(201).json({ origin: o, destination: d, provider: ctx.provider.id, backfilled });
  });

  app.delete('/api/routes/watch/:origin/:destination', (req, res) => {
    const n = store.unwatchRoute(req.params.origin.toUpperCase(), req.params.destination.toUpperCase());
    res.status(n ? 204 : 404).end();
  });

  app.get('/api/deeplinks', (req, res) => {
    const r = buildLinks(req.query);
    res.status(r.ok ? 200 : 400).json(r);
  });

  app.get('/api/settings', (req, res) => res.json({ alerts: alertConfig(cfg, store) }));

  app.put('/api/settings', (req, res) => {
    const input = req.body?.alerts || {};
    const limits = { bigDiscountPct: [1, 100], bigDiscountIdr: [0, 100000000], priceDropPct: [10, 100], minObservationsForLow: [1, 100] };
    const next = { ...store.getSetting('alerts', {}) };
    for (const [k, [min, max]] of Object.entries(limits)) {
      if (input[k] === undefined) continue;
      const n = Number(input[k]);
      if (!Number.isFinite(n) || n < min || n > max) return res.status(400).json({ error: `${k} must be between ${min} and ${max}` });
      next[k] = n;
    }
    store.setSetting('alerts', next);
    res.json({ alerts: alertConfig(cfg, store) });
  });

  app.post('/api/watcher/run', async (req, res) => {
    if (!ctx.runWatcher) return res.status(503).json({ error: 'watcher not available' });
    const ids = req.body?.source ? [String(req.body.source)] : undefined;
    res.json(await ctx.runWatcher(ids));
  });

  app.get('/feed/promos.xml', (req, res) => {
    res.type('application/rss+xml').send(promosFeed(store.listPromos({ limit: 100 }), baseUrl(req)));
  });
  app.get('/feed/alerts.xml', (req, res) => {
    res.type('application/rss+xml').send(alertsFeed(store.listAlerts({ limit: 100 }), baseUrl(req)));
  });

  app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '5m' }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    res.status(status).json({ error: status === 500 ? 'internal error' : err.message });
  });
  return app;
}

module.exports = { createApp, alertConfig };
