'use strict';

// DR / ESRAA EL-ALFY PHARMACY — backend API server.
// Serves the static site (repo root) plus the REST API and an admin page.

const fs = require('fs');
const path = require('path');

// --- Minimal .env loader (no extra dependency) ---
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}

const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const db = require('./src/db');
const {
  hashPassword,
  verifyPassword,
  signToken,
  publicUser,
  optionalAuth,
  requireAuth,
  requireAdmin,
} = require('./src/auth');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const SHIPPING_FEE = 25; // EGP, matches the checkout page

app.use(express.json({ limit: '1mb' }));

// --- Simple CORS (the site may be opened from a different origin in dev) ---
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Bot-Token');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// ---------------------------------------------------------------------------
// Products (public)
// ---------------------------------------------------------------------------

// Rating aggregates are computed from the reviews table on every read, so
// product payloads always carry the live average. Products without any
// reviews get rating_avg = null and rating_count = 0.
const RATING_COLUMNS = `
  (SELECT ROUND(AVG(rating), 2) FROM reviews WHERE product_id = products.id) AS rating_avg,
  (SELECT COUNT(*) FROM reviews WHERE product_id = products.id) AS rating_count`;

// A product's discount (نسبة الخصم): an integer 0–90 stored on the row.
// Anything outside that range (or not an integer) counts as no discount.
function discountPercent(product) {
  const d = Number(product && product.discount_percent);
  return Number.isInteger(d) && d >= 0 && d <= 90 ? d : 0;
}

// The price a customer actually pays for one box: the list price
// (price_egp) reduced by discount_percent, rounded to 2 decimals.
// price_egp always stays the ORIGINAL list price in payloads; orders
// charge effectivePrice.
function effectivePrice(product) {
  const price = Number(product && product.price_egp) || 0;
  const d = discountPercent(product);
  if (!d) return price;
  return Math.round(price * (1 - d / 100) * 100) / 100;
}

// Price of ONE strip (شريط) for a product sold by the strip: the
// EFFECTIVE box price divided by the strips in the box, rounded UP to
// the nearest 0.5 EGP (a strip never costs less than its exact share).
// Returns null when the product is box-only (strips_per_box not set).
function stripPrice(product) {
  const perBox = Number(product && product.strips_per_box);
  if (!Number.isInteger(perBox) || perBox <= 0) return null;
  return Math.ceil((effectivePrice(product) / perBox) * 2) / 2;
}

// Attach the derived discount fields + strip_price to a product row
// before it leaves the API, so the frontend never re-derives them
// differently. price_egp remains the original list price.
function presentProduct(product) {
  if (!product) return product;
  return {
    ...product,
    discount_percent: discountPercent(product),
    effective_price: effectivePrice(product),
    strip_price: stripPrice(product),
  };
}

app.get('/api/products', (req, res) => {
  const { category, search } = req.query;
  let sql = `SELECT products.*, ${RATING_COLUMNS} FROM products WHERE 1=1`;
  const params = [];
  if (category) {
    sql += ' AND category = ?';
    params.push(category);
  }
  if (search) {
    sql += ' AND (trade_name LIKE ? OR trade_name_ar LIKE ? OR company LIKE ?)';
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  sql += ' ORDER BY id ASC';
  res.json(db.prepare(sql).all(...params).map(presentProduct));
});

app.get('/api/products/:id', (req, res) => {
  const product = db
    .prepare(`SELECT products.*, ${RATING_COLUMNS} FROM products WHERE id = ?`)
    .get(req.params.id);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  res.json(presentProduct(product));
});

// ---------------------------------------------------------------------------
// Reviews (public read, customer write)
// ---------------------------------------------------------------------------

function reviewStats(productId) {
  const stats = db
    .prepare('SELECT ROUND(AVG(rating), 2) AS average, COUNT(*) AS count FROM reviews WHERE product_id = ?')
    .get(productId);
  return { average: stats.average, count: stats.count };
}

app.get('/api/products/:id/reviews', (req, res) => {
  const product = db.prepare('SELECT id FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  const reviews = db
    .prepare(
      `SELECT id, product_id, user_id, author_name, rating, comment, created_at
       FROM reviews WHERE product_id = ? ORDER BY id DESC`
    )
    .all(product.id);
  res.json({ ...reviewStats(product.id), reviews });
});

// Post (or update) the signed-in customer's review of a product.
// One review per customer per product: posting again replaces it.
app.post('/api/products/:id/reviews', requireAuth, (req, res) => {
  if (req.user.role !== 'customer') {
    return res.status(403).json({ error: 'Only customers can write reviews' });
  }
  const product = db.prepare('SELECT id FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.status(404).json({ error: 'Product not found' });

  const { rating, comment, name } = req.body || {};
  const value = Number(rating);
  if (!Number.isInteger(value) || value < 1 || value > 5) {
    return res.status(400).json({ error: 'Rating must be a whole number between 1 and 5' });
  }
  const user = db.prepare('SELECT name FROM users WHERE id = ?').get(req.user.sub);
  const authorName =
    (name && String(name).trim()) || (user && user.name) || req.user.name || 'Customer';
  const text = comment ? String(comment).trim().slice(0, 1000) : '';

  const existing = db
    .prepare('SELECT id FROM reviews WHERE product_id = ? AND user_id = ?')
    .get(product.id, req.user.sub);
  let reviewId;
  if (existing) {
    db.prepare(
      `UPDATE reviews SET author_name = ?, rating = ?, comment = ?, created_at = datetime('now')
       WHERE id = ?`
    ).run(authorName, value, text, existing.id);
    reviewId = existing.id;
  } else {
    const result = db
      .prepare('INSERT INTO reviews (product_id, user_id, author_name, rating, comment) VALUES (?, ?, ?, ?, ?)')
      .run(product.id, req.user.sub, authorName, value, text);
    reviewId = result.lastInsertRowid;
  }
  const review = db.prepare('SELECT * FROM reviews WHERE id = ?').get(reviewId);
  res.status(existing ? 200 : 201).json({ review, ...reviewStats(product.id) });
});

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

app.post('/api/auth/signup', async (req, res) => {
  const { name, email, phone, password } = req.body || {};
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Name, email and password are required' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters' });
  }
  const normalizedEmail = String(email).trim().toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
  if (existing) return res.status(409).json({ error: 'An account with this email already exists' });

  const passwordHash = await hashPassword(String(password));
  const result = db
    .prepare('INSERT INTO users (name, email, phone, password_hash) VALUES (?, ?, ?, ?)')
    .run(String(name).trim(), normalizedEmail, phone ? String(phone).trim() : '', passwordHash);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }
  const user = db
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(String(email).trim().toLowerCase());
  if (!user || !(await verifyPassword(String(password), user.password_hash))) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  res.json({ token: signToken(user), user: publicUser(user) });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.sub);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json({ user: publicUser(user) });
});

