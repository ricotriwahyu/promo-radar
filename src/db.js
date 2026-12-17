const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS promos (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  source              TEXT NOT NULL,
  external_id         TEXT NOT NULL,
  title               TEXT NOT NULL,
  description         TEXT,
  code                TEXT,
  discount_pct        REAL,
  discount_amount_idr INTEGER,
  discount_text       TEXT,
  min_spend_idr       INTEGER,
  valid_from          TEXT,
  valid_until         TEXT,
  terms               TEXT,
  link                TEXT,
  image               TEXT,
  kind                TEXT,           -- train | airline | bank | hotel
  bank                TEXT,           -- issuing bank for bank sources
  payment_methods     TEXT,           -- JSON array of labels ("BCA", "QRIS", "Kartu Kredit", ...)
  content_hash        TEXT NOT NULL,
  first_seen          TEXT NOT NULL,
  last_seen           TEXT NOT NULL,
  UNIQUE (source, external_id)
);

CREATE TABLE IF NOT EXISTS price_observations (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  origin       TEXT NOT NULL,
  destination  TEXT NOT NULL,
  depart_date  TEXT,
  return_date  TEXT,
  airline      TEXT,
  price_idr    INTEGER NOT NULL,
  site         TEXT NOT NULL,
  origin_kind  TEXT NOT NULL DEFAULT 'extension', -- extension | provider | demo
  url          TEXT,
  observed_at  TEXT NOT NULL,
  dedupe_key   TEXT UNIQUE
);

CREATE TABLE IF NOT EXISTS watched_routes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  origin       TEXT NOT NULL,
  destination  TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  target_price_idr INTEGER,     -- alert when a price is at or below this
  depart_from  TEXT,            -- optional travel window (YYYY-MM-DD)
  depart_to    TEXT,
  UNIQUE (origin, destination)
);

CREATE TABLE IF NOT EXISTS saved_promos (
  promo_id    INTEGER PRIMARY KEY REFERENCES promos(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_rules (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL,   -- promo | price
  conditions  TEXT NOT NULL,   -- JSON
  enabled     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL
);

-- Alerts held back from Telegram/email during quiet hours or for the next digest.
CREATE TABLE IF NOT EXISTS notify_queue (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  alert       TEXT NOT NULL,   -- JSON
  queued_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alerts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  type        TEXT NOT NULL,  -- new_promo | big_discount | source_summary | price_drop | new_low
  title       TEXT NOT NULL,
  body        TEXT,
  link        TEXT,
  ref_key     TEXT NOT NULL UNIQUE,
  created_at  TEXT NOT NULL,
  read        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS source_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  source      TEXT NOT NULL,
  started_at  TEXT NOT NULL,
  status      TEXT NOT NULL,  -- ok | skipped | blocked | error
  found       INTEGER NOT NULL DEFAULT 0,
  new_count   INTEGER NOT NULL DEFAULT 0,
  message     TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE INDEX IF NOT EXISTS idx_prices_depart ON price_observations(origin, destination, depart_date);
CREATE INDEX IF NOT EXISTS idx_prices_route ON price_observations(origin, destination, observed_at);
CREATE INDEX IF NOT EXISTS idx_alerts_created ON alerts(created_at);
CREATE INDEX IF NOT EXISTS idx_runs_source ON source_runs(source, started_at);
`;

// Columns added after the first release. CREATE TABLE IF NOT EXISTS does not touch an existing
// table, so older databases get them here.
const MIGRATIONS = [
  ['promos', 'kind', 'TEXT'],
  ['promos', 'bank', 'TEXT'],
  ['promos', 'payment_methods', 'TEXT'],
  ['watched_routes', 'target_price_idr', 'INTEGER'],
  ['watched_routes', 'depart_from', 'TEXT'],
  ['watched_routes', 'depart_to', 'TEXT'],
];

function migrate(db) {
  for (const [table, column, type] of MIGRATIONS) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

module.exports = { openDb, transaction, migrate };
