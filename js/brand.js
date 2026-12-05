// ===================================================
// Brand + line collection pages (pages/brand.html?brand=<brand>&type=<type>)
// Every homepage banner shows ONE hero product; clicking it lands here
// and lists ALL variants of that product's brand + line (sizes, men's /
// women's versions, scents...) as normal product cards, reusing the
// category pages' card renderer (js/category.js).
//   brand.html?brand=molfix&type=diapers   -> all Molfix diapers
//   brand.html?brand=vatika&type=shampoo   -> all Vatika shampoos
//   brand.html?brand=johnsons              -> the whole brand
// ===================================================

// Brand definitions: matched against the English and Arabic trade
// names. (The company field is deliberately NOT matched: makers like
// SC Johnson / Johnson & Johnson manufacture many unrelated brands —
// matching company pulled Raid and Rhinocort into the Johnson's page.)
window.BRANDS = {
    molfix:   { en: 'Molfix',    ar: 'مولفيكس',   enRe: /molfix/i,        arRe: /مولفيكس/ },
    pampers:  { en: 'Pampers',   ar: 'بامبرز',    enRe: /pampers/i,       arRe: /بامبرز/ },
    halo:     { en: 'Halo Baby', ar: 'هالو بيبي', enRe: /halo baby/i,     arRe: /هالو بيبي|هالو بيبى/ },
    babyjoy:  { en: 'BabyJoy',   ar: 'بيبي جوي',  enRe: /baby\s?joy/i,    arRe: /بيبي جوي/ },
    vatika:   { en: 'Vatika',    ar: 'فاتيكا',    enRe: /vatika/i,        arRe: /فاتيكا/ },
    betadine: { en: 'Betadine',  ar: 'بيتادين',   enRe: /betadine/i,      arRe: /بيتادين/ },
    panadol:  { en: 'Panadol',   ar: 'بانادول',   enRe: /panadol/i,       arRe: /بانادول/ },
    urecare:  { en: 'Urecare',   ar: 'يوريكير',   enRe: /urecare/i,       arRe: /يوريكير|أوريكير/ },
    johnsons: { en: "Johnson's", ar: 'جونسون',    enRe: /johnson/i,       arRe: /جونسون/ },
    signal:   { en: 'Signal',    ar: 'سيجنال',    enRe: /signal/i,        arRe: /سيجنال/ },
    capixy:   { en: 'Capixy',    ar: 'كابيكسي',   enRe: /capixy/i,        arRe: /كابيكسي/ },
    clear:    { en: 'Clear',     ar: 'كلير',      enRe: /\bclear\b/i,     arRe: /كلير/ },
    nivea:    { en: 'Nivea',     ar: 'نيفيا',     enRe: /nivea/i,         arRe: /نيفيا/ },
};

// Line/type definitions: matched against the product name and dosage
// form, with English + Arabic synonyms.
window.BRAND_TYPES = {
    diapers:     { en: 'Diapers',     ar: 'حفاضات',    enRe: /diaper/i,     arRe: /حفاض|مقاس/ },
    cream:       { en: 'Creams',      ar: 'كريمات',    enRe: /cream/i,      arRe: /كريم/ },
    shampoo:     { en: 'Shampoos',    ar: 'شامبو',     enRe: /shampoo/i,    arRe: /شامبو/ },
    serum:       { en: 'Serums',      ar: 'سيروم',     enRe: /serum/i,      arRe: /سيروم|سيرم/ },
    oil:         { en: 'Oils',        ar: 'زيوت',      enRe: /\boil\b/i,    arRe: /زيت/ },
    conditioner: { en: 'Conditioners', ar: 'بلسم',     enRe: /conditioner/i, arRe: /بلسم/ },
    mask:        { en: 'Masks',       ar: 'ماسكات',    enRe: /mask/i,       arRe: /ماسك|قناع/ },
    lotion:      { en: 'Lotions',     ar: 'لوشن',      enRe: /lotion/i,     arRe: /لوشن/ },
    spray:       { en: 'Sprays',      ar: 'بخاخات',    enRe: /spray/i,      arRe: /بخاخ|سبراي/ },
    toothpaste:  { en: 'Toothpaste',  ar: 'معجون أسنان', enRe: /toothpaste/i, arRe: /معجون/ },
};

window.brandMatches = function (product, brand) {
    const enText = (product.trade_name || '');
    const arText = ((product.trade_name_ar || '') + ' ' + (product.trade_name || ''));
    return brand.enRe.test(enText) || brand.arRe.test(arText);
};