// ---------------------------------------------------------------------------
// Contact / newsletter messages (public submit, admin read)
// ---------------------------------------------------------------------------

// Accepts { type: 'contact' | 'newsletter', name, email, message }.
// Contact messages require name + message; newsletter signups only an email.
app.post('/api/contact', (req, res) => {
  const { type, name, email, message } = req.body || {};
  const msgType = type === 'newsletter' ? 'newsletter' : 'contact';
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
    return res.status(400).json({ error: 'A valid email is required' });
  }
  if (msgType === 'contact' && (!name || !String(name).trim() || !message || !String(message).trim())) {
    return res.status(400).json({ error: 'Name and message are required' });
  }
  const result = db
    .prepare('INSERT INTO messages (type, name, email, message) VALUES (?, ?, ?, ?)')
    .run(
      msgType,
      name ? String(name).trim() : '',
      String(email).trim(),
      message ? String(message).trim() : ''
    );
  res.status(201).json({ message: db.prepare('SELECT * FROM messages WHERE id = ?').get(result.lastInsertRowid) });
});

// ---------------------------------------------------------------------------
// Public site config
// ---------------------------------------------------------------------------

// Non-secret storefront settings the frontend needs. The Vodafone Cash
// wallet number comes from the VF_CASH_NUMBER env var — it is never
// hardcoded, and when it is unset the checkout hides the option.
app.get('/api/config', (req, res) => {
  res.json({ vf_cash_number: (process.env.VF_CASH_NUMBER || '').trim() });
});

// ---------------------------------------------------------------------------
// Image uploads (prescription photos + Vodafone Cash transfer proofs)
// ---------------------------------------------------------------------------

// Uploaded images live under backend/data/uploads/ (inside the data
// dir, so a single persistent disk mounted on backend/data preserves
// the database AND the uploads together) and are served ONLY through
// admin-authenticated routes — the static middleware is explicitly
// blocked from that path further down.
const UPLOADS_ROOT = path.join(__dirname, 'data', 'uploads');
const PRESCRIPTION_UPLOADS_DIR = path.join(UPLOADS_ROOT, 'prescriptions');
const ORDER_PROOF_UPLOADS_DIR = path.join(UPLOADS_ROOT, 'order-proofs');
fs.mkdirSync(PRESCRIPTION_UPLOADS_DIR, { recursive: true });
fs.mkdirSync(ORDER_PROOF_UPLOADS_DIR, { recursive: true });

function makeImageUpload(dir) {
  return multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, dir),
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase();
        cb(null, crypto.randomBytes(16).toString('hex') + ext);
      },
    }),
    limits: { fileSize: 8 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const okTypes = ['image/jpeg', 'image/png', 'image/webp'];
      const okExts = ['.jpg', '.jpeg', '.png', '.webp'];
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (okTypes.includes(file.mimetype) && okExts.includes(ext)) return cb(null, true);
      cb(new Error('Only JPG, PNG or WebP images are allowed'));
    },
  });
}

const orderProofUpload = makeImageUpload(ORDER_PROOF_UPLOADS_DIR).single('proof');

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

