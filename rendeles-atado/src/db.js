'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS orders (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  day              TEXT    NOT NULL,
  seq              INTEGER NOT NULL,
  phone            TEXT,
  address          TEXT,
  note             TEXT,
  pay_method       TEXT    NOT NULL CHECK (pay_method IN ('cash','card')),
  amount_huf       INTEGER,
  items            TEXT    NOT NULL,
  source           TEXT    NOT NULL CHECK (source IN ('phone','wolt')),
  status           TEXT    NOT NULL DEFAULT 'new'
                   CHECK (status IN ('new','seen','picked_up','delivered','cancelled')),
  created_at       INTEGER NOT NULL,
  seen_at          INTEGER,
  picked_up_at     INTEGER,
  modified_at      INTEGER,
  modified_seen_at INTEGER,
  closed_at        INTEGER,
  scrubbed_at      INTEGER,
  UNIQUE (day, seq)
);
CREATE INDEX IF NOT EXISTS orders_closed_at ON orders (closed_at);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint   TEXT PRIMARY KEY,
  p256dh     TEXT    NOT NULL,
  auth       TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);
`;

// file: fájl útvonala, vagy ':memory:' (tesztekhez)
function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.exec(SCHEMA);
  return db;
}

module.exports = { openDb };
