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

// Import Ahmed's real product catalog (data/catalog/pharmacy-catalog.json,
// copied into the repo) into the products table. Runs on every startup and
// only inserts products that are not already present (matched by trade
// name), so it also upgrades databases that were seeded earlier with just
// the demo items. Catalog products start with a TRIAL stock of 2 so Ahmed
// can test the full order flow; he sets the real stock himself in the
// admin page (stock 0 shows غير متوفر and cannot be added to the cart).
// Ids are assigned from 1000 upward in slug order — the same scheme
// scripts/build-catalog.js uses for items_home.json / js/products-data.js,
// so the API and the static fallbacks agree on product ids.
const FIRST_CATALOG_ID = 1000;

function importCatalogProducts() {
  const catalogFile = path.join(__dirname, '..', '..', 'data', 'catalog', 'pharmacy-catalog.json');
  if (!fs.existsSync(catalogFile)) return;
  let catalog;
  try {
    catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
  } catch (err) {
    console.warn(`[db] Could not parse ${catalogFile}: ${err.message}`);
    return;
  }
  if (!Array.isArray(catalog) || catalog.length === 0) return;

  const existing = new Set(
    db.prepare('SELECT trade_name FROM products').all()
      .map(r => String(r.trade_name || '').trim().toLowerCase())
  );
  const usedIds = new Set(db.prepare('SELECT id FROM products').all().map(r => r.id));
  const insert = db.prepare(`
    INSERT INTO products (id, trade_name, trade_name_ar, company, price_egp, dosage_form, category, image, stock)
    VALUES (?, ?, ?, ?, ?, ?, 'drugs', ?, 2)
  `);

  const sorted = [...catalog].sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
  let nextFree = Math.max(FIRST_CATALOG_ID, ...[...usedIds], 0) + 1;
  let added = 0;
  sorted.forEach((entry, i) => {
    const name = String(entry.name_en || '').trim();
    if (!name || existing.has(name.toLowerCase())) return;
    let id = FIRST_CATALOG_ID + i;
    if (usedIds.has(id)) id = nextFree++;
    const imageFile = path.basename(entry.website_image || `${entry.slug}.jpg`);
    insert.run(
      id,
      name,
      entry.name_ar || '',
      entry.company || '',
      Number(entry.price_egp) || 0,
      entry.dosage_form || '',
      `images/drugs/${imageFile}`
    );
    usedIds.add(id);
    existing.add(name.toLowerCase());
    added++;
  });
  if (added) console.log(`[db] Imported ${added} products from data/catalog/pharmacy-catalog.json`);
}

seedProducts();
backfillTradeNameAr();
importCatalogProducts();

module.exports = db;