// Create an order. Works for guests; if a valid token is sent the order is
// also linked to that user account. Prices are always taken from the
// database — prices sent by the client are ignored.
// The request is plain JSON, except for Vodafone Cash orders with a
// transfer screenshot attached, which arrive as multipart/form-data
// (items then travels as a JSON string field).
app.post('/api/orders', optionalAuth, (req, res) => {
  if ((req.headers['content-type'] || '').includes('multipart/form-data')) {
    orderProofUpload(req, res, (err) => {
      if (err) {
        const message = err.code === 'LIMIT_FILE_SIZE'
          ? 'The proof image must be at most 8MB'
          : err.message || 'Upload failed';
        return res.status(400).json({ error: message });
      }
      placeOrder(req, res);
    });
  } else {
    placeOrder(req, res);
  }
});

function placeOrder(req, res) {
  const body = req.body || {};
  const { name, customer_name, phone, address, email } = body;
  let items = body.items;
  if (typeof items === 'string') {
    try { items = JSON.parse(items); } catch { items = null; }
  }
  const customerName = name || customer_name;
  if (!customerName || !phone || !address) {
    return res.status(400).json({ error: 'Name, phone and address are required' });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Order must contain at least one item' });
  }

  // Payment: 'cod' (cash on delivery) or 'vodafone_cash' (manual wallet
  // transfer, verified by the admin in his own wallet — no gateway).
  // A Vodafone Cash order must name the wallet it was sent from.
  const paymentMethod = body.payment_method === 'vodafone_cash'
    ? 'vodafone_cash'
    : (body.payment_method ? String(body.payment_method) : 'cod');
  let payerNumber = '';
  let proofImage = '';
  if (paymentMethod === 'vodafone_cash') {
    payerNumber = String(body.payer_number || '').trim();
    if (!/^01[0125][0-9]{8}$/.test(payerNumber)) {
      if (req.file) { try { fs.unlinkSync(req.file.path); } catch { /* ignore */ } }
      return res.status(400).json({ error: 'A valid Egyptian mobile number is required as the Vodafone Cash sender number' });
    }
    proofImage = req.file ? req.file.filename : '';
  } else if (req.file) {
    // A proof screenshot on a non-Vodafone order is meaningless — drop it.
    try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
  }

  const getProduct = db.prepare('SELECT * FROM products WHERE id = ?');
  const snapshot = [];
  let subtotal = 0;
  for (const item of items) {
    const product = getProduct.get(item.id);
    if (!product) return res.status(400).json({ error: `Unknown product id: ${item.id}` });
    const quantity = Math.max(1, parseInt(item.quantity, 10) || 1);
    // Unit: 'box' (علبة, the default) or 'strip' (شريط) for medicines
    // sold by the strip. The unit price always comes from the database:
    // the box price, or the derived strip price.
    const unit = item.unit === 'strip' ? 'strip' : 'box';
    let unitPrice = effectivePrice(product);
    if (unit === 'strip') {
      unitPrice = stripPrice(product);
      if (unitPrice === null) {
        return res.status(400).json({ error: `${product.trade_name} is not sold by the strip` });
      }
    }
    subtotal += unitPrice * quantity;
    snapshot.push({
      id: product.id,
      trade_name: product.trade_name,
      unit,
      label: unit === 'strip' ? `${product.trade_name} — شريط` : product.trade_name,
      price_egp: unitPrice,
      quantity,
    });
  }
  const shipping = SHIPPING_FEE;
  const total = subtotal + shipping;

  const result = db
    .prepare(
      `INSERT INTO orders (user_id, customer_name, email, phone, address, items, subtotal, shipping, total, payment_method, payer_number, proof_image)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      req.user ? req.user.sub : null,
      String(customerName).trim(),
      email ? String(email).trim() : req.user ? req.user.email : '',
      String(phone).trim(),
      String(address).trim(),
      JSON.stringify(snapshot),
      subtotal,
      shipping,
      total,
      paymentMethod,
      payerNumber,
      proofImage
    );

  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json({ order: presentOrder(order) });
}

// The signed-in user's own orders.
app.get('/api/orders/mine', requireAuth, (req, res) => {
  const orders = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC')
    .all(req.user.sub);
  res.json(orders.map(presentOrder));
});

function presentOrder(order) {
  return { ...order, items: JSON.parse(order.items) };
}

// ---------------------------------------------------------------------------
// Prescription requests (رفع الروشتة) — public submit, admin-only images
// ---------------------------------------------------------------------------

// Uploaded prescription photos are stored under
// backend/uploads/prescriptions/ (see the upload plumbing above) and
// served only through the authenticated admin route below.
const UPLOADS_DIR = PRESCRIPTION_UPLOADS_DIR;
const prescriptionUpload = makeImageUpload(UPLOADS_DIR);

function presentPrescription(row) {
  if (!row) return row;
  let images = [];
  try { images = JSON.parse(row.images || '[]'); } catch { images = []; }
  // The AI reading is stored as JSON text; hand it to API consumers
  // already parsed (null when no reading has been posted yet).
  let reading = null;
  if (row.ai_reading) {
    try { reading = JSON.parse(row.ai_reading); } catch { reading = null; }
  }
  return { ...row, images, ai_reading: reading };
}

// Stream one uploaded prescription photo for a request row. Shared by
// the admin route and the AI-reader bot route — both are authenticated,
// just by different credentials; the files are never public static
// content (see the /backend/uploads block further down).
function streamPrescriptionImage(row, index, res) {
  const { images } = presentPrescription(row);
  const filename = images[Number(index)];
  if (!filename) return res.status(404).json({ error: 'Image not found' });
  const filePath = path.join(UPLOADS_DIR, path.basename(filename));
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Image file missing' });
  return res.sendFile(filePath);
}

// Catalog search shared by the AI-reader bot endpoint: matches the
// English and Arabic trade names and the company. (The products table
// carries no separate scientific-name column — scientific names are
// part of the trade names in this catalog.) Returns at most `limit`
// rows in the shape the reader needs to pick match product ids.
function searchProducts(q, limit = 10) {
  const like = `%${String(q || '').trim()}%`;
  if (like === '%%') return [];
  return db
    .prepare(
      `SELECT id, trade_name, trade_name_ar, company, price_egp, dosage_form, category, stock, strips_per_box, discount_percent
       FROM products
       WHERE trade_name LIKE ? OR trade_name_ar LIKE ? OR company LIKE ?
       ORDER BY id ASC LIMIT ?`
    )
    .all(like, like, like, limit)
    .map(presentProduct);
}

function removePrescriptionFiles(row) {
  const { images } = presentPrescription(row);
  for (const filename of images) {
    try { fs.unlinkSync(path.join(UPLOADS_DIR, path.basename(filename))); } catch { /* already gone */ }
  }
}

// Submit a prescription request. Works for guests — name + phone and at
// least one prescription photo are required. When the customer is
// logged in (a valid token rides along, decoded by optionalAuth before
// the upload runs), the request is linked to their account so it — and
// any order created from it — shows up in their account page.
app.post('/api/prescriptions', optionalAuth, (req, res) => {
  prescriptionUpload.array('images', 3)(req, res, (err) => {
    if (err) {
      const message = err.code === 'LIMIT_FILE_SIZE'
        ? 'Each image must be at most 8MB'
        : err.message || 'Upload failed';
      return res.status(400).json({ error: message });
    }
    const { name, phone, notes } = req.body || {};
    const files = req.files || [];
    if (!name || !String(name).trim() || !phone || !String(phone).trim()) {
      files.forEach(f => { try { fs.unlinkSync(f.path); } catch { /* ignore */ } });
      return res.status(400).json({ error: 'Name and phone are required' });
    }
    if (files.length === 0) {
      return res.status(400).json({ error: 'Please attach at least one prescription image' });
    }
    const userId = req.user && req.user.role === 'customer' ? req.user.sub : null;
    const result = db
      .prepare('INSERT INTO prescription_requests (user_id, customer_name, phone, notes, images) VALUES (?, ?, ?, ?, ?)')
      .run(
        userId,
        String(name).trim(),
        String(phone).trim(),
        notes ? String(notes).trim() : '',
        JSON.stringify(files.map(f => f.filename))
      );
    const row = db.prepare('SELECT * FROM prescription_requests WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json({ request: presentPrescription(row) });
  });
});

// The signed-in customer's own prescription requests, each with the
// order created from it (id + live status) when there is one — so the
// customer follows a prescription exactly like a normal order.
app.get('/api/prescriptions/mine', requireAuth, (req, res) => {
  const rows = db
    .prepare(
      `SELECT pr.id, pr.customer_name, pr.phone, pr.notes, pr.status, pr.ai_status,
              pr.created_at, pr.order_id, o.status AS order_status
       FROM prescription_requests pr
       LEFT JOIN orders o ON o.id = pr.order_id
       WHERE pr.user_id = ?
       ORDER BY pr.id DESC`
    )
    .all(req.user.sub);
  res.json(rows);
});

// ---------------------------------------------------------------------------
// Admin (requires an admin-role login)
// ---------------------------------------------------------------------------

const adminRouter = express.Router();
adminRouter.use(requireAuth, requireAdmin);

adminRouter.get('/orders', (req, res) => {
  const { status } = req.query;
  let sql = 'SELECT * FROM orders';
  const params = [];
  if (status) {
    sql += ' WHERE status = ?';
    params.push(status);
  }
  sql += ' ORDER BY id DESC';
  res.json(db.prepare(sql).all(...params).map(presentOrder));
});

const ORDER_STATUSES = ['pending', 'confirmed', 'preparing', 'shipped', 'delivered', 'cancelled'];
// Statuses an order passes through AFTER its stock has been deducted
// (deduction happens exactly once, at confirmation). Cancelling from one
// of these returns the items to stock; cancelling a still-pending order
// touches no stock, because nothing was ever taken out.
const STOCK_DEDUCTED_STATUSES = ['confirmed', 'preparing', 'shipped'];

adminRouter.patch('/orders/:id', (req, res) => {
  const { status } = req.body || {};
  if (!ORDER_STATUSES.includes(status)) {
    return res.status(400).json({ error: `Status must be one of: ${ORDER_STATUSES.join(', ')}` });
  }
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });

  // Aggregate the order per product, split by unit. Stock is denominated
  // in BOXES (fractional since strip sales exist): a box line consumes
  // its quantity in boxes, a strip line consumes quantity /
  // strips_per_box boxes. Lines from before strip ordering have no unit
  // and count as boxes.
  const boxQty = new Map();
  const stripQty = new Map();
  for (const item of JSON.parse(order.items)) {
    const quantity = Number(item.quantity) || 0;
    if (quantity <= 0) continue;
    if (item.unit === 'strip') stripQty.set(item.id, (stripQty.get(item.id) || 0) + quantity);
    else boxQty.set(item.id, (boxQty.get(item.id) || 0) + quantity);
  }
  const productIds = new Set([...boxQty.keys(), ...stripQty.keys()]);

  const getProduct = db.prepare('SELECT * FROM products WHERE id = ?');
  const decrementStock = db.prepare('UPDATE products SET stock = MAX(0, ROUND(stock - ?, 2)) WHERE id = ?');
  const restoreStock = db.prepare('UPDATE products SET stock = ROUND(stock + ?, 2) WHERE id = ?');

  // Boxes this order needs from one product (rounded to 2 decimals), or
  // null when its strip lines cannot be converted (product gone, or no
  // longer sold by the strip).
  function boxesNeeded(product, productId) {
    const boxes = boxQty.get(productId) || 0;
    const strips = stripQty.get(productId) || 0;
    if (strips === 0) return boxes;
    const perBox = Number(product && product.strips_per_box);
    if (!Number.isInteger(perBox) || perBox <= 0) return null;
    return Math.round((boxes + strips / perBox) * 100) / 100;
  }

  let failure = null;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (status === 'confirmed' && order.status === 'pending') {
      // Confirmation is the moment stock is actually taken. Check every
      // line first; if anything is short, the whole confirmation is
      // rejected — the order stays pending and stock is untouched.
      // Availability: whole boxes = floor(stock); strips =
      // floor(stock × strips_per_box); and the combined box requirement
      // of mixed lines must fit the stock as well.
      for (const productId of productIds) {
        const product = getProduct.get(productId);
        const needed = product ? boxesNeeded(product, productId) : null;
        const boxes = boxQty.get(productId) || 0;
        const strips = stripQty.get(productId) || 0;
        const perBox = Number(product && product.strips_per_box);
        if (
          !product || needed === null ||
          boxes > Math.floor(product.stock) ||
          (strips > 0 && strips > Math.floor(product.stock * perBox)) ||
          needed > product.stock + 1e-9
        ) {
          failure = `Not enough stock for ${product ? product.trade_name : productId}`;
          break;
        }
      }
      if (!failure) {
        for (const productId of productIds) {
          decrementStock.run(boxesNeeded(getProduct.get(productId), productId), productId);
        }
      }
    }
    if (!failure) {
      db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, req.params.id);
      if (status === 'cancelled' && STOCK_DEDUCTED_STATUSES.includes(order.status)) {
        for (const productId of productIds) {
          const needed = boxesNeeded(getProduct.get(productId), productId);
          // If the strip conversion is no longer possible, at least
          // return the whole-box part of the order.
          restoreStock.run(needed === null ? (boxQty.get(productId) || 0) : needed, productId);
        }
      }
    }
    db.exec(failure ? 'ROLLBACK' : 'COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
    console.error('[admin] Failed to update order status:', err);
    return res.status(500).json({ error: 'Could not update order' });
  }
  if (failure) return res.status(400).json({ error: failure });
  res.json({ order: presentOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id)) });
});

adminRouter.get('/messages', (req, res) => {
  res.json(db.prepare('SELECT * FROM messages ORDER BY id DESC').all());
});

// Stream an order's Vodafone Cash transfer screenshot. Admin-only, like
// the prescription photos — the file is not public static content.
adminRouter.get('/orders/:id/proof', (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  if (!order.proof_image) return res.status(404).json({ error: 'This order has no proof image' });
  const filePath = path.join(ORDER_PROOF_UPLOADS_DIR, path.basename(order.proof_image));
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Proof image file missing' });
  res.sendFile(filePath);
});

adminRouter.get('/reviews', (req, res) => {
  const reviews = db
    .prepare(
      `SELECT reviews.*, products.trade_name AS product_name
       FROM reviews LEFT JOIN products ON products.id = reviews.product_id
       ORDER BY reviews.id DESC LIMIT 500`
    )
    .all();
  res.json(reviews);
});

adminRouter.delete('/reviews/:id', (req, res) => {
  const result = db.prepare('DELETE FROM reviews WHERE id = ?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Review not found' });
  res.status(204).end();
});

// --- Prescription requests (الروشتات) ---
adminRouter.get('/prescriptions', (req, res) => {
  const rows = db.prepare('SELECT * FROM prescription_requests ORDER BY id DESC').all();
  res.json(rows.map(presentPrescription));
});

// Stream one uploaded prescription photo. Admin-only: the files are not
// reachable as static content (see the /backend/uploads block below).
adminRouter.get('/prescriptions/:id/image/:index', (req, res) => {
  const row = db.prepare('SELECT * FROM prescription_requests WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Prescription request not found' });
  streamPrescriptionImage(row, req.params.index, res);
});

// Phone comparison key for matching a guest prescription to an
// existing customer account: digits only, country prefix removed
// (+20 / 0020 / a leading 20), compared by the last 10 digits (an
// Egyptian mobile is 01xxxxxxxxx — the trailing 10 digits identify
// the line regardless of how the number was typed). Returns null for
// anything too short to be a mobile number.
function phoneKey(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('0020')) digits = digits.slice(4);
  else if (digits.startsWith('20') && digits.length > 10) digits = digits.slice(2);
  if (digits.length < 10) return null;
  return digits.slice(-10);
}

// Whose account an order created from a prescription belongs to: the
// account the request was submitted from when there is one; otherwise
// an existing customer account whose saved phone matches the
// prescription's phone; otherwise null (a plain guest order).
function prescriptionOwnerId(row) {
  if (row.user_id) return row.user_id;
  const target = phoneKey(row.phone);
  if (!target) return null;
  const customers = db.prepare("SELECT id, phone FROM users WHERE role = 'customer'").all();
  const match = customers.find(u => phoneKey(u.phone) === target);
  return match ? match.id : null;
}

// Turn the admin-confirmed lines of a prescription's AI reading into a
// regular order. The admin page sends the lines he confirmed —
// [{ product_id, quantity }] — after reviewing (and possibly fixing)
// the reader's matches. Prices are taken from the database, exactly
// like a storefront order; the order is a normal cash-on-delivery
// 'pending' order in the customer's name, linked to the customer's
// account whenever one can be identified (see prescriptionOwnerId) so
// it appears in their My Orders and flows through the usual statuses;
// the prescription request is marked handled and remembers the order.
// (Prescription requests carry no delivery address, so the order's
// address says so — the admin collects it from the customer when he
// calls to confirm.)
adminRouter.post('/prescriptions/:id/create-order', (req, res) => {
  const row = db.prepare('SELECT * FROM prescription_requests WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Prescription request not found' });
  const lines = req.body && req.body.lines;
  if (!Array.isArray(lines) || lines.length === 0) {
    return res.status(400).json({ error: 'Select at least one confirmed product line to create an order' });
  }
  const getProduct = db.prepare('SELECT * FROM products WHERE id = ?');
  const snapshot = [];
  let subtotal = 0;
  for (const line of lines) {
    const product = getProduct.get(line && line.product_id);
    if (!product) {
      return res.status(400).json({ error: `Unknown product id: ${line && line.product_id}` });
    }
    const quantity = Math.max(1, parseInt(line.quantity, 10) || 1);
    const unitPrice = effectivePrice(product);
    subtotal += unitPrice * quantity;
    snapshot.push({
      id: product.id,
      trade_name: product.trade_name,
      unit: 'box',
      label: product.trade_name,
      price_egp: unitPrice,
      quantity,
    });
  }
  const shipping = SHIPPING_FEE;
  const result = db
    .prepare(
      `INSERT INTO orders (user_id, customer_name, email, phone, address, items, subtotal, shipping, total, payment_method, payer_number, proof_image)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      prescriptionOwnerId(row),
      row.customer_name,
      '',
      row.phone,
      'من روشتة — العنوان يُطلب من العميل عند التأكيد',
      JSON.stringify(snapshot),
      subtotal,
      shipping,
      subtotal + shipping,
      'cod',
      '',
      ''
    );
  db.prepare("UPDATE prescription_requests SET status = 'handled', order_id = ? WHERE id = ?")
    .run(result.lastInsertRowid, row.id);
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json({ order: presentOrder(order) });
});

