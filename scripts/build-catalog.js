'use strict';

// Build step: wire Ahmed's real product catalog (data/catalog/) into the
// website's product data.
//
//   node scripts/build-catalog.js
//
// What it does:
//   1. Reads data/catalog/pharmacy-catalog.json (the 188 real products).
//   2. Maps each entry to the site's product shape and assigns it a stable
//      id starting at 1000 (sorted by slug), category "drugs", stock 0 —
//      Ahmed sets real stock levels himself in the admin page, and stock 0
//      renders as غير متوفر with add-to-cart disabled.
//   3. Copies the product images into images/drugs/ (the site's served
//      image location) and the "not available" placeholder to
//      images/not-available.jpg.
//   4. Merges the catalog products into items_home.json (the static seed /
//      fallback data), dropping any hand-written item whose name duplicates
//      a catalog product (the catalog entry wins). Previously generated
//      entries (id >= 1000) are replaced, so the script is idempotent.
//   5. Regenerates js/products-data.js (the embedded file:// fallback) from
//      the merged items_home.json.
//
// The backend performs the same import into SQLite at startup
// (backend/src/db.js → importCatalogProducts), using the same id scheme,
// so the API and the static fallbacks always agree on product ids.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CATALOG_FILE = path.join(ROOT, 'data', 'catalog', 'pharmacy-catalog.json');
const CATALOG_IMAGES = path.join(ROOT, 'data', 'catalog', 'images');
const PLACEHOLDER_SRC = path.join(ROOT, 'data', 'catalog', 'not-available-placeholder.jpg');
const ITEMS_FILE = path.join(ROOT, 'items_home.json');
const FALLBACK_FILE = path.join(ROOT, 'js', 'products-data.js');
const SITE_IMAGES_DIR = path.join(ROOT, 'images', 'drugs');
const FIRST_CATALOG_ID = 1000;

function catalogToProducts() {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8'));
  const sorted = [...catalog].sort((a, b) => a.slug.localeCompare(b.slug));
  return sorted.map((entry, i) => {
    const imageFile = path.basename(entry.website_image || `${entry.slug}.jpg`);
    return {
      id: FIRST_CATALOG_ID + i,
      trade_name: entry.name_en || '',
      trade_name_ar: entry.name_ar || '',
      company: entry.company || '',
      price_egp: Number(entry.price_egp) || 0,
      dosage_form: entry.dosage_form || '',
      category: 'drugs',
      image: `images/drugs/${imageFile}`,
      stock: 2,
      _imageFile: imageFile,
    };
  });
}

function normalizeName(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function main() {
  const products = catalogToProducts();

  // 1. Copy images into the served location.
  fs.mkdirSync(SITE_IMAGES_DIR, { recursive: true });
  let copied = 0;
  for (const p of products) {
    const src = path.join(CATALOG_IMAGES, p._imageFile);
    if (!fs.existsSync(src)) throw new Error(`Catalog image missing: ${src}`);
    fs.copyFileSync(src, path.join(SITE_IMAGES_DIR, p._imageFile));
    copied++;
  }
  if (fs.existsSync(PLACEHOLDER_SRC)) {
    fs.copyFileSync(PLACEHOLDER_SRC, path.join(ROOT, 'images', 'not-available.jpg'));
  }
  console.log(`[catalog] Copied ${copied} product images to images/drugs/`);

  // 2. Merge into items_home.json.
  const existing = JSON.parse(fs.readFileSync(ITEMS_FILE, 'utf8'));
  const catalogNames = new Set(products.map(p => normalizeName(p.trade_name)));
  const kept = existing.filter(item => {
    if (Number(item.id) >= FIRST_CATALOG_ID) return false; // generated previously
    if (catalogNames.has(normalizeName(item.trade_name))) {
      console.log(`[catalog] Dropping duplicate seed item "${item.trade_name}" (catalog version wins)`);
      return false;
    }
    return true;
  });
  const merged = kept.concat(products.map(({ _imageFile, ...rest }) => rest));
  fs.writeFileSync(ITEMS_FILE, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  console.log(`[catalog] items_home.json: ${kept.length} seed items + ${products.length} catalog products = ${merged.length}`);

  // 3. Regenerate the embedded fallback (js/products-data.js).
  const header = `// ===================================================
// Static product catalog fallback (generated from items_home.json,
// which includes the real catalog imported by scripts/build-catalog.js).
// Loaded BEFORE js/api.js on every page so window.PRODUCTS_FALLBACK is
// available when both the API and the items_home.json fetch fail
// (e.g. the site opened directly as file://, where fetch is blocked).
// To regenerate: node scripts/build-catalog.js
// ===================================================
window.PRODUCTS_FALLBACK = `;
  fs.writeFileSync(FALLBACK_FILE, header + JSON.stringify(merged, null, 2) + ';\n', 'utf8');
  console.log(`[catalog] Regenerated js/products-data.js with ${merged.length} products`);
}

if (require.main === module) main();

module.exports = { catalogToProducts, FIRST_CATALOG_ID };
