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
  UNIQUE (origin, destination)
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

CREATE INDEX IF NOT EXISTS idx_prices_route ON price_observations(origin, destination, observed_at);
CREATE INDEX IF NOT EXISTS idx_alerts_created ON alerts(created_at);
CREATE INDEX IF NOT EXISTS idx_runs_source ON source_runs(source, started_at);
`;

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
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

module.exports = { openDb, transaction };
