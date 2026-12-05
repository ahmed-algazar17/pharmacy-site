# Pharmacy Website — Backend

Node.js + Express API for the DR / ESRAA EL-ALFY PHARMACY website.
It serves the static site (the repo root), a REST API, and an admin page.

- **Database:** SQLite via Node's built-in `node:sqlite` — no native npm packages to compile. Products are seeded automatically from `../items_home.json` on first start.
- **Passwords:** hashed with Node's built-in `scrypt`.
- **Sessions:** JWT (Bearer token), 7-day expiry.

## Project layout

```
index.html          Home page (site entry point, stays at the repo root)
pages/              Every other page: about, account, checkout, contact,
                    cosmetics, drugs, faq, login, privacy, product,
                    returns, shipping, signup, terms
css/                All stylesheets (style, about, contact, product, category)
js/                 All JavaScript (api, main, items_home, category,
                    product, products-data, swiper)
images/             All images
items_home.json     Static product catalog (seed data + offline fallback)
backend/            This backend (server.js, src/, public/admin.html)
```

Pages inside `pages/` reference shared assets with a `../` prefix
(`../css/style.css`, `../js/api.js`, `../images/...`) and link to each
other with bare filenames; `index.html` links into the folder
(`pages/drugs.html`, ...). Client-side code derives the correct prefix
at runtime from the location of `js/api.js` (see `window.SITE_BASE` /
`pageURL` / `assetURL` in `js/api.js`), so data-driven paths — product
images, the `items_home.json` fallback, search and auth redirects —
resolve correctly from both the root page and `pages/`.

## Run locally

```bash
cd backend
cp .env.example .env   # then edit .env: set JWT_SECRET and the admin login
npm install
npm start
```

The server starts on **http://localhost:3000** by default:

- Website: http://localhost:3000/index.html
- Admin page: http://localhost:3000/admin
- API: http://localhost:3000/api/...

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `PORT` | no | Port to listen on (default `3000`) |
| `JWT_SECRET` | yes (in production) | Secret used to sign login tokens. Use a long random string. |
| `ADMIN_EMAIL` | recommended | An admin user is seeded with this email on first start (if it doesn't exist yet). |
| `ADMIN_PASSWORD` | recommended | Password for the seeded admin user. |
| `DATABASE_PATH` | no | SQLite file path (default `backend/data/pharmacy.db`) |
| `VF_CASH_NUMBER` | no | The pharmacy's Vodafone Cash wallet number. When set, checkout offers manual Vodafone Cash payment (customers transfer to this number, give their sender number, and may attach a screenshot — the admin verifies the transfer in his wallet, then confirms the order). Leave unset to hide the option. |
| `AI_BOT_TOKEN` | no | Shared secret for the external AI prescription reader. When set, the `/api/bot/` endpoints below accept requests carrying it in the `X-Bot-Token` header. Leave unset to disable them (they answer 404). |

> Never commit a real `.env` file — it is git-ignored. Only `.env.example` (with placeholder values) is in the repo.

## API summary

### Public
| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/products` | All products. Optional filters: `?category=drugs`, `?search=panadol` |
| GET | `/api/products/:id` | One product |

### Auth
| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/auth/signup` | Body: `{ name, email, phone?, password }` → `{ token, user }` |
| POST | `/api/auth/login` | Body: `{ email, password }` → `{ token, user }` |
| GET | `/api/auth/me` | Current user (requires `Authorization: Bearer <token>`) |

### Orders
| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/orders` | Create an order (guest checkout works; send the token too if logged in). Body: `{ name, phone, address, email?, payment_method?, items: [{ id, quantity }] }`. Prices and the total are calculated on the server from the database; a flat 25 EGP shipping fee is added. |
| GET | `/api/orders/mine` | Orders of the signed-in user |
| POST | `/api/contact` | Store a contact-form message or newsletter signup. Body: `{ type: 'contact' \| 'newsletter', name, email, message }` (newsletter only needs `email`) |

Order statuses: `pending → confirmed → preparing → shipped → delivered`, or `cancelled`.

**Discounts (v12):** a product may carry `discount_percent` (integer 0–90, editable in the admin product form). Product payloads expose `price_egp` (the original list price), `discount_percent` and `effective_price` = `round(price_egp × (1 − discount_percent/100), 2)`. Orders (including strip orders — the strip price derives from the effective box price — and prescription create-order) always charge `effective_price`, calculated on the server. The catalog file (`data/catalog/pharmacy-catalog.json`) is the source of truth for prices and discounts: on every startup the server syncs `price_egp` / `discount_percent` from it into existing rows (stock is never synced), so corrected catalog prices reach an existing database with **no data reset**.

### Admin (requires login with an `admin` role user)
| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/admin/orders` | All orders (optional `?status=pending`) |
| PATCH | `/api/admin/orders/:id` | Change order status. Body: `{ status }` |
| GET | `/api/admin/products` | All products |
| POST | `/api/admin/products` | Add a product |
| PUT | `/api/admin/products/:id` | Edit a product |
| DELETE | `/api/admin/products/:id` | Delete a product |
| GET | `/api/admin/messages` | Contact / newsletter messages (also shown in the admin page) |
| GET | `/api/admin/prescriptions` | Prescription requests (الروشتات), including each request's AI reading when one was posted |
| POST | `/api/admin/prescriptions/:id/create-order` | Create a regular COD `pending` order from confirmed reading lines. Body: `{ lines: [{ product_id, quantity }] }`; also marks the request handled |

### AI prescription reader (bot, requires `AI_BOT_TOKEN`)
An external reader (Muse) reads uploaded prescription photos and posts the reading back — the server itself never calls an AI API. Every request must carry the token in the `X-Bot-Token` header; when `AI_BOT_TOKEN` is unset the whole group answers 404.

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/bot/prescriptions/pending` | Requests with `ai_status = 'pending'` (includes image filenames) |
| GET | `/api/bot/prescriptions/:id/image/:index` | Stream one uploaded prescription photo |
| POST | `/api/bot/prescriptions/:id/reading` | Post a reading `{ items: [{ raw, name, strength, form, quantity, notes, match: { product_id, confidence } }], summary }`, or a failure `{ failed: true, reason }` |
| GET | `/api/bot/products/search?q=...` | Up to 10 catalog matches (id, names, form, price, stock) for picking `match.product_id` |
| GET | `/api/bot/activity?since=<ISO-8601>` | New-activity feed for the watcher: orders and prescription requests created strictly after `since`, oldest first, plus `server_time` (pass it back as the next `since`). Missing/unparseable `since` falls back to the last 15 minutes — never the whole history |

## Deployment notes

A simple free deployment is [Render](https://render.com) (Web Service, root directory `backend`, build `npm install`, start `npm start`, set the env vars above in the dashboard).

**SQLite caveat:** on Render's free tier the filesystem is ephemeral — the SQLite database file is wiped on every redeploy/restart, which would erase users and orders. Options:

1. Attach a Render **persistent disk** and set `DATABASE_PATH` to a path on it (paid), or
2. Move to **Postgres** (e.g. Render Postgres / Supabase / Neon): the data layer is isolated in `src/db.js`, so swapping it means rewriting that one file's queries against a `DATABASE_URL` connection — the API routes stay unchanged.

For local development and testing, SQLite is fine as-is.
