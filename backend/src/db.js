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
  stock       REAL NOT NULL DEFAULT 0,
  strips_per_box INTEGER,
  discount_percent INTEGER NOT NULL DEFAULT 0,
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
  payment_method TEXT NOT NULL DEFAULT 'cod',
  payer_number   TEXT DEFAULT '',          -- Vodafone Cash: the wallet the customer sent from
  proof_image    TEXT DEFAULT '',          -- Vodafone Cash: stored transfer-screenshot filename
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

CREATE TABLE IF NOT EXISTS reviews (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL DEFAULT '',
  rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment     TEXT DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (product_id, user_id)   -- one review per customer per product
);

CREATE TABLE IF NOT EXISTS prescription_requests (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,  -- set when a logged-in customer submits
  customer_name TEXT NOT NULL,
  phone         TEXT NOT NULL,
  notes         TEXT DEFAULT '',
  images        TEXT NOT NULL DEFAULT '[]',   -- JSON array of stored filenames (backend/uploads/prescriptions/)
  status        TEXT NOT NULL DEFAULT 'new',  -- 'new' | 'handled'
  ai_status     TEXT NOT NULL DEFAULT 'pending', -- AI reading: 'pending' | 'done' | 'failed'
  ai_reading    TEXT,                            -- JSON reading posted by the external AI reader (see server.js)
  ai_read_at    TEXT,                            -- when the reading was posted
  order_id      INTEGER REFERENCES orders(id) ON DELETE SET NULL, -- order created from this request (admin create-order)
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// Migrations: databases created before trade_name_ar / stock existed
// need those columns added. strips_per_box (عدد الشرايط في العلبة) is
// added the same way. All migrations are idempotent — they run on every
// startup and only touch columns that are actually missing, so an
// existing install picks the new columns up with NO data reset.
// Note on stock: older databases declare it INTEGER, but SQLite stores
// values dynamically — a fractional stock such as 0.67 (boxes left after
// strip sales) is kept as a REAL in an INTEGER column without loss, so
// no table rebuild is needed for fractional stock either.
(function migrateProducts() {
  const columns = db.prepare('PRAGMA table_info(products)').all();
  if (!columns.some(c => c.name === 'trade_name_ar')) {
    db.exec("ALTER TABLE products ADD COLUMN trade_name_ar TEXT DEFAULT ''");
    console.log('[db] Added products.trade_name_ar column');
  }
  if (!columns.some(c => c.name === 'stock')) {
    db.exec('ALTER TABLE products ADD COLUMN stock REAL NOT NULL DEFAULT 0');
    console.log('[db] Added products.stock column');
  }
  if (!columns.some(c => c.name === 'strips_per_box')) {
    db.exec('ALTER TABLE products ADD COLUMN strips_per_box INTEGER');
    console.log('[db] Added products.strips_per_box column');
  }
  if (!columns.some(c => c.name === 'discount_percent')) {
    db.exec('ALTER TABLE products ADD COLUMN discount_percent INTEGER NOT NULL DEFAULT 0');
    console.log('[db] Added products.discount_percent column');
  }
})();

// Orders: Vodafone Cash orders carry the payer's wallet number and an
// optional transfer-screenshot filename. Added idempotently, like the
// product columns above — existing installs keep their orders.
(function migrateOrders() {
  const columns = db.prepare('PRAGMA table_info(orders)').all();
  if (!columns.some(c => c.name === 'payer_number')) {
    db.exec("ALTER TABLE orders ADD COLUMN payer_number TEXT DEFAULT ''");
    console.log('[db] Added orders.payer_number column');
  }
  if (!columns.some(c => c.name === 'proof_image')) {
    db.exec("ALTER TABLE orders ADD COLUMN proof_image TEXT DEFAULT ''");
    console.log('[db] Added orders.proof_image column');
  }
})();

// Prescriptions: the external AI reader's result lives on the request
// itself — ai_status ('pending' | 'done' | 'failed'), the reading JSON
// in ai_reading, and ai_read_at. Added idempotently, like the columns
// above, so databases created before AI reading existed pick the new
// columns up on startup with NO data reset; existing requests simply
// start out as 'pending'.
(function migratePrescriptions() {
  const columns = db.prepare('PRAGMA table_info(prescription_requests)').all();
  if (!columns.some(c => c.name === 'ai_status')) {
    db.exec("ALTER TABLE prescription_requests ADD COLUMN ai_status TEXT NOT NULL DEFAULT 'pending'");
    console.log('[db] Added prescription_requests.ai_status column');
  }
  if (!columns.some(c => c.name === 'ai_reading')) {
    db.exec('ALTER TABLE prescription_requests ADD COLUMN ai_reading TEXT');
    console.log('[db] Added prescription_requests.ai_reading column');
  }
  if (!columns.some(c => c.name === 'ai_read_at')) {
    db.exec('ALTER TABLE prescription_requests ADD COLUMN ai_read_at TEXT');
    console.log('[db] Added prescription_requests.ai_read_at column');
  }
  // Account linking: user_id records the logged-in customer who sent
  // the request (null for guests), and order_id records the order the
  // admin created from it — so the request and its order show up in
  // the customer's account exactly like a storefront order.
  if (!columns.some(c => c.name === 'user_id')) {
    db.exec('ALTER TABLE prescription_requests ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
    console.log('[db] Added prescription_requests.user_id column');
  }
  if (!columns.some(c => c.name === 'order_id')) {
    db.exec('ALTER TABLE prescription_requests ADD COLUMN order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL');
    console.log('[db] Added prescription_requests.order_id column');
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
    INSERT INTO products (id, trade_name, trade_name_ar, company, price_egp, dosage_form, category, image, stock, strips_per_box, discount_percent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  // One transaction for the whole seed: thousands of individual
  // auto-committed inserts make first startup take minutes on slow disks.
  db.exec('BEGIN IMMEDIATE');
  try {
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
        Math.max(0, Math.round((Number(p.stock) || 0) * 100) / 100),
        Number.isInteger(p.strips_per_box) && p.strips_per_box > 0 ? p.strips_per_box : null,
        Number.isInteger(p.discount_percent) && p.discount_percent >= 0 && p.discount_percent <= 90 ? p.discount_percent : 0
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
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
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const p of items) {
      if (p.trade_name_ar) filled += update.run(p.trade_name_ar, p.id).changes;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  if (filled) console.log(`[db] Backfilled trade_name_ar for ${filled} products`);
}

// Import Ahmed's real product catalog (data/catalog/pharmacy-catalog.json,
// copied into the repo) into the products table. Runs on every startup and
// only inserts products that are not already present (matched by trade
// name), so it also upgrades databases that were seeded earlier with just
// the demo items. Stock is the real level from the catalog (Titan export);
// stock 0 shows غير متوفر and cannot be added to the cart. Every product's
// image is images/drugs/<slug>.jpg (watermarked photo, or the branded
// placeholder for products without a photo — replacing that one file with
// a real photo updates the site with no data changes). Ids are assigned
// from 1000 upward in slug order — the same scheme
// scripts/build-catalog.js uses for items_home.json / js/products-data.js,
// so the API and the static fallbacks agree on product ids.
const FIRST_CATALOG_ID = 1000;

function catalogCategory(entry) {
  const form = String(entry.dosage_form || '').trim().toLowerCase();
  const name = (String(entry.name_en || '') + ' ' + String(entry.name_ar || '')).toUpperCase();
  const sci = String(entry.scientific_name || '').toUpperCase();
  const hasSci = sci.trim().length > 0;
  const hasDb = String(entry.db_match || '').trim().length > 0;

  // Ahmed's classification principle (2026-12-04): THERAPEUTIC NATURE
  // decides, not the shelf the item sits on. Anything that treats a
  // condition — a drug active, an antiseptic/antifungal preparation,
  // wound/burn care, a lice treatment — is DRUGS in every form:
  // shampoo, soap, powder, spray, cream. Pure care / beauty / hygiene /
  // supplies are COSMETICS even when sold in a pharmacy.

  // Strong drug actives (steroids, antibiotics, antifungals, retinoids,
  // local anesthetics, antiparasitics, burn/wound actives...).
  const STRONG_ACTIVE = /(BETAMETHASONE|HYDROCORTISONE|CLOBETASOL|MOMETASONE|TRIAMCINOLONE|FLUOCINOLONE|BECLOMETHASONE|DEXAMETHASONE|DIFLUCORTOLONE|CLOTRIMAZOLE|MICONAZOLE|KETOCONAZOLE|TERBINAFINE|ISOCONAZOLE|SERTACONAZOLE|TERCONAZOLE|NYSTATIN|FUSIDIC|FUCIDIC|MUPIROCIN|GENTAMICIN|NEOMYCIN|GRAMICIDIN|DICLOFENAC|KETOPROFEN|TRETINOIN|ADAPALENE|BENZOYL PEROXIDE|CALCIPOTRIOL|HYDROQUINONE|LIDOCAINE|LIGNOCAINE|PRILOCAINE|CINCHOCAINE|DIBUCAINE|IVERMECTIN|PERMETHRIN|TETRAMETHRIN|SILVER SULFADIAZINE|ACYCLOVIR|PENTOSAN|AESCIN|CARBAMIDE|BETA-SITOSTEROL)/;

  // --- Ahmed's ruling (2026-12-05, supersedes 2026-12-04): Dettol
  // products (soap, antiseptic liquid, wipes, sprays) and medical
  // alcohol (كحول طبي / سبيرتو) are COSMETICS, not drugs.
  if (/DETTOL/.test(name) || name.includes('ديتول')) return 'cosmetics';
  if (name.includes('كحول') || name.includes('سبيرتو')) return 'cosmetics';

  // --- Name-driven therapeutic overrides (any form): antiseptic brands
  // and Arabic-named Titan rows whose form is just "Miscellaneous Item"
  // (مطهر antiseptic, مرهم ointment, قطرة drops,
  // لبوس/تحاميل suppositories, استنشاق inhalation sticks).
  if (/BETADIN/.test(name)) return 'drugs';
  if (/بيتادين|مطهر|مرهم|قطرة|قطره|لبوس|تحاميل/.test(name)) return 'drugs';
  if (name.includes('استنشاق') && form.includes('miscellaneous')) return 'drugs'; // Luna inhaler sticks (not spacer devices)
  if (name.includes('نقط')) return 'drugs';

  // --- Shampoos: medicated (a real drug active — ketoconazole,
  // povidone-iodine, selenium sulphide, ciclopirox, salicylic acid,
  // coal tar, zinc pyrithione, piroctone olamine) → drugs, per Ahmed's
  // explicit ruling. Regular shampoos stay cosmetics.
  const MEDICATED_SHAMPOO = /(KETOCONAZOLE|POVIDONE|SELENIUM SULPHIDE|SELENIUM SULFIDE|CICLOPIROX|SALICYLIC|COAL TAR|ZINC PYRITHIONE|ZINC PYRITHRON|PIROCTONE|NIZORAL|NIZAPEX|POLY TAR)/;
  if (form.includes('shampoo') || name.includes('SHAMPOO') || name.includes('شامبو')) {
    return MEDICATED_SHAMPOO.test(sci + ' ' + name) ? 'drugs' : 'cosmetics';
  }

  // --- Soaps: antiseptic / antifungal / acne-medicated → drugs;
  // regular soap → cosmetics.
  const MEDICATED_SOAP = /(SALICYLIC|BENZOIC|RESORCINOL|SULFUR|SULPHUR|CETRIMIDE|CHLORHEXIDINE|TRICLOSAN|IRGASAN|IRGAZAN|KETOCONAZOLE|CLOTRIMAZOLE|POVIDONE|THYMOL)/;
  if (form.includes('soap')) {
    return (MEDICATED_SOAP.test(sci) || /MEDICATED|ANTIFUNGAL|ACNE|ANTISEPTIC/.test(name)) ? 'drugs' : 'cosmetics';
  }
  if (name.includes(' SOAP') && (MEDICATED_SOAP.test(sci) || name.includes('ACNE'))) return 'drugs';

  // --- Wash-off care (facial washes, skin cleansers, shower/body gels)
  // is cosmetics unless it carries a strong drug active.
  if (/FACIAL WASH|FACE WASH|SKIN CLEANSER|CLEANSING GEL|SHOWER GEL|BODY WASH/.test(name) && !STRONG_ACTIVE.test(sci)) return 'cosmetics';

  // --- Beauty-positioned products (whitening, sunscreen) are cosmetics
  // unless they carry a strong drug active (e.g. hydroquinone creams
  // stay drugs).
  if (/WHITENING|SUNSCREEN|SUN BLOCK|\bSPF\b/.test(name) && !STRONG_ACTIVE.test(sci)) return 'cosmetics';

  // --- Massage gels/creams/roll-ons are pain-relief THERAPEUTIC
  // topicals → drugs (Ahmed's ruling, 2026-12-04: massage rubs such
  // as Moov, Movelex, Muvista, Sulfax Plus, Trina and Rayen are
  // علاجية — they treat muscle/joint pain). A massage product counts
  // as a topical when its form or its name shows a cream / gel /
  // roll-on / ointment preparation; massage accessories (loofahs,
  // gloves — Miscellaneous Item) and plain massage oils with no
  // pain-relief role stay cosmetics.
  if (name.includes('MASSAGE') || name.includes('مساج')) {
    const isTopical =
      form.includes('cream') || form.includes('gel') || form.includes('roll') ||
      form.includes('ointment') || form.includes('topical') || form.includes('skin preparation') ||
      form.includes('massage') ||
      name.includes('CREAM') || name.includes('GEL') || name.includes('ROLL ON') ||
      name.includes('كريم') || name.includes('جل');
    return isTopical ? 'drugs' : 'cosmetics';
  }

  // --- Cosmetics block: personal care, baby, supplies, household.
  // Ahmed's explicit calls: regular toothpaste, supplies, devices and
  // diapers stay cosmetics.
  if (entry.shelf === 'diapers-expansion') return 'cosmetics';
  if (form.includes('diaper')) return 'cosmetics';
  if (form.includes('toothpaste') || form.includes('toothbrush')) return 'cosmetics';
  if (name.includes('TOOTH PASTE') || name.includes('TOOTHPASTE')) return 'cosmetics';
  if (form === 'medical supply') return 'cosmetics';
  if (form.includes('razor') || form.includes('shaving') || form.includes('after shave')) return 'cosmetics';
  if (
    form.includes('formula') || form.includes('teat') || form.includes('pacifier') ||
    form.includes('feeder') || form.includes('feeding bottle') || form.includes('breast pump') || form.includes('nipple')
  ) return 'cosmetics';
  if (
    form.includes('tissue') || form.includes('toilet paper') ||
    form.includes('kitchen towel') || form.includes('wet wipes')
  ) return 'cosmetics';
  if (form.includes('mosquito') || form.includes('air freshener')) return 'cosmetics';
  if (
    form.includes('antiperspirant') || form.includes('deodorant') ||
    form.includes('body spray') || form.includes('body splash') ||
    form.includes('lip moisturizer') || form.includes('lip therapy') ||
    form.includes('petroleum jelly') || form.includes('hair removal') ||
    form.includes('sweetener')
  ) return 'cosmetics';
  if (name.includes('ANTIPERSPIRANT')) return 'cosmetics';
  if (
    form.includes('stocking') || form.includes('brace') || form.includes('sling') ||
    form.includes('support') || form.includes('cervical collar') ||
    form.includes('adhesive tape') || form.includes('cooling gel patches') ||
    form.includes('spacer chamber')
  ) return 'cosmetics';

  // --- Hair preparations (oils, creams, lotions, dyes): cosmetics
  // unless a strong drug active makes them a treatment.
  if (form.includes('hair') || form.includes('henna')) {
    return STRONG_ACTIVE.test(sci) ? 'drugs' : 'cosmetics';
  }

  // --- Drugs: unambiguous pharmaceutical forms.
  if (form.includes('tablet') || form.includes('caplet') || form.includes('tabs')) return 'drugs';
  if (form.includes('capsul') || /(^|\s)caps(\s|$)/.test(form)) return 'drugs';
  if (/^\d+\s*(fc\s*)?tabs?\b/.test(form)) return 'drugs';
  if (
    form.includes('syrup') || form.includes('suspension') || form.includes('elixir') ||
    form.includes('oral solution') || form.includes('oral emulsion') || form.includes('granules')
  ) return 'drugs';
  if (
    form.includes('ampoule') || /(^|\s)amp(\s|$)/.test(form) || form.includes('vial') ||
    form.includes('injection') || form.includes('infusion') || form.includes('cartridge')
  ) return 'drugs';
  if (form.includes('suppositor') || form.includes('pessar') || form.includes('ovule')) return 'drugs';
  if (
    form.includes('drop') || form.includes('eye/ear') || form.includes('eye emulsion') ||
    form.includes('eye ointment')
  ) return 'drugs';
  if (form.includes('effervescent')) return 'drugs';
  if (form.includes('sachet')) return 'drugs';
  if (form.includes('lozenge')) return 'drugs';
  if (form.includes('inhal') || form.includes('nebul') || form.includes('respirator')) return 'drugs';
  if (form.includes('enema')) return 'drugs';
  if (
    form.includes('orodispers') || form.includes('oro-dispersible') ||
    form.includes('orodissolvable') || form.includes('chewable')
  ) return 'drugs';
  if (form === 'medicine') return 'drugs';

  // --- Hair products named as such in non-hair forms (tonic/lotion
  // sprays): cosmetics unless a strong drug active.
  if (name.includes('HAIR') && !STRONG_ACTIVE.test(sci)) return 'cosmetics';

  // --- Mouthwash / gargle: therapeutic only with a medicinal active
  // (benzydamine, chlorhexidine, povidone-iodine); daily fluoride
  // mouthwash is oral care → cosmetics.
  if (form.includes('mouthwash') || form.includes('mouth wash') || name.includes('MOUTHWASH') || name.includes('MOUTH WASH')) {
    return /BENZYDAMINE|CHLORHEXIDINE|POVIDONE/.test(sci) ? 'drugs' : 'cosmetics';
  }
  if (form.includes('antiseptic')) return hasSci ? 'drugs' : 'cosmetics';

  // --- Sprays: medicinal if matched/with active, or nasal/throat.
  if (form.includes('spray')) {
    if (hasSci || hasDb) return 'drugs';
    if (name.includes('NASAL') || name.includes('THROAT') || name.includes('B.B.C')) return 'drugs';
    return 'cosmetics';
  }

  // --- Topical family (creams/ointments/gels/lotions/skin preparations):
  // drugs with a drug active — a strong active, a therapeutic weak
  // active (zinc oxide, panthenol, calamine...), a strength printed in
  // the name, or a known medicinal product. Beauty/care topicals
  // (collagen, emollient, soothing, moisturizing creams) are cosmetics.
  if (
    form.includes('topical') || form.includes('cream') || form.includes('ointment') ||
    form.includes('gel') || form.includes('lotion') || form.includes('skin preparation') ||
    form.includes('emulgel') || form.includes('massage')
  ) {
    if (form.includes('vaginal') || form.includes('oral gel') || name.includes('ORAL GEL')) return 'drugs';
    if (STRONG_ACTIVE.test(sci)) return 'drugs';
    if (hasSci) {
      if (/COLLAGEN|EMOLLIENT|SOOTHING|MOISTUR|\bVANO\b/.test(name)) return 'cosmetics';
      return 'drugs';
    }
    if (/\d+(\.\d+)?\s*%/.test(name)) return 'drugs';
    if (/\d+\.\d+\s*(CREAM|GEL|OINT)/.test(name)) return 'drugs';
    if (
      name.includes('CALAMYL') || name.includes('CALAMINE') || name.includes('CALADERM') ||
      name.includes('ELICA') || name.includes('RAASIB')
    ) return 'drugs';
    return 'cosmetics';
  }
  if (form.includes('vaginal')) {
    if (name.includes('CLEANSING') || name.includes('INTIMATE WASH')) return 'cosmetics';
    return 'drugs';
  }

  // --- Powders: medicated (antifungal/antiseptic) → drugs; talc and
  // baby powders → cosmetics.
  if (form.includes('powder')) {
    return (STRONG_ACTIVE.test(sci) || /ANTIFUNGAL|MEDICATED|ANTISEPTIC/.test(name)) ? 'drugs' : 'cosmetics';
  }

  // --- Everything else (Titan miscellaneous items, unknown forms): a
  // medicine only if the drug database matched it AND it carries an
  // active ingredient, or the name itself shows a medicinal form +
  // strength.
  if (hasSci && hasDb) {
    if (name.includes('HAIR OIL') || name.includes('FACE WASH') || name.includes('CLEANSING')) return 'cosmetics';
    return 'drugs';
  }
  if (
    /\d+(\.\d+)?\s*(MG|MCG)\b/.test(name) &&
    /(SACHET|SAHCHET|TAB|CAPS|SYRUP|DROPS|AMP|VIAL|SUPP|SPRAY|CREAM|OINT|GEL)/.test(name)
  ) return 'drugs';
  return 'cosmetics';
}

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
    INSERT INTO products (id, trade_name, trade_name_ar, company, price_egp, dosage_form, category, image, stock, strips_per_box, discount_percent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const sorted = [...catalog].sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
  let nextFree = Math.max(FIRST_CATALOG_ID, ...[...usedIds], 0) + 1;
  let added = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    sorted.forEach((entry, i) => {
      const name = String(entry.name_en || '').trim();
      if (!name || existing.has(name.toLowerCase())) return;
      let id = FIRST_CATALOG_ID + i;
      if (usedIds.has(id)) id = nextFree++;
      insert.run(
        id,
        name,
        entry.name_ar || '',
        entry.company || '',
        Number(entry.price_egp) || 0,
        entry.dosage_form || '',
        catalogCategory(entry),
        `images/drugs/${entry.slug}.jpg`,
        Math.max(0, Math.round(Number(entry.stock) || 0)),
        Number.isInteger(entry.strips_per_box) && entry.strips_per_box > 0 ? entry.strips_per_box : null,
        Number.isInteger(entry.discount_percent) && entry.discount_percent >= 0 && entry.discount_percent <= 90 ? entry.discount_percent : 0
      );
      usedIds.add(id);
      existing.add(name.toLowerCase());
      added++;
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  if (added) console.log(`[db] Imported ${added} products from data/catalog/pharmacy-catalog.json`);
}

// v12: keep prices and discounts in step with the catalog file on every
// startup. importCatalogProducts() only INSERTS new products, so without
// this sync a corrected catalog price (or a new discount_percent) would
// never reach a database that already exists — the exact problem the v7
// price audit hit, which forced a full data reset. The catalog file is
// the source of truth for price_egp and discount_percent: on startup,
// every product whose trade name matches a catalog entry gets its price
// refreshed when the catalog carries a numeric price, and its discount
// refreshed when the catalog entry explicitly sets discount_percent.
// Stock, names and everything else are NOT touched, and products the
// admin created by hand (not in the catalog) are never affected.
function syncCatalogPricing() {
  const catalogFile = path.join(__dirname, '..', '..', 'data', 'catalog', 'pharmacy-catalog.json');
  if (!fs.existsSync(catalogFile)) return;
  let catalog;
  try {
    catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
  } catch (err) {
    return;
  }
  if (!Array.isArray(catalog)) return;
  const byName = new Map();
  for (const entry of catalog) {
    const key = String(entry.name_en || '').trim().toLowerCase();
    if (key) byName.set(key, entry);
  }
  const rows = db.prepare('SELECT id, trade_name, price_egp, discount_percent FROM products').all();
  const update = db.prepare('UPDATE products SET price_egp = ?, discount_percent = ? WHERE id = ?');
  let changed = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const row of rows) {
      const entry = byName.get(String(row.trade_name || '').trim().toLowerCase());
      if (!entry) continue;
      const price = typeof entry.price_egp === 'number' && entry.price_egp > 0
        ? entry.price_egp
        : row.price_egp;
      const discount = Number.isInteger(entry.discount_percent) && entry.discount_percent >= 0 && entry.discount_percent <= 90
        ? entry.discount_percent
        : (row.discount_percent || 0);
      if (price !== row.price_egp || discount !== (row.discount_percent || 0)) {
        changed += update.run(price, discount, row.id).changes;
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  if (changed) console.log(`[db] Synced price/discount from catalog for ${changed} products`);
}

seedProducts();
backfillTradeNameAr();
importCatalogProducts();
syncCatalogPricing();

module.exports = db;