adminRouter.patch('/prescriptions/:id', (req, res) => {
  const { status } = req.body || {};
  if (!['new', 'handled'].includes(status)) {
    return res.status(400).json({ error: "Status must be 'new' or 'handled'" });
  }
  const result = db.prepare('UPDATE prescription_requests SET status = ? WHERE id = ?').run(status, req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Prescription request not found' });
  res.json({ request: presentPrescription(db.prepare('SELECT * FROM prescription_requests WHERE id = ?').get(req.params.id)) });
});

adminRouter.delete('/prescriptions/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM prescription_requests WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Prescription request not found' });
  db.prepare('DELETE FROM prescription_requests WHERE id = ?').run(req.params.id);
  removePrescriptionFiles(row);
  res.status(204).end();
});

adminRouter.get('/products', (req, res) => {
  res.json(db.prepare('SELECT * FROM products ORDER BY id ASC').all().map(presentProduct));
});

// Stock (الرصيد) is denominated in boxes and may be fractional (strip
// sales leave fractions of a box), so it must be a non-negative number
// with up to 2 decimals. Returns the parsed value, or null when the
// input is invalid.
function parseStock(value) {
  if (typeof value === 'string' && value.trim() === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

// strips_per_box (عدد الشرايط في العلبة): a positive integer, or null
// when the product is box-only. Returns { value } on success (value may
// be null) or null when the input is invalid.
function parseStripsPerBox(value) {
  if (value === undefined || value === null || value === '' || value === 0 || value === '0') {
    return { value: null };
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return null;
  return { value: n };
}

// discount_percent (نسبة الخصم): an integer 0–90. Returns the parsed
// value, or null when the input is invalid.
function parseDiscountPercent(value) {
  if (value === undefined || value === null || value === '') return 0;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 90) return null;
  return n;
}

adminRouter.post('/products', (req, res) => {
  const { trade_name, trade_name_ar, company, price_egp, dosage_form, category, image, stock, strips_per_box, discount_percent } = req.body || {};
  if (!trade_name || price_egp === undefined) {
    return res.status(400).json({ error: 'trade_name and price_egp are required' });
  }
  let stockValue = 0;
  if (stock !== undefined && stock !== null) {
    stockValue = parseStock(stock);
    if (stockValue === null) {
      return res.status(400).json({ error: 'stock must be a non-negative number' });
    }
  }
  const strips = parseStripsPerBox(strips_per_box);
  if (strips === null) {
    return res.status(400).json({ error: 'strips_per_box must be a positive whole number' });
  }
  const discount = parseDiscountPercent(discount_percent);
  if (discount === null) {
    return res.status(400).json({ error: 'discount_percent must be a whole number between 0 and 90' });
  }
  const result = db
    .prepare(
      'INSERT INTO products (trade_name, trade_name_ar, company, price_egp, dosage_form, category, image, stock, strips_per_box, discount_percent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      String(trade_name).trim(),
      trade_name_ar || '',
      company || '',
      Number(price_egp) || 0,
      dosage_form || '',
      category || '',
      image || '',
      stockValue,
      strips.value,
      discount
    );
  res.status(201).json(presentProduct(db.prepare('SELECT * FROM products WHERE id = ?').get(result.lastInsertRowid)));
});

adminRouter.put('/products/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Product not found' });
  const body = req.body || {};
  if (body.stock !== undefined && body.stock !== null && parseStock(body.stock) === null) {
    return res.status(400).json({ error: 'stock must be a non-negative number' });
  }
  let stripsValue = existing.strips_per_box;
  if (body.strips_per_box !== undefined) {
    const strips = parseStripsPerBox(body.strips_per_box);
    if (strips === null) {
      return res.status(400).json({ error: 'strips_per_box must be a positive whole number' });
    }
    stripsValue = strips.value;
  }
  let discountValue = existing.discount_percent || 0;
  if (body.discount_percent !== undefined) {
    const discount = parseDiscountPercent(body.discount_percent);
    if (discount === null) {
      return res.status(400).json({ error: 'discount_percent must be a whole number between 0 and 90' });
    }
    discountValue = discount;
  }
  const merged = { ...existing, ...body };
  db.prepare(
    'UPDATE products SET trade_name = ?, trade_name_ar = ?, company = ?, price_egp = ?, dosage_form = ?, category = ?, image = ?, stock = ?, strips_per_box = ?, discount_percent = ? WHERE id = ?'
  ).run(
    String(merged.trade_name).trim(),
    merged.trade_name_ar || '',
    merged.company || '',
    Number(merged.price_egp) || 0,
    merged.dosage_form || '',
    merged.category || '',
    merged.image || '',
    parseStock(merged.stock) ?? 0,
    stripsValue,
    discountValue,
    req.params.id
  );
  res.json(presentProduct(db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id)));
});

