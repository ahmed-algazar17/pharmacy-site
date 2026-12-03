'use strict';

// Database layer: SQLite via Node's built-in `node:sqlite` (Node >= 22.5).
// No native npm dependencies are required.

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DATABASE_PATH
  ? path.resolve(process.env.DATABASE_PATH)
  : path.join(DATA_DIR, 'pharmacy.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS products (
  id          INTEGER PRIMARY KEY,
  trade_name  TEXT NOT NULL,
  trade_name_ar TEXT DEFAULT '',
  company     TEXT DEFAULT '',
  price_egp   REAL NOT NULL DEFAULT 0,
  dosage_form TEXT DEFAULT '',
  category    TEXT DEFAULT '',
  image       TEXT DEFAULT '',
  stock       INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  phone         TEXT DEFAULT '',
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'customer',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS orders (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  customer_name  TEXT NOT NULL,
  email          TEXT DEFAULT '',
  phone          TEXT NOT NULL,
  address        TEXT NOT NULL,
  items          TEXT NOT NULL,           -- JSON array snapshot
  subtotal       REAL NOT NULL DEFAULT 0,
  shipping       REAL NOT NULL DEFAULT 0,
  total          REAL NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  status         TEXT NOT NULL DEFAULT 'pending',
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  type       TEXT NOT NULL DEFAULT 'contact',   -- 'contact' | 'newsletter'
  name       TEXT DEFAULT '',
  email      TEXT NOT NULL,
  message    TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// Migrations: databases created before trade_name_ar / stock existed
// need those columns added.
(function migrateProducts() {
  const columns = db.prepare('PRAGMA table_info(products)').all();
  if (!columns.some(c => c.name === 'trade_name_ar')) {
    db.exec("ALTER TABLE products ADD COLUMN trade_name_ar TEXT DEFAULT ''");
    console.log('[db] Added products.trade_name_ar column');
  }
  if (!columns.some(c => c.name === 'stock')) {
    db.exec('ALTER TABLE products ADD COLUMN stock INTEGER NOT NULL DEFAULT 0');
    console.log('[db] Added products.stock column');
  }
})();

function readSeedItems() {
  const seedFile = path.join(__dirname, '..', '..', 'items_home.json');
  if (!fs.existsSync(seedFile)) return null;
  return JSON.parse(fs.readFileSync(seedFile, 'utf8'));
}

// Seed products from the site's items_home.json on first run.
function seedProducts() {
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM products').get();
  if (count > 0) return;
  const items = readSeedItems();
  if (!items) {
    console.warn('[db] items_home.json not found, skipping product seed');
    return;
  }
  const insert = db.prepare(`
    INSERT INTO products (id, trade_name, trade_name_ar, company, price_egp, dosage_form, category, image, stock)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const p of items) {
    insert.run(
      p.id,
      p.trade_name || '',
      p.trade_name_ar || '',
      p.company || '',
      Number(p.price_egp) || 0,
      p.dosage_form || '',
      p.category || '',
      p.image || '',
      Math.max(0, parseInt(p.stock, 10) || 0)
    );
  }
  console.log(`[db] Seeded ${items.length} products from items_home.json`);
}

// Backfill Arabic names on rows seeded before trade_name_ar existed.
function backfillTradeNameAr() {
  const { missing } = db.prepare(
    "SELECT COUNT(*) AS missing FROM products WHERE trade_name_ar IS NULL OR trade_name_ar = ''"
  ).get();
  if (!missing) return;
  const items = readSeedItems();
  if (!items) return;
  const update = db.prepare('UPDATE products SET trade_name_ar = ? WHERE id = ?');
  let filled = 0;
  for (const p of items) {
    if (p.trade_name_ar) filled += update.run(p.trade_name_ar, p.id).changes;
  }
  if (filled) console.log(`[db] Backfilled trade_name_ar for ${filled} products`);
}

seedProducts();
backfillTradeNameAr();

module.exports = db;
