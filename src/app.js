const path = require('node:path');
const express = require('express');
const { validatePriceMessage } = require('../extension/lib/validate');
const { buildLinks } = require('../public/deeplinks');
const { promosFeed, alertsFeed } = require('./rss');
const { DROPPED, SOURCES } = require('./sources');
const { PAYMENT_LABELS } = require('./sources/parse-utils');
const { backfillDemo } = require('./providers');
const { recordPrice, backfillRule } = require('./engine');
const { notifySettings } = require('./dispatch');
const { validateRule, validateWatch, validateNotify, IATA, KINDS, ALERT_TYPES } = require('./validate-input');
const { COLUMNS, toCsv, dataset } = require('./export');

/** Alert thresholds: .env defaults, overridden by values saved from the panel. */
function alertConfig(cfg, store) {
  return { ...cfg.alerts, ...store.getSetting('alerts', {}) };
}

// Routes the browser extension may call from its chrome-extension:// origin.
const EXTENSION_ROUTES = [
  ['POST', /^\/api\/prices$/],
  ['GET', /^\/api\/alerts$/],
  ['POST', /^\/api\/alerts\/read$/],
  ['GET', /^\/api\/health$/],
];

/**
 * @param ctx { store, cfg, provider, notifier, dispatcher, runWatcher(sourceIds?) }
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
    // The price logger extension calls a few routes from a chrome-extension:// origin.
    const origin = req.get('origin');
    if (origin && /^(chrome|moz)-extension:\/\//.test(origin) && EXTENSION_ROUTES.some(([, re]) => re.test(req.path))) {
      const methods = EXTENSION_ROUTES.filter(([, re]) => re.test(req.path)).map(([m]) => m);
      res.set({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': [...methods, 'OPTIONS'].join(', '), Vary: 'Origin' });
      if (req.method === 'OPTIONS') return res.sendStatus(204);
    }
    next();
  });

  const baseUrl = (req) => cfg.publicUrl || `${req.protocol}://${req.get('host')}`;
  // Alerts leave the panel through the dispatcher (quiet hours, digest); without one, straight to the notifier.
  const notify = (alerts) => {
    if (!alerts?.length) return;
    const p = ctx.dispatcher ? ctx.dispatcher.dispatch(alerts) : ctx.notifier?.notify(alerts);
    Promise.resolve(p).catch(() => {});
  };
  const route = (req) => {
    const o = String(req.params.origin || '').toUpperCase();
    const d = String(req.params.destination || '').toUpperCase();
    return IATA.test(o) && IATA.test(d) ? { o, d } : null;
  };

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
      notify: notifySettings(store),
      watched: store.listWatched(),
      paymentLabels: PAYMENT_LABELS,
      kinds: KINDS,
      alertTypes: ALERT_TYPES,
    });
  });

  const promoQuery = (query) => ({
    source: query.source || undefined,
    kind: query.kind || undefined,
    q: query.q ? String(query.q).slice(0, 80) : undefined,
    minDiscount: query.minDiscount,
    payment: query.payment ? String(query.payment).slice(0, 40) : undefined,
    maxMinSpend: query.maxMinSpend !== undefined && query.maxMinSpend !== '' && Number.isFinite(Number(query.maxMinSpend)) ? Number(query.maxMinSpend) : undefined,
    expiringDays: query.expiringDays !== undefined && query.expiringDays !== '' ? Math.min(Math.max(Number(query.expiringDays) || 0, 0), 365) : undefined,
    hasCode: query.hasCode === '1',
    savedOnly: query.saved === '1',
    sort: ['new', 'discount', 'expiring'].includes(query.sort) ? query.sort : 'new',
    activeOnly: query.all !== '1',
    limit: query.limit,
  });

  app.get('/api/promos', (req, res) => res.json(store.listPromos(promoQuery(req.query))));
  app.get('/api/promos/facets', (req, res) => res.json(store.promoFacets()));

  app.post('/api/promos/:id/save', (req, res) => {
    if (!store.savePromo(req.params.id)) return res.status(404).json({ error: 'promo not found' });
    res.status(201).json(store.getPromoById(req.params.id));
  });
  app.delete('/api/promos/:id/save', (req, res) => {
    res.status(store.unsavePromo(req.params.id) ? 204 : 404).end();
  });

  app.get('/api/alerts', (req, res) => {
    res.json(store.listAlerts({ sinceId: req.query.sinceId, limit: req.query.limit, unreadOnly: req.query.unread === '1', type: req.query.type }));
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
    const rules = store.listRules({ enabledOnly: true });
    // Only the cheapest price on a page drives alerts; every price is kept for history.
    const sorted = [...m.prices].sort((a, b) => a.priceIdr - b.priceIdr);
    sorted.forEach((p, i) => {
      const obs = { origin: m.origin, destination: m.destination, departDate: m.departDate, returnDate: m.returnDate, airline: p.airline, priceIdr: p.priceIdr, site: m.site, url: m.url, originKind: 'extension' };
      const r = recordPrice(store, obs, { at, acfg, rules, evaluate: i === 0 });
      if (!r.inserted) return;
      stored++;
      created.push(...r.alerts);
    });
    notify(created);
    res.status(201).json({ stored, alerts: created });
  });

  app.get('/api/routes', (req, res) => res.json(store.listRoutes()));

  app.get('/api/routes/:origin/:destination/history', (req, res) => {
    const r = route(req);
    if (!r) return res.status(400).json({ error: 'route must be two IATA codes' });
    const days = Math.min(Number(req.query.days) || 60, 365);
    res.json({
      origin: r.o, destination: r.d, history: store.routeHistory(r.o, r.d, days),
      summary: store.listRoutes().find((x) => x.origin === r.o && x.destination === r.d) || null,
      watched: store.getWatched(r.o, r.d),
    });
  });

  // Lowest price per departure date (heatmap).
  app.get('/api/routes/:origin/:destination/calendar', (req, res) => {
    const r = route(req);
    if (!r) return res.status(400).json({ error: 'route must be two IATA codes' });
    const days = Math.min(Number(req.query.days) || 30, 365);
    res.json({ origin: r.o, destination: r.d, days, cells: store.calendar(r.o, r.d, { days }) });
  });

  // Per-site comparison of the prices the extension (or provider) saw.
  app.get('/api/routes/:origin/:destination/compare', (req, res) => {
    const r = route(req);
    if (!r) return res.status(400).json({ error: 'route must be two IATA codes' });
    const departDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? req.query.date : undefined;
    const days = Math.min(Number(req.query.days) || 30, 365);
    res.json({ origin: r.o, destination: r.d, departDate: departDate || null, sites: store.compare(r.o, r.d, { days, departDate }) });
  });

  // Watchlist: routes with a summary and the optional target price / travel window.
  app.get('/api/watchlist', (req, res) => {
    const routes = store.listRoutes();
    res.json(
      store.listWatched().map((w) => {
        const s = routes.find((x) => x.origin === w.origin && x.destination === w.destination) || null;
        return { ...w, summary: s, targetHit: !!(w.targetPriceIdr && s?.latest != null && s.latest <= w.targetPriceIdr) };
      }),
    );
  });

  app.post('/api/routes/watch', async (req, res) => {
    const v = validateWatch(req.body);
    if (!v.ok) return res.status(400).json({ error: v.errors.join('; ') });
    const { origin: o, destination: d, ...opts } = v.value;
    const existed = !!store.getWatched(o, d);
    store.watchRoute(o, d, opts);
    let backfilled = 0;
    if (ctx.provider.isDemo && !existed) backfilled = backfillDemo(store, o, d);
    res.status(existed ? 200 : 201).json({ ...store.getWatched(o, d), provider: ctx.provider.id, backfilled });
  });

  app.delete('/api/routes/watch/:origin/:destination', (req, res) => {
    const n = store.unwatchRoute(req.params.origin.toUpperCase(), req.params.destination.toUpperCase());
    res.status(n ? 204 : 404).end();
  });

  app.get('/api/deeplinks', (req, res) => {
    const r = buildLinks(req.query);
    res.status(r.ok ? 200 : 400).json(r);
  });

  app.get('/api/settings', (req, res) => res.json({ alerts: alertConfig(cfg, store), notify: notifySettings(store) }));

  app.put('/api/settings', (req, res) => {
    const input = req.body?.alerts || {};
    const limits = { bigDiscountPct: [1, 100], bigDiscountIdr: [0, 100000000], priceDropPct: [10, 100], minObservationsForLow: [1, 100], expiryReminderDays: [0, 60] };
    const next = { ...store.getSetting('alerts', {}) };
    for (const [k, [min, max]] of Object.entries(limits)) {
      if (input[k] === undefined) continue;
      const n = Number(input[k]);
      if (!Number.isFinite(n) || n < min || n > max) return res.status(400).json({ error: `${k} must be between ${min} and ${max}` });
      next[k] = n;
    }
    let notifyNext = null;
    if (req.body?.notify) {
      const v = validateNotify(req.body.notify, notifySettings(store));
      if (!v.ok) return res.status(400).json({ error: v.errors.join('; ') });
      notifyNext = v.value;
    }
    store.setSetting('alerts', next);
    if (notifyNext) store.setSetting('notify', notifyNext);
    res.json({ alerts: alertConfig(cfg, store), notify: notifySettings(store) });
  });

  // ---- Custom alert rules ----
  const sourceIds = Object.keys(SOURCES);
  app.get('/api/rules', (req, res) => res.json(store.listRules()));

  app.post('/api/rules', (req, res) => {
    const v = validateRule(req.body, { sourceIds });
    if (!v.ok) return res.status(400).json({ error: v.errors.join('; ') });
    const rule = store.addRule(v.value);
    // A new promo rule is checked against the promos already stored, so it is useful right away.
    const matched = backfillRule(store, rule);
    notify(matched);
    res.status(201).json({ ...rule, matched: matched.length });
  });

  app.put('/api/rules/:id', (req, res) => {
    const cur = store.getRule(req.params.id);
    if (!cur) return res.status(404).json({ error: 'rule not found' });
    const merged = { ...cur, ...req.body, kind: cur.kind, conditions: req.body?.conditions ?? cur.conditions };
    const v = validateRule(merged, { sourceIds });
    if (!v.ok) return res.status(400).json({ error: v.errors.join('; ') });
    const rule = store.updateRule(cur.id, v.value);
    const matched = backfillRule(store, rule);
    notify(matched);
    res.json({ ...rule, matched: matched.length });
  });

  app.delete('/api/rules/:id', (req, res) => res.status(store.deleteRule(req.params.id) ? 204 : 404).end());

  // ---- Export ----
  app.get('/api/export/:file', (req, res) => {
    const m = /^(promos|prices|alerts|watchlist)\.(csv|json)$/.exec(req.params.file);
    if (!m) return res.status(404).json({ error: 'use promos|prices|alerts|watchlist with .csv or .json' });
    const [, name, format] = m;
    const rows = dataset(store, name);
    const stamp = new Date().toISOString().slice(0, 10);
    res.set('Content-Disposition', `attachment; filename="promo-radar-${name}-${stamp}.${format}"`);
    if (format === 'json') return res.type('application/json').send(JSON.stringify(rows, null, 2));
    res.type('text/csv; charset=utf-8').send(toCsv(rows, COLUMNS[name]));
  });

  app.post('/api/notify/flush', async (req, res) => {
    if (!ctx.dispatcher) return res.status(503).json({ error: 'dispatcher not available' });
    res.json(await ctx.dispatcher.flush({ force: true }));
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

  app.use(
    express.static(path.join(__dirname, '..', 'public'), {
      maxAge: '5m',
      setHeaders(res, file) {
        // The service worker must be revalidated on every load so updates reach installed PWAs.
        if (file.endsWith('sw.js')) res.set('Cache-Control', 'no-cache');
        if (file.endsWith('.webmanifest')) res.type('application/manifest+json');
      },
    }),
  );

  app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    res.status(status).json({ error: status === 500 ? 'internal error' : err.message });
  });
  return app;
}

module.exports = { createApp, alertConfig };
