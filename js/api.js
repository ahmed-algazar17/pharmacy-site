// ===================================================
// Shared API configuration + helpers (loaded before main.js / items_home.js)
// ===================================================
// Storage guard: in some contexts (file:// opaque origins, strict privacy
// settings) ANY localStorage access throws a SecurityError, which kills
// every script on the page. Probe storage once; if it is unusable, swap in
// an in-memory store so the site (cart, favorites, session) keeps working.
(function () {
    try {
        var probe = '__storage_probe__';
        window.localStorage.setItem(probe, '1');
        window.localStorage.removeItem(probe);
    } catch (e) {
        var mem = new Map();
        try {
            Object.defineProperty(window, 'localStorage', {
                configurable: true,
                value: {
                    getItem: function (k) { k = String(k); return mem.has(k) ? mem.get(k) : null; },
                    setItem: function (k, v) { mem.set(String(k), String(v)); },
                    removeItem: function (k) { mem.delete(String(k)); },
                    clear: function () { mem.clear(); }
                }
            });
        } catch (e2) { /* leave native storage in place */ }
    }
})();
// When the site is served by the backend itself, the API is same-origin.
// Otherwise (e.g. opening the static files directly) it defaults to the
// local backend. To point the site at a deployed backend, set
// window.API_BASE in a small inline script BEFORE this file loads.
(function () {
    // Site-root prefix for the current page, derived from this script's own
    // URL: '' when the page sits at the repo root (index.html), '../' when
    // it sits in pages/. Lets every relative path (items_home.json, product
    // images, page links) resolve correctly from any page — on the backend
    // server, on a plain static server, and on file://.
    window.SITE_BASE = (function () {
        var script = document.currentScript || document.querySelector('script[src$="js/api.js"]');
        var src = script ? (script.getAttribute('src') || '') : '';
        return src.replace(/js\/api\.js$/, '');
    })();

    // URL of another site page: pages live in pages/, index.html at root.
    window.pageURL = function (name) {
        return window.SITE_BASE === '' ? 'pages/' + name : name;
    };

    // URL of the home page, from anywhere.
    window.homeURL = function () {
        return window.SITE_BASE + 'index.html';
    };

    // URL of a repo-root asset (e.g. a product image path returned by the
    // API), resolved relative to the current page. Absolute and external
    // URLs pass through unchanged.
    window.assetURL = function (path) {
        if (!path || /^(https?:)?\/\//.test(path) || path.charAt(0) === '/' || path.indexOf('data:') === 0) return path;
        return window.SITE_BASE + path;
    };

    if (!window.API_BASE) {
        window.API_BASE = (location.protocol === 'http:' || location.protocol === 'https:')
            ? location.origin
            : 'http://localhost:3000';
    }

    // Stock (الرصيد): a product counts as available only when its recorded
    // stock is a positive number. Missing/unknown stock (static fallback
    // data) is treated as 0 — not available.
    window.isInStock = function (product) {
        return Number(product && product.stock) > 0;
    };

    // ---------------------------------------------------------------
    // Selling by the strip (البيع بالشريط)
    // Stock is denominated in BOXES and may be fractional (selling
    // strips leaves fractions of a box). A product is sold by the
    // strip only when strips_per_box (عدد الشرايط في العلبة) is set.
    // ---------------------------------------------------------------
    window.hasStrips = function (product) {
        const perBox = Number(product && product.strips_per_box);
        return Number.isInteger(perBox) && perBox > 0;
    };

    // ---------------------------------------------------------------
    // Discounts (الخصومات): discount_percent (0–90) on a product lowers
    // the price the customer actually pays. price_egp is always the
    // ORIGINAL list price; effective_price is what cards show as the
    // price and what the cart/checkout charge (the server re-derives
    // it from the DB at order time, so this is display-only here).
    // ---------------------------------------------------------------
    window.discountPercent = function (product) {
        const d = Number(product && product.discount_percent);
        return Number.isInteger(d) && d > 0 && d <= 90 ? d : 0;
    };

    window.effectivePrice = function (product) {
        if (!product) return 0;
        if (product.effective_price != null && Number.isFinite(Number(product.effective_price))) {
            return Number(product.effective_price);
        }
        const price = Number(product.price_egp) || 0;
        const d = window.discountPercent(product);
        if (!d) return price;
        return Math.round(price * (1 - d / 100) * 100) / 100;
    };

    // The price block rendered on cards and the product page: the
    // effective price, plus — when a discount applies — the original
    // price struck through and a small "-20%" tag.
    window.priceHTML = function (product) {
        const eff = window.effectivePrice(product);
        const d = window.discountPercent(product);
        const list = Number(product && product.price_egp) || 0;
        let html = '<p><span>' + eff + ' EGP</span></p>';
        if (d > 0 && list > eff) {
            html += '<p class="was_price"><s>' + list + ' EGP</s> <span class="discount-tag">-' + d + '%</span></p>';
        }
        return html;
    };

    // Price of one strip: the API's strip_price when present, else the
    // EFFECTIVE box price / strips per box rounded UP to the nearest
    // 0.5 EGP.
    window.stripPrice = function (product) {
        if (!window.hasStrips(product)) return null;
        if (product.strip_price != null && Number(product.strip_price) > 0) {
            return Number(product.strip_price);
        }
        return Math.ceil((window.effectivePrice(product) / Number(product.strips_per_box)) * 2) / 2;
    };

    window.boxesAvailable = function (product) {
        return Math.max(0, Math.floor(Number(product && product.stock) || 0));
    };

    window.stripsAvailable = function (product) {
        if (!window.hasStrips(product)) return 0;
        return Math.max(0, Math.floor((Number(product.stock) || 0) * Number(product.strips_per_box)));
    };

    window.unitPrice = function (product, unit) {
        return unit === 'strip' && window.hasStrips(product)
            ? window.stripPrice(product)
            : window.effectivePrice(product);
    };

    window.availableForUnit = function (product, unit) {
        return unit === 'strip' ? window.stripsAvailable(product) : window.boxesAvailable(product);
    };

    // Unit picker rendered on cards of strip-sold products: an
    // علبة / شريط choice plus a quantity box. Empty string for
    // box-only products. `prefix` keeps radio names unique per page.
    window.unitPickerHTML = function (product, prefix) {
        if (!window.hasStrips(product)) return '';
        const name = 'unit-' + prefix + '-' + product.id;
        return `
            <div class="unit-picker">
                <div class="unit-options">
                    <label class="unit-option">
                        <input type="radio" name="${name}" value="box" checked>
                        <span>علبة</span><small>${window.effectivePrice(product)} EGP</small>
                    </label>
                    <label class="unit-option">
                        <input type="radio" name="${name}" value="strip">
                        <span>شريط</span><small>${window.stripPrice(product)} EGP</small>
                    </label>
                </div>
                <input type="number" class="unit-qty" value="1" min="1" step="1" aria-label="الكمية">
            </div>
        `;
    };

    // Read the unit + quantity chosen in a card's unit picker.
    window.readUnitPicker = function (cardEl) {
        if (!cardEl) return { unit: 'box', quantity: 1 };
        const checked = cardEl.querySelector('.unit-picker input[type="radio"]:checked');
        const qtyInput = cardEl.querySelector('.unit-picker .unit-qty');
        return {
            unit: checked && checked.value === 'strip' ? 'strip' : 'box',
            quantity: Math.max(1, parseInt(qtyInput && qtyInput.value, 10) || 1)
        };
    };

    // Small availability badge rendered on product cards / detail page.
    window.stockBadgeHTML = function (product) {
        return window.isInStock(product)
            ? '<span class="stock-badge in-stock">متوفر</span>'
            : '<span class="stock-badge out-of-stock">غير متوفر</span>';
    };

    // Real rating stars, driven by the API's rating_avg / rating_count.
    // Returns '' when there is nothing to show (no reviews yet, or the
    // static fallback data, which carries no ratings). Pass only an
    // average (no count) to render the stars of a single review.
    window.starsHTML = function (ratingAvg, ratingCount) {
        const avg = Number(ratingAvg);
        if (!Number.isFinite(avg) || !avg || avg <= 0) return '';
        const hasCount = ratingCount !== undefined && ratingCount !== null;
        const count = hasCount ? Number(ratingCount) : 0;
        if (hasCount && (!Number.isFinite(count) || count <= 0)) return '';
        let stars = '';
        for (let i = 1; i <= 5; i++) {
            if (avg >= i - 0.25) stars += '<i class="fa-solid fa-star"></i>';
            else if (avg >= i - 0.75) stars += '<i class="fa-solid fa-star-half-stroke"></i>';
            else stars += '<i class="fa-regular fa-star"></i>';
        }
        const countHTML = hasCount ? ' <span class="rating-count">(' + count + ')</span>' : '';
        return '<div class="stars">' + stars + countHTML + '</div>';
    };

    window.getAuthToken = function () {
        return localStorage.getItem('token');
    };

    window.authHeaders = function () {
        const token = window.getAuthToken();
        return token ? { 'Authorization': 'Bearer ' + token } : {};
    };

    // Load products with a bulletproof fallback chain:
    //   1. the backend API
    //   2. the static items_home.json (works on any static server)
    //   3. window.PRODUCTS_FALLBACK from js/products-data.js (works even on
    //      file://, where every fetch is blocked)
    // This promise never rejects: worst case it resolves to the embedded
    // catalog or an empty array, so callers never die silently.
    window.loadProducts = function () {
        return fetch(window.API_BASE + '/api/products')
            .then(function (response) {
                if (!response.ok) throw new Error('Products API error');
                return response.json();
            })
            .then(function (data) {
                if (!Array.isArray(data)) throw new Error('Products API returned non-array');
                return data;
            })
            .catch(function () {
                return fetch(window.SITE_BASE + 'items_home.json')
                    .then(function (r) {
                        if (!r.ok) throw new Error('items_home.json error');
                        return r.json();
                    })
                    .then(function (data) {
                        if (!Array.isArray(data)) throw new Error('items_home.json returned non-array');
                        return data;
                    })
                    .catch(function () {
                        return Array.isArray(window.PRODUCTS_FALLBACK) ? window.PRODUCTS_FALLBACK : [];
                    });
            });
    };

    // Store the session returned by /api/auth/login and /api/auth/signup.
    // Keeps the "user" / "isLoggedIn" localStorage shape the existing
    // pages already use, and adds the JWT under "token".
    window.saveSession = function (data) {
        localStorage.setItem('token', data.token);
        localStorage.setItem('isLoggedIn', 'true');
        localStorage.setItem('user', JSON.stringify({
            id: data.user.id,
            username: data.user.name,
            name: data.user.name,
            email: data.user.email,
            phone: data.user.phone || '',
            role: data.user.role
        }));
    };

    window.clearSession = function () {
        localStorage.removeItem('token');
        localStorage.removeItem('isLoggedIn');
        localStorage.removeItem('user');
    };
})();
