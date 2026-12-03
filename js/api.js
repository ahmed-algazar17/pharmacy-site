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
    if (!window.API_BASE) {
        window.API_BASE = (location.protocol === 'http:' || location.protocol === 'https:')
            ? location.origin
            : 'http://localhost:3000';
    }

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
                return fetch('items_home.json')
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
