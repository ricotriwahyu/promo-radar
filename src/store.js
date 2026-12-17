const crypto = require('node:crypto');
const { transaction } = require('./db');
const { median } = require('./alerts');

const nowIso = () => new Date().toISOString();
const DAY = 24 * 60 * 60 * 1000;

function promoHash(p) {
  return crypto
    .createHash('sha1')
    .update(JSON.stringify([p.title, p.description, p.code, p.discountPct, p.discountAmountIdr, p.validUntil, p.terms, p.image]))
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
    firstSeen: r.first_seen,
    lastSeen: r.last_seen,
  };
}

function rowToAlert(r) {
  return { id: r.id, type: r.type, title: r.title, body: r.body, link: r.link, createdAt: r.created_at, read: !!r.read };
}

function createStore(db) {
  const q = {
    getPromo: db.prepare('SELECT * FROM promos WHERE source = ? AND external_id = ?'),
    insertPromo: db.prepare(`INSERT INTO promos
      (source, external_id, title, description, code, discount_pct, discount_amount_idr, discount_text, min_spend_idr,
       valid_from, valid_until, terms, link, image, content_hash, first_seen, last_seen)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`),
    updatePromo: db.prepare(`UPDATE promos SET title=?, description=?, code=?, discount_pct=?, discount_amount_idr=?,
      discount_text=?, min_spend_idr=?, valid_from=?, valid_until=?, terms=?, link=?, image=?, content_hash=?, last_seen=?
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
        p.link || null, p.image || null,
      ];
      if (!existing) {
        const info = q.insertPromo.run(source, p.externalId, ...vals, hash, at, at);
        return { promo: rowToPromo(db.prepare('SELECT * FROM promos WHERE id = ?').get(info.lastInsertRowid)), isNew: true, changed: false };
      }
      if (existing.content_hash !== hash) {
        q.updatePromo.run(...vals, hash, at, existing.id);
        return { promo: rowToPromo(db.prepare('SELECT * FROM promos WHERE id = ?').get(existing.id)), isNew: false, changed: true };
      }
      q.touchPromo.run(at, existing.id);
      return { promo: rowToPromo(existing), isNew: false, changed: false };
    },

    hasPromo(source, externalId) {
      const r = q.getPromo.get(source, externalId);
      return r ? rowToPromo(r) : null;
    },

    listPromos({ source, q: search, minDiscount, activeOnly = true, limit = 200 } = {}) {
      const where = [];
      const params = [];
      if (source) (where.push('source = ?'), params.push(source));
      if (search) {
        where.push('(title LIKE ? OR description LIKE ? OR code LIKE ?)');
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }
      if (minDiscount) (where.push('discount_pct >= ?'), params.push(Number(minDiscount)));
      if (activeOnly) (where.push('(valid_until IS NULL OR valid_until >= ?)'), params.push(nowIso().slice(0, 10)));
      const sql = `SELECT * FROM promos ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY first_seen DESC, id DESC LIMIT ?`;
      return db.prepare(sql).all(...params, Math.min(Number(limit) || 200, 1000)).map(rowToPromo);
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

    listAlerts({ sinceId = 0, limit = 100, unreadOnly = false } = {}) {
      return db
        .prepare(`SELECT * FROM alerts WHERE id > ? ${unreadOnly ? 'AND read = 0' : ''} ORDER BY id DESC LIMIT ?`)
        .all(Number(sinceId) || 0, Math.min(Number(limit) || 100, 500))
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

    watchRoute(origin, destination) {
      db.prepare('INSERT OR IGNORE INTO watched_routes (origin, destination, created_at) VALUES (?,?,?)').run(origin, destination, nowIso());
    },
    unwatchRoute(origin, destination) {
      return db.prepare('DELETE FROM watched_routes WHERE origin=? AND destination=?').run(origin, destination).changes;
    },
    listWatched() {
      return db.prepare('SELECT origin, destination, created_at AS createdAt FROM watched_routes ORDER BY id').all();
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
        routes: one('SELECT COUNT(*) AS n FROM (SELECT DISTINCT origin, destination FROM price_observations)'),
      };
    },
  };
}

module.exports = { createStore, promoHash };