adminRouter.delete('/products/:id', (req, res) => {
  const result = db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Product not found' });
  res.status(204).end();
});

app.use('/api/admin', adminRouter);

// ---------------------------------------------------------------------------
// AI prescription reader (bot) — an EXTERNAL reader (Muse) polls these
// endpoints, reads the uploaded prescription photos itself and posts
// the reading back. This server never calls any AI API. The endpoints
// exist only when AI_BOT_TOKEN is set in the environment; without it
// they answer 404, exactly as if they were not there.
// ---------------------------------------------------------------------------

function requireBot(req, res, next) {
  const expected = (process.env.AI_BOT_TOKEN || '').trim();
  if (!expected) return res.status(404).json({ error: 'Not found' });
  const provided = String(req.get('X-Bot-Token') || '');
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'Invalid bot token' });
  }
  next();
}

const botRouter = express.Router();
botRouter.use(requireBot);

// Prescription requests still waiting for an AI reading, oldest first.
botRouter.get('/prescriptions/pending', (req, res) => {
  const rows = db
    .prepare("SELECT * FROM prescription_requests WHERE ai_status = 'pending' ORDER BY id ASC")
    .all();
  res.json(rows.map(presentPrescription));
});

// Stream one of a pending request's photos for the reader.
botRouter.get('/prescriptions/:id/image/:index', (req, res) => {
  const row = db.prepare('SELECT * FROM prescription_requests WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Prescription request not found' });
  streamPrescriptionImage(row, req.params.index, res);
});