window.typeMatches = function (product, type) {
    const enText = ((product.trade_name || '') + ' ' + (product.dosage_form || ''));
    const arText = ((product.trade_name_ar || '') + ' ' + (product.trade_name || '') + ' ' + (product.dosage_form || ''));
    return type.enRe.test(enText) || type.arRe.test(arText);
};

// Filter a product list to a brand (+ optional line). Shared by the
// brand page and used to verify banner collection counts.
window.filterBrandLine = function (products, brandKey, typeKey) {
    const brand = window.BRANDS[brandKey];
    if (!brand) return [];
    const type = typeKey ? window.BRAND_TYPES[typeKey] : null;
    return products.filter(p => window.brandMatches(p, brand) && (!type || window.typeMatches(p, type)));
};

;(function () {
    if (!document.body.hasAttribute('data-brand-page')) return
    const grid = document.getElementById("category_grid")
    if (!grid) return

    const params = new URLSearchParams(window.location.search)
    const rawBrand = (params.get('brand') || '').toLowerCase().replace(/[^a-z]/g, '')
    const brandKey = { halobaby: 'halo', babyjoy: 'babyjoy', johnson: 'johnsons', johnsons: 'johnsons' }[rawBrand] || rawBrand
    const typeKey = (params.get('type') || '').toLowerCase()
    const brand = window.BRANDS[brandKey]
    const type = window.BRAND_TYPES[typeKey] || null

    const titleEl = document.getElementById("brand_title")
    const subEl = document.getElementById("brand_sub")
    const countEl = document.getElementById("category_count")
    const emptyEl = document.getElementById("category_empty")
    const searchInput = document.getElementById("categorySearch")

    if (!brand) {
        if (titleEl) titleEl.textContent = 'Brand not found'
        if (subEl) subEl.textContent = 'هذا البراند غير موجود — This brand is not available.'
        if (emptyEl) emptyEl.style.display = 'block'
        document.title = 'Brand not found | DR / ESRAA ELALFY PHARMACY'
        return
    }

    const heading = type
        ? `${brand.en} ${brand.ar} — ${type.en} ${type.ar}`
        : `${brand.en} ${brand.ar}`
    if (titleEl) titleEl.textContent = heading
    if (subEl) subEl.textContent = typeKey === 'diapers' ? 'حفاضات أطفال — كل المقاسات' : 'كل الأنواع والمقاسات'
    document.title = heading + ' | DR / ESRAA ELALFY PHARMACY'

    let allProducts = []

    function render(products) {
        const cart = JSON.parse(localStorage.getItem('cart')) || []
        const favorite = JSON.parse(localStorage.getItem('favorite')) || []

        grid.innerHTML = products.map(product => productCardHTML(product, cart, favorite)).join("")
        window.bindCardButtons(grid, allProducts)

        if (countEl) countEl.textContent = products.length
        if (emptyEl) emptyEl.style.display = products.length ? "none" : "block"
    }

    function applySearch() {
        const query = (searchInput ? searchInput.value : "").trim().toLowerCase()
        if (!query) {
            render(allProducts)
            return
        }
        render(allProducts.filter(product =>
            (product.trade_name || "").toLowerCase().includes(query) ||
            (product.trade_name_ar || "").toLowerCase().includes(query) ||
            (product.company || "").toLowerCase().includes(query)))
    }

    // Diaper lines read best in size order (size 1, 2, 3...); everything
    // else keeps the catalog order, in-stock first either way.
    function sizeOf(product) {
        const text = (product.trade_name || '') + ' ' + (product.trade_name_ar || '')
        const m = text.match(/size\s*(\d)/i) || text.match(/مقاس\s*(\d)/)
        return m ? Number(m[1]) : 99
    }

    loadProducts()
        .then(data => {
            allProducts = window.filterBrandLine(data, brandKey, type ? typeKey : null)
            if (typeKey === 'diapers') {
                allProducts.sort((a, b) =>
                    sizeOf(a) - sizeOf(b) ||
                    String(a.trade_name).localeCompare(String(b.trade_name)))
            } else {
                allProducts.sort((a, b) =>
                    (isInStock(b) ? 1 : 0) - (isInStock(a) ? 1 : 0) ||
                    String(a.trade_name).localeCompare(String(b.trade_name)))
            }
            render(allProducts)
        })

    if (searchInput) {
        searchInput.addEventListener("input", applySearch)
    }
})()
