'use strict';

// Build step: wire Ahmed's real product catalog (data/catalog/) into the
// website's product data.
//
//   node scripts/build-catalog.js
//
// What it does:
//   1. Reads data/catalog/pharmacy-catalog.json (the full 3,306-product
//      catalog).
//   2. Maps each entry to the site's product shape and assigns it a stable
//      id starting at 1000 (sorted by slug). Every product's image is
//      images/drugs/<slug>.jpg — products with a real photo use their
//      watermarked image, products without one get the branded
//      "not available" placeholder copied to the same per-slug path, so
//      dropping a real photo over that file later updates the site with
//      no data changes. Stock is the real level from the catalog
//      (Titan export); stock 0 renders as غير متوفر with add-to-cart
//      disabled.
//   3. Copies the product images into images/drugs/ (the site's served
//      image location) and the "not available" placeholder to
//      images/not-available.jpg.
//   Category follows Ahmed's rule (2026-12-04): "drugs" is pharmaceutical
//      forms ONLY — tablets/capsules, syrups/suspensions, drops, injections,
//      suppositories, inhalers, medicinal sachets/lozenges/sprays, and
//      topical medicines carrying a real active ingredient. EVERYTHING else
//      is "cosmetics": hair/skin/body care, toothpaste, perfumes, diapers,
//      baby products, tissues/cotton/gauze, medical supplies and devices.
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

function catalogToProducts() {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8'));
  const sorted = [...catalog].sort((a, b) => a.slug.localeCompare(b.slug));
  return sorted.map((entry, i) => {
    const imageFile = `${entry.slug}.jpg`;
    return {
      id: FIRST_CATALOG_ID + i,
      trade_name: entry.name_en || '',
      trade_name_ar: entry.name_ar || '',
      company: entry.company || '',
      price_egp: Number(entry.price_egp) || 0,
      dosage_form: entry.dosage_form || '',
      category: catalogCategory(entry),
      image: `images/drugs/${imageFile}`,
      stock: Math.max(0, Math.round(Number(entry.stock) || 0)),
      // عدد الشرايط في العلبة — only present when the catalog entry
      // sets it, so products stay box-only by default.
      ...(Number.isInteger(entry.strips_per_box) && entry.strips_per_box > 0
        ? { strips_per_box: entry.strips_per_box }
        : {}),
      // نسبة الخصم — only present when the catalog entry sets it, so the
      // static fallbacks carry the same discount the API serves.
      ...(Number.isInteger(entry.discount_percent) && entry.discount_percent > 0 && entry.discount_percent <= 90
        ? { discount_percent: entry.discount_percent }
        : {}),
      _imageFile: imageFile,
    };
  });
}

function normalizeName(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function main() {
  const products = catalogToProducts();

  // 1. Copy images into the served location (and drop stale files that
  //    are no longer part of the catalog).
  fs.mkdirSync(SITE_IMAGES_DIR, { recursive: true });
  const wanted = new Set(products.map(p => p._imageFile));
  for (const f of fs.readdirSync(SITE_IMAGES_DIR)) {
    if (!wanted.has(f)) fs.rmSync(path.join(SITE_IMAGES_DIR, f));
  }
  let copied = 0;
  for (const p of products) {
    const src = path.join(CATALOG_IMAGES, p._imageFile);
    const dst = path.join(SITE_IMAGES_DIR, p._imageFile);
    if (!fs.existsSync(src)) {
      // The delivered package omits the duplicate data/catalog/images
      // store to keep the download size manageable; the served copy in
      // images/drugs/ is already in place then, so just keep it.
      if (fs.existsSync(dst)) { copied++; continue; }
      throw new Error(`Catalog image missing: ${src}`);
    }
    fs.copyFileSync(src, dst);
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
    if (String(item.image || '').startsWith('images/shampoos/')) return false; // Ahmed removed the old demo shampoo items 2026-12-04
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