// Post the reading back. Body is either a reading:
//   { items: [{ raw, name, strength, form, quantity, notes,
//               match: { product_id, confidence } }], summary }
// or a failure report: { failed: true, reason }.
// Validation is deliberately loose — items must be an array; everything
// else is stored as given for the admin to review.
botRouter.post('/prescriptions/:id/reading', (req, res) => {
  const row = db.prepare('SELECT * FROM prescription_requests WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Prescription request not found' });
  const body = req.body || {};
  if (body.failed === true) {
    const failure = { failed: true, reason: body.reason ? String(body.reason) : '' };
    db.prepare(
      "UPDATE prescription_requests SET ai_status = 'failed', ai_reading = ?, ai_read_at = datetime('now') WHERE id = ?"
    ).run(JSON.stringify(failure), row.id);
    return res.json({ request: presentPrescription(db.prepare('SELECT * FROM prescription_requests WHERE id = ?').get(row.id)) });
  }
  if (!Array.isArray(body.items)) {
    return res.status(400).json({ error: 'Reading must include an items array (or { failed: true, reason })' });
  }
  const reading = { items: body.items, summary: body.summary ?? null };
  db.prepare(
    "UPDATE prescription_requests SET ai_status = 'done', ai_reading = ?, ai_read_at = datetime('now') WHERE id = ?"
  ).run(JSON.stringify(reading), row.id);
  res.json({ request: presentPrescription(db.prepare('SELECT * FROM prescription_requests WHERE id = ?').get(row.id)) });
});

