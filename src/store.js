const crypto = require('node:crypto');
const { transaction } = require('./db');
const { median } = require('./alerts');

const nowIso = () => new Date().toISOString();
const DAY = 24 * 60 * 60 * 1000;

function promoHash(p) {
  return crypto
    .createHash('sha1')
    .update(JSON.stringify([p.title, p.description, p.code, p.discountPct, p.discountAmountIdr, p.validUntil, p.terms, p.image, p.paymentMethods || []]))
    .digest('hex');
}

function rowToPromo(r) {
  return {
    id: r.id,
    source: r.source,
    externalId: r.external_id,
    title: r.title,
    description: r.description,
    code: r.code,
    discountPct: r.discount_pct,
    discountAmountIdr: r.discount_amount_idr,
    discountText: r.discount_text,
    minSpendIdr: r.min_spend_idr,
    validFrom: r.valid_from,
    validUntil: r.valid_until,
    terms: r.terms,
    link: r.link,
    image: r.image,
    kind: r.kind || null,
    bank: r.bank || null,
    paymentMethods: parseList(r.payment_methods),
    saved: !!r.saved,
    firstSeen: r.first_seen,
    lastSeen: r.last_seen,
  };
}

function parseList(json) {
  try {
    const v = JSON.parse(json || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function rowToRule(r) {
  return { id: r.id, name: r.name, kind: r.kind, conditions: JSON.parse(r.conditions), enabled: !!r.enabled, createdAt: r.created_at };
}

function rowToWatched(r) {
  return {
    origin: r.origin, destination: r.destination, createdAt: r.created_at,
    targetPriceIdr: r.target_price_idr ?? null, departFrom: r.depart_from || null, departTo: r.depart_to || null,
  };
}

const PROMO_SELECT = 'SELECT p.*, (s.promo_id IS NOT NULL) AS saved FROM promos p LEFT JOIN saved_promos s ON s.promo_id = p.id';
const today = () => nowIso().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

function rowToAlert(r) {
  return { id: r.id, type: r.type, title: r.title, body: r.body, link: r.link, createdAt: r.created_at, read: !!r.read };
}

function createStore(db) {
  const q = {
    getPromo: db.prepare(`${PROMO_SELECT} WHERE p.source = ? AND p.external_id = ?`),
    promoById: db.prepare(`${PROMO_SELECT} WHERE p.id = ?`),
    insertPromo: db.prepare(`INSERT INTO promos
      (source, external_id, title, description, code, discount_pct, discount_amount_idr, discount_text, min_spend_idr,
       valid_from, valid_until, terms, link, image, kind, bank, payment_methods, content_hash, first_seen, last_seen)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`),
    updatePromo: db.prepare(`UPDATE promos SET title=?, description=?, code=?, discount_pct=?, discount_amount_idr=?,
      discount_text=?, min_spend_idr=?, valid_from=?, valid_until=?, terms=?, link=?, image=?, kind=?, bank=?,
      payment_methods=?, content_hash=?, last_seen=?
      WHERE id=?`),
    touchPromo: db.prepare('UPDATE promos SET last_seen = ? WHERE id = ?'),
    insertAlert: db.prepare(
      'INSERT OR IGNORE INTO alerts (type, title, body, link, ref_key, created_at) VALUES (?,?,?,?,?,?)',
    ),
    insertPrice: db.prepare(`INSERT OR IGNORE INTO price_observations
      (origin, destination, depart_date, return_date, airline, price_idr, site, origin_kind, url, observed_at, dedupe_key)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`),
    routeHistory: db.prepare(`SELECT price_idr FROM price_observations
      WHERE origin = ? AND destination = ? AND observed_at >= ? AND id != ?`),
  };

  return {
    /** Inserts or updates a promo. Returns { promo, isNew, changed }. */
    upsertPromo(source, p, at = nowIso()) {
      const hash = promoHash(p);
      const existing = q.getPromo.get(source, p.externalId);
      const vals = [
        p.title, p.description || null, p.code || null, p.discountPct ?? null, p.discountAmountIdr ?? null,
        p.discountText || null, p.minSpendIdr ?? null, p.validFrom || null, p.validUntil || null, p.terms || null,
        p.link || null, p.image || null, p.kind || null, p.bank || null, JSON.stringify(p.paymentMethods || []),
      ];
      if (!existing) {
        const info = q.insertPromo.run(source, p.externalId, ...vals, hash, at, at);
        return { promo: rowToPromo(q.promoById.get(info.lastInsertRowid)), isNew: true, changed: false };
      }
      if (existing.content_hash !== hash) {
        q.updatePromo.run(...vals, hash, at, existing.id);
        return { promo: rowToPromo(q.promoById.get(existing.id)), isNew: false, changed: true };
      }
      q.touchPromo.run(at, existing.id);
      return { promo: rowToPromo(existing), isNew: false, changed: false };
    },

    hasPromo(source, externalId) {
      const r = q.getPromo.get(source, externalId);
      return r ? rowToPromo(r) : null;
    },

    /** Promos stored before kinds existed: fill kind/bank from the source definition. */
    backfillSourceMeta(sources) {
      let n = 0;
      for (const src of Object.values(sources)) {
        n += db.prepare('UPDATE promos SET kind = ? WHERE source = ? AND kind IS NULL').run(src.kind || null, src.id).changes;
        if (src.bank) n += db.prepare('UPDATE promos SET bank = ? WHERE source = ? AND bank IS NULL').run(src.bank, src.id).changes;
      }
      return n;
    },

    getPromoById(id) {
      const r = q.promoById.get(Number(id));
      return r ? rowToPromo(r) : null;
    },

    /**
     * Filters: source, kind, q (text), minDiscount (%), payment (label), maxMinSpend (rupiah you plan to spend:
     * promos with no minimum or a minimum at or below it), expiringDays, hasCode, savedOnly, activeOnly.
     * sort: new (default) | discount | expiring
     */
    listPromos({ source, kind, q: search, minDiscount, payment, maxMinSpend, expiringDays, hasCode, savedOnly, activeOnly = true, sort = 'new', limit = 200 } = {}) {
      const where = [];
      const params = [];
      if (source) (where.push('p.source = ?'), params.push(source));
      if (kind) (where.push('p.kind = ?'), params.push(kind));
      if (search) {
        where.push('(p.title LIKE ? OR p.description LIKE ? OR p.code LIKE ? OR p.terms LIKE ?)');
        params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
      }
      if (minDiscount) (where.push('p.discount_pct >= ?'), params.push(Number(minDiscount)));
      if (payment) (where.push('p.payment_methods LIKE ?'), params.push(`%${JSON.stringify(String(payment))}%`));
      if (maxMinSpend != null && maxMinSpend !== '') (where.push('(p.min_spend_idr IS NULL OR p.min_spend_idr <= ?)'), params.push(Number(maxMinSpend)));
      if (expiringDays != null && expiringDays !== '') {
        where.push('p.valid_until IS NOT NULL AND p.valid_until <= ?');
        params.push(addDays(today(), Number(expiringDays)));
      }
      if (hasCode) where.push('p.code IS NOT NULL');
      if (savedOnly) where.push('s.promo_id IS NOT NULL');
      if (activeOnly) (where.push('(p.valid_until IS NULL OR p.valid_until >= ?)'), params.push(today()));
      const order = {
        discount: 'COALESCE(p.discount_pct, 0) DESC, COALESCE(p.discount_amount_idr, 0) DESC, p.id DESC',
        expiring: "COALESCE(p.valid_until, '9999-12-31') ASC, p.id DESC",
      }[sort] || 'p.first_seen DESC, p.id DESC';
      const sql = `${PROMO_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order} LIMIT ?`;
      return db.prepare(sql).all(...params, Math.min(Number(limit) || 200, 1000)).map(rowToPromo);
    },

    /** Counts for the filter chips: per source, per kind and per payment method (active promos only). */
    promoFacets() {
      const active = db.prepare(`${PROMO_SELECT} WHERE p.valid_until IS NULL OR p.valid_until >= ?`).all(today()).map(rowToPromo);
      const tally = (pick) => {
        const m = new Map();
        for (const p of active) for (const v of [].concat(pick(p) || [])) m.set(v, (m.get(v) || 0) + 1);
        return [...m].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || String(a.value).localeCompare(String(b.value)));
      };
      return {
        total: active.length,
        sources: tally((p) => p.source),
        kinds: tally((p) => p.kind).filter((k) => k.value),
        paymentMethods: tally((p) => p.paymentMethods),
        withCode: active.filter((p) => p.code).length,
        expiring7: active.filter((p) => p.validUntil && p.validUntil <= addDays(today(), 7)).length,
        saved: active.filter((p) => p.saved).length,
      };
    },

    savePromo(id, at = nowIso()) {
      if (!q.promoById.get(Number(id))) return false;
      db.prepare('INSERT OR IGNORE INTO saved_promos (promo_id, created_at) VALUES (?, ?)').run(Number(id), at);
      return true;
    },
    unsavePromo(id) {
      return db.prepare('DELETE FROM saved_promos WHERE promo_id = ?').run(Number(id)).changes > 0;
    },
    /** Saved promos that are still valid, for expiry reminders. */
    savedActivePromos(on = today()) {
      return db
        .prepare(`${PROMO_SELECT} WHERE s.promo_id IS NOT NULL AND p.valid_until IS NOT NULL AND p.valid_until >= ?`)
        .all(on)
        .map(rowToPromo);
    },

    /** Stores alert drafts; returns only the ones that were new. */
    addAlerts(drafts, at = nowIso()) {
      const added = [];
      for (const d of drafts) {
        const info = q.insertAlert.run(d.type, d.title, d.body || null, d.link || null, d.refKey, at);
        if (info.changes) added.push({ id: Number(info.lastInsertRowid), ...d, createdAt: at });
      }
      return added;
    },

    listAlerts({ sinceId = 0, limit = 100, unreadOnly = false, type } = {}) {
      const types = type ? String(type).split(',').filter(Boolean) : [];
      return db
        .prepare(`SELECT * FROM alerts WHERE id > ? ${unreadOnly ? 'AND read = 0' : ''}
          ${types.length ? `AND type IN (${types.map(() => '?').join(',')})` : ''} ORDER BY id DESC LIMIT ?`)
        .all(Number(sinceId) || 0, ...types, Math.min(Number(limit) || 100, 5000))
        .map(rowToAlert);
    },

    markAlertsRead(ids) {
      if (!ids?.length) return db.prepare('UPDATE alerts SET read = 1 WHERE read = 0').run().changes;
      const stmt = db.prepare('UPDATE alerts SET read = 1 WHERE id = ?');
      return transaction(db, () => ids.reduce((n, id) => n + stmt.run(Number(id)).changes, 0));
    },

    /** Stores a price observation. Returns { id, inserted, history } (history = earlier prices, last 30 days). */
    addPrice(o, at = nowIso()) {
      // One row per site/route/date/airline/price per hour: reloading a page does not count twice.
      const dedupeKey = [o.site, o.origin, o.destination, o.departDate, o.returnDate, o.airline, o.priceIdr, at.slice(0, 13)].join('|');
      const info = q.insertPrice.run(
        o.origin, o.destination, o.departDate || null, o.returnDate || null, o.airline || null, o.priceIdr,
        o.site, o.originKind || 'extension', o.url || null, at, dedupeKey,
      );
      if (!info.changes) return { inserted: false };
      const id = Number(info.lastInsertRowid);
      const since = new Date(Date.parse(at) - 30 * DAY).toISOString();
      const history = q.routeHistory.all(o.origin, o.destination, since, id).map((r) => r.price_idr);
      return { id, inserted: true, history };
    },

    listRoutes() {
      const since = new Date(Date.now() - 30 * DAY).toISOString();
      const rows = db
        .prepare(`SELECT origin, destination, COUNT(*) AS n, MIN(price_idr) AS low, MAX(observed_at) AS last_seen,
            GROUP_CONCAT(DISTINCT origin_kind) AS kinds
          FROM price_observations GROUP BY origin, destination ORDER BY last_seen DESC`)
        .all();
      return rows.map((r) => {
        const recent = db
          .prepare('SELECT price_idr FROM price_observations WHERE origin=? AND destination=? AND observed_at >= ?')
          .all(r.origin, r.destination, since)
          .map((x) => x.price_idr);
        const latest = db
          .prepare('SELECT price_idr FROM price_observations WHERE origin=? AND destination=? ORDER BY observed_at DESC, id DESC LIMIT 1')
          .get(r.origin, r.destination);
        return {
          origin: r.origin,
          destination: r.destination,
          observations: r.n,
          low: r.low,
          latest: latest?.price_idr ?? null,
          median30: median(recent),
          lastSeen: r.last_seen,
          kinds: String(r.kinds || '').split(','),
        };
      });
    },

    /**
     * Price calendar: the lowest price seen per departure date (observations from the last `days` days,
     * departures from `from` onwards). One cell per date for the heatmap.
     */
    calendar(origin, destination, { days = 30, from = today() } = {}) {
      const since = new Date(Date.now() - days * DAY).toISOString();
      return db
        .prepare(`SELECT depart_date, MIN(price_idr) AS low, COUNT(*) AS n, GROUP_CONCAT(DISTINCT site) AS sites
          FROM price_observations
          WHERE origin=? AND destination=? AND observed_at >= ? AND depart_date IS NOT NULL AND depart_date >= ?
          GROUP BY depart_date ORDER BY depart_date`)
        .all(origin, destination, since, from)
        .map((r) => ({ date: r.depart_date, low: r.low, observations: r.n, sites: String(r.sites || '').split(',') }));
    },

    /**
     * Fare comparison: per site, the latest and lowest price seen in the last `days` days
     * (optionally for one departure date), cheapest first.
     */
    compare(origin, destination, { days = 30, departDate } = {}) {
      const since = new Date(Date.now() - days * DAY).toISOString();
      const params = [origin, destination, since];
      let extra = '';
      if (departDate) (extra = 'AND depart_date = ?'), params.push(departDate);
      const rows = db
        .prepare(`SELECT site, origin_kind, price_idr, airline, depart_date, url, observed_at FROM price_observations
          WHERE origin=? AND destination=? AND observed_at >= ? ${extra} ORDER BY observed_at DESC, id DESC`)
        .all(...params);
      const bySite = new Map();
      for (const r of rows) {
        const s = bySite.get(r.site) || { site: r.site, kind: r.origin_kind, observations: 0, low: null, lowAirline: null, lowDepart: null, latest: r.price_idr, latestAt: r.observed_at, url: r.url };
        s.observations++;
        if (s.low == null || r.price_idr < s.low) Object.assign(s, { low: r.price_idr, lowAirline: r.airline, lowDepart: r.depart_date, url: r.url || s.url });
        bySite.set(r.site, s);
      }
      return [...bySite.values()].sort((a, b) => a.low - b.low);
    },

    /** Every price observation (newest first), for export. */
    allPrices({ limit = 50000 } = {}) {
      return db
        .prepare('SELECT * FROM price_observations ORDER BY observed_at DESC, id DESC LIMIT ?')
        .all(limit)
        .map((r) => ({
          origin: r.origin, destination: r.destination, departDate: r.depart_date, returnDate: r.return_date, airline: r.airline,
          priceIdr: r.price_idr, site: r.site, kind: r.origin_kind, url: r.url, observedAt: r.observed_at,
        }));
    },

    routeHistory(origin, destination, days = 60) {
      const since = new Date(Date.now() - days * DAY).toISOString();
      return db
        .prepare(`SELECT id, depart_date, return_date, airline, price_idr, site, origin_kind, url, observed_at
          FROM price_observations WHERE origin=? AND destination=? AND observed_at >= ? ORDER BY observed_at ASC, id ASC`)
        .all(origin, destination, since)
        .map((r) => ({
          id: r.id, departDate: r.depart_date, returnDate: r.return_date, airline: r.airline, priceIdr: r.price_idr,
          site: r.site, kind: r.origin_kind, url: r.url, observedAt: r.observed_at,
        }));
    },

    /** Adds a route to the watchlist, or updates its target price / travel window. */
    watchRoute(origin, destination, { targetPriceIdr = null, departFrom = null, departTo = null } = {}) {
      db.prepare(`INSERT INTO watched_routes (origin, destination, created_at, target_price_idr, depart_from, depart_to)
        VALUES (?,?,?,?,?,?)
        ON CONFLICT(origin, destination) DO UPDATE SET target_price_idr = excluded.target_price_idr,
          depart_from = excluded.depart_from, depart_to = excluded.depart_to`)
        .run(origin, destination, nowIso(), targetPriceIdr, departFrom, departTo);
    },
    unwatchRoute(origin, destination) {
      return db.prepare('DELETE FROM watched_routes WHERE origin=? AND destination=?').run(origin, destination).changes;
    },
    listWatched() {
      return db.prepare('SELECT * FROM watched_routes ORDER BY id').all().map(rowToWatched);
    },
    getWatched(origin, destination) {
      const r = db.prepare('SELECT * FROM watched_routes WHERE origin=? AND destination=?').get(origin, destination);
      return r ? rowToWatched(r) : null;
    },

    listRules({ enabledOnly = false } = {}) {
      return db.prepare(`SELECT * FROM alert_rules ${enabledOnly ? 'WHERE enabled = 1' : ''} ORDER BY id`).all().map(rowToRule);
    },
    getRule(id) {
      const r = db.prepare('SELECT * FROM alert_rules WHERE id = ?').get(Number(id));
      return r ? rowToRule(r) : null;
    },
    addRule({ name, kind, conditions, enabled = true }, at = nowIso()) {
      const info = db.prepare('INSERT INTO alert_rules (name, kind, conditions, enabled, created_at) VALUES (?,?,?,?,?)')
        .run(name, kind, JSON.stringify(conditions), enabled ? 1 : 0, at);
      return this.getRule(info.lastInsertRowid);
    },
    updateRule(id, { name, conditions, enabled }) {
      const cur = this.getRule(id);
      if (!cur) return null;
      db.prepare('UPDATE alert_rules SET name=?, conditions=?, enabled=? WHERE id=?').run(
        name ?? cur.name, JSON.stringify(conditions ?? cur.conditions), (enabled ?? cur.enabled) ? 1 : 0, Number(id),
      );
      return this.getRule(id);
    },
    deleteRule(id) {
      return db.prepare('DELETE FROM alert_rules WHERE id = ?').run(Number(id)).changes > 0;
    },

    enqueueNotifications(alerts, at = nowIso()) {
      const stmt = db.prepare('INSERT INTO notify_queue (alert, queued_at) VALUES (?, ?)');
      transaction(db, () => alerts.forEach((a) => stmt.run(JSON.stringify(a), at)));
    },
    queuedNotifications() {
      return db.prepare('SELECT * FROM notify_queue ORDER BY id').all().map((r) => ({ id: r.id, queuedAt: r.queued_at, ...JSON.parse(r.alert) }));
    },
    clearNotifications(maxId) {
      return db.prepare('DELETE FROM notify_queue WHERE id <= ?').run(Number(maxId)).changes;
    },

    startRun(source, at = nowIso()) {
      const info = db.prepare("INSERT INTO source_runs (source, started_at, status) VALUES (?, ?, 'running')").run(source, at);
      return Number(info.lastInsertRowid);
    },
    finishRun(id, { status, found = 0, newCount = 0, message = null }) {
      db.prepare('UPDATE source_runs SET status=?, found=?, new_count=?, message=? WHERE id=?').run(status, found, newCount, message, id);
    },
    lastRun(source, { okOnly = false } = {}) {
      return db
        .prepare(`SELECT * FROM source_runs WHERE source = ? ${okOnly ? "AND status = 'ok'" : "AND status != 'skipped'"} ORDER BY id DESC LIMIT 1`)
        .get(source);
    },
    countOkRuns(source) {
      return db.prepare("SELECT COUNT(*) AS n FROM source_runs WHERE source = ? AND status = 'ok'").get(source).n;
    },
    recentRuns(limit = 20) {
      return db.prepare('SELECT * FROM source_runs ORDER BY id DESC LIMIT ?').all(limit);
    },

    getSetting(key, fallback = null) {
      const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
      return r ? JSON.parse(r.value) : fallback;
    },
    setSetting(key, value) {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
    },

    counts() {
      const one = (sql, ...p) => db.prepare(sql).get(...p).n;
      const today = nowIso().slice(0, 10);
      return {
        promos: one('SELECT COUNT(*) AS n FROM promos WHERE valid_until IS NULL OR valid_until >= ?', today),
        withCode: one("SELECT COUNT(*) AS n FROM promos WHERE code IS NOT NULL AND (valid_until IS NULL OR valid_until >= ?)", today),
        unreadAlerts: one('SELECT COUNT(*) AS n FROM alerts WHERE read = 0'),
        prices: one('SELECT COUNT(*) AS n FROM price_observations'),
        saved: one('SELECT COUNT(*) AS n FROM saved_promos'),
        rules: one('SELECT COUNT(*) AS n FROM alert_rules WHERE enabled = 1'),
        expiring7: one('SELECT COUNT(*) AS n FROM promos WHERE valid_until >= ? AND valid_until <= ?', today, addDays(today, 7)),
        routes: one('SELECT COUNT(*) AS n FROM (SELECT DISTINCT origin, destination FROM price_observations)'),
      };
    },
  };
}

module.exports = { createStore, promoHash };
