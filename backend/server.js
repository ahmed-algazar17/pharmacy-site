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
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// ---------------------------------------------------------------------------
// Products (public)
// ---------------------------------------------------------------------------

app.get('/api/products', (req, res) => {
  const { category, search } = req.query;
  let sql = 'SELECT * FROM products WHERE 1=1';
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
  res.json(db.prepare(sql).all(...params));
});

app.get('/api/products/:id', (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  res.json(product);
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
// Orders
// ---------------------------------------------------------------------------

// Create an order. Works for guests; if a valid token is sent the order is
// also linked to that user account. Prices are always taken from the
// database — prices sent by the client are ignored.
app.post('/api/orders', optionalAuth, (req, res) => {
  const { name, customer_name, phone, address, email, payment_method, items } = req.body || {};
  const customerName = name || customer_name;
  if (!customerName || !phone || !address) {
    return res.status(400).json({ error: 'Name, phone and address are required' });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Order must contain at least one item' });
  }

  const getProduct = db.prepare('SELECT * FROM products WHERE id = ?');
  const snapshot = [];
  let subtotal = 0;
  for (const item of items) {
    const product = getProduct.get(item.id);
    if (!product) return res.status(400).json({ error: `Unknown product id: ${item.id}` });
    const quantity = Math.max(1, parseInt(item.quantity, 10) || 1);
    subtotal += product.price_egp * quantity;
    snapshot.push({
      id: product.id,
      trade_name: product.trade_name,
      price_egp: product.price_egp,
      quantity,
    });
  }
  const shipping = SHIPPING_FEE;
  const total = subtotal + shipping;

  const result = db
    .prepare(
      `INSERT INTO orders (user_id, customer_name, email, phone, address, items, subtotal, shipping, total, payment_method)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
      payment_method ? String(payment_method) : 'cash'
    );

  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json({ order: presentOrder(order) });
});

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
adminRouter.patch('/orders/:id', (req, res) => {
  const { status } = req.body || {};
  if (!ORDER_STATUSES.includes(status)) {
    return res.status(400).json({ error: `Status must be one of: ${ORDER_STATUSES.join(', ')}` });
  }
  const result = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Order not found' });
  res.json({ order: presentOrder(db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id)) });
});

adminRouter.get('/messages', (req, res) => {
  res.json(db.prepare('SELECT * FROM messages ORDER BY id DESC').all());
});

adminRouter.get('/products', (req, res) => {
  res.json(db.prepare('SELECT * FROM products ORDER BY id ASC').all());
});

// Stock (الرصيد) must be a non-negative integer when provided.
// Returns the parsed value, or null when the input is invalid.
function parseStock(value) {
  if (typeof value === 'string' && value.trim() === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) return null;
  return n;
}

adminRouter.post('/products', (req, res) => {
  const { trade_name, trade_name_ar, company, price_egp, dosage_form, category, image, stock } = req.body || {};
  if (!trade_name || price_egp === undefined) {
    return res.status(400).json({ error: 'trade_name and price_egp are required' });
  }
  let stockValue = 0;
  if (stock !== undefined && stock !== null) {
    stockValue = parseStock(stock);
    if (stockValue === null) {
      return res.status(400).json({ error: 'stock must be a non-negative integer' });
    }
  }
  const result = db
    .prepare(
      'INSERT INTO products (trade_name, trade_name_ar, company, price_egp, dosage_form, category, image, stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      String(trade_name).trim(),
      trade_name_ar || '',
      company || '',
      Number(price_egp) || 0,
      dosage_form || '',
      category || '',
      image || '',
      stockValue
    );
  res.status(201).json(db.prepare('SELECT * FROM products WHERE id = ?').get(result.lastInsertRowid));
});

adminRouter.put('/products/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Product not found' });
  const body = req.body || {};
  if (body.stock !== undefined && body.stock !== null && parseStock(body.stock) === null) {
    return res.status(400).json({ error: 'stock must be a non-negative integer' });
  }
  const merged = { ...existing, ...body };
  db.prepare(
    'UPDATE products SET trade_name = ?, trade_name_ar = ?, company = ?, price_egp = ?, dosage_form = ?, category = ?, image = ?, stock = ? WHERE id = ?'
  ).run(
    String(merged.trade_name).trim(),
    merged.trade_name_ar || '',
    merged.company || '',
    Number(merged.price_egp) || 0,
    merged.dosage_form || '',
    merged.category || '',
    merged.image || '',
    parseStock(merged.stock) ?? 0,
    req.params.id
  );
  res.json(db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id));
});

adminRouter.delete('/products/:id', (req, res) => {
  const result = db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Product not found' });
  res.status(204).end();
});

app.use('/api/admin', adminRouter);

// ---------------------------------------------------------------------------
// Static files: admin page + the website itself (repo root)
// ---------------------------------------------------------------------------

app.use('/admin', express.static(path.join(__dirname, 'public'), { index: 'admin.html' }));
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