// Catalog search so the reader can pick match product ids.
botRouter.get('/products/search', (req, res) => {
  res.json(searchProducts(req.query.q, 10));
});

// Activity feed for the external watcher: every order and prescription
// request created strictly after `since` (ISO-8601), oldest first, so
// the watcher can notify the admin the moment something new arrives.
// A missing or unparseable `since` falls back to the last 15 minutes —
// the feed never dumps the whole history. The watcher should persist
// `server_time` from each response and pass it back as the next
// `since`. (created_at columns are SQLite datetime('now') strings —
// UTC 'YYYY-MM-DD HH:MM:SS' — so the comparison happens in that
// format; the values are returned as stored.)
botRouter.get('/activity', (req, res) => {
  const parsed = Date.parse(String(req.query.since || ''));
  const sinceMs = Number.isNaN(parsed) ? Date.now() - 15 * 60 * 1000 : parsed;
  const since = new Date(sinceMs).toISOString().slice(0, 19).replace('T', ' ');

  const orders = db
    .prepare('SELECT * FROM orders WHERE created_at > ? ORDER BY created_at ASC, id ASC')
    .all(since)
    .map((order) => {
      let items = [];
      try { items = JSON.parse(order.items); } catch { items = []; }
      return {
        id: order.id,
        customer_name: order.customer_name,
        phone: order.phone,
        total_egp: order.total,
        payment_method: order.payment_method,
        items_count: items.reduce((sum, it) => sum + (parseInt(it.quantity, 10) || 1), 0),
        status: order.status,
        created_at: order.created_at,
      };
    });

  const prescriptions = db
    .prepare('SELECT * FROM prescription_requests WHERE created_at > ? ORDER BY created_at ASC, id ASC')
    .all(since)
    .map((row) => {
      let images = [];
      try { images = JSON.parse(row.images || '[]'); } catch { images = []; }
      return {
        id: row.id,
        customer_name: row.customer_name,
        phone: row.phone,
        images_count: images.length,
        created_at: row.created_at,
      };
    });

  res.json({ orders, prescriptions, server_time: new Date().toISOString() });
});

