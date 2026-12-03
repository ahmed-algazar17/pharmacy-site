// ===================================================
// Shared API configuration + helpers (loaded before main.js / items_home.js)
// ===================================================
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

    // Load products from the API; fall back to the static items_home.json
    // when the API is unreachable so the site still works without a backend.
    window.loadProducts = function () {
        return fetch(window.API_BASE + '/api/products')
            .then(function (response) {
                if (!response.ok) throw new Error('Products API error');
                return response.json();
            })
            .catch(function () {
                return fetch('items_home.json').then(function (r) { return r.json(); });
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