app.use('/api/bot', botRouter);

// ---------------------------------------------------------------------------
// Static files: admin page + the website itself (repo root)
// ---------------------------------------------------------------------------

app.use('/admin', express.static(path.join(__dirname, 'public'), { index: 'admin.html' }));
// Uploaded prescription photos must never be served as public static
// files (the repo root served below contains backend/). They are only
// reachable through the admin-authenticated API route above.
app.use('/backend/uploads', (_req, res) => res.status(404).json({ error: 'Not found' }));
app.use(express.static(path.join(__dirname, '..')));

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// ---------------------------------------------------------------------------
// Seed admin user from env (ADMIN_EMAIL / ADMIN_PASSWORD) on first start
// ---------------------------------------------------------------------------

async function seedAdmin() {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';
  if (!email || !password) {
    console.warn('[admin] ADMIN_EMAIL/ADMIN_PASSWORD not set — no admin user seeded. See backend/.env.example');
    return;
  }
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) return;
  const passwordHash = await hashPassword(password);
  db.prepare('INSERT INTO users (name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?)')
    .run('Admin', email, '', passwordHash, 'admin');
  console.log(`[admin] Seeded admin user: ${email}`);
}

seedAdmin().then(() => {
  app.listen(PORT, () => {
    console.log(`Pharmacy backend running at http://localhost:${PORT}`);
    console.log(`Admin page: http://localhost:${PORT}/admin`);
  });
});
