// Ultron — Mini-SAP (standalone, Node >= 18)
// One deployment = one business. Data safety order: hosted Postgres when
// DATABASE_URL is set (table ultron_state, one JSONB row); otherwise a JSON
// file (DATA_FILE) with atomic writes, a .bak copy and daily snapshots in
// backups/. FAIL CLOSED: data that exists but fails to load/validate is
// never overwritten and never replaced with sample data — the server shows
// a maintenance page (503) and no login is possible until it is restored.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const INDEX = path.join(__dirname, 'public', 'index.html');

const sha = (s) => crypto.createHash('sha256').update('ultron:' + s).digest('hex');
const id = () => crypto.randomUUID();
const TZ = process.env.BUSINESS_TZ || 'Asia/Kolkata';
const todayStr = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const addDays = (dateStr, n) => { const d = new Date(dateStr + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return todayStr(d); };
const money = (n) => Math.round(Number(n) || 0);
// PINs: scrypt+salt for real shops; legacy sha256 only to verify old/demo PINs.
const hashPin = (pin) => { const salt = crypto.randomBytes(16).toString('hex');
  return 'scrypt$' + salt + '$' + crypto.scryptSync(String(pin), salt, 32).toString('hex'); };
function verifyPin(pin, stored) {
  if (!stored) return false;
  if (stored.startsWith('scrypt$')) { const [, salt, h] = stored.split('$');
    const got = crypto.scryptSync(String(pin), salt, 32);
    return crypto.timingSafeEqual(got, Buffer.from(h, 'hex')); }
  return sha(String(pin)) === stored; // legacy / demo sample
}
const WEAK_PINS = new Set(['123456','654321','111111','222222','333333','444444','555555','666666','777777','888888','999999','000000','121212','123123','112233','102030']);
const validRealPin = (pin) => /^\d{6}$/.test(String(pin || '')) && !WEAK_PINS.has(String(pin));
const PIN_ERR = 'PIN must be exactly 6 digits and not a simple sequence (like 123456) or repeat (like 111111).';

// ---------- seed sample business ----------
// Ported from the Muse Trial Dashboard Pro tutorial sample: same 10 items
// (units/categories/prices/costs/stock/reorder), same deterministic 14-day
// entry generator, channels, outlets and staff names.
const SAMPLE_ITEMS = [
  { name: 'Butter Chicken', category: 'Main Course', price: 340, cost: 170, stock: 18, reorder: 10, unit: 'plate', baseQty: 18 },
  { name: 'Hyderabadi Biryani', category: 'Main Course', price: 280, cost: 130, stock: 24, reorder: 12, unit: 'plate', baseQty: 22 },
  { name: 'Paneer Tikka', category: 'Starter', price: 260, cost: 120, stock: 6, reorder: 10, unit: 'plate', baseQty: 12 },
  { name: 'Masala Dosa', category: 'Breakfast', price: 140, cost: 55, stock: 40, reorder: 15, unit: 'plate', baseQty: 35 },
  { name: 'Garlic Naan', category: 'Bread', price: 60, cost: 22, stock: 55, reorder: 20, unit: 'pc', baseQty: 40 },
  { name: 'Cold Coffee', category: 'Beverage', price: 180, cost: 70, stock: 9, reorder: 12, unit: 'glass', baseQty: 14 },
  { name: 'Filter Coffee', category: 'Beverage', price: 60, cost: 25, stock: 80, reorder: 25, unit: 'cup', baseQty: 30 },
  { name: 'Gulab Jamun (2 pc)', category: 'Dessert', price: 90, cost: 40, stock: 14, reorder: 8, unit: 'plate', baseQty: 10 },
  { name: 'Mint Cooler', category: 'Beverage', price: 120, cost: 45, stock: 3, reorder: 10, unit: 'glass', baseQty: 3 },
  { name: 'Seasonal Soup', category: 'Starter', price: 160, cost: 75, stock: 20, reorder: 5, unit: 'bowl', baseQty: 0 },
];
function seed() {
  const items = SAMPLE_ITEMS.map(({ baseQty, ...i }) => ({ id: id(), ...i }));
  const byName = Object.fromEntries(items.map(i => [i.name, i]));
  const entries = [];
  let rng = 987654321;
  const rand = () => { rng = (rng * 1103515245 + 12345) % 2147483648; return rng / 2147483648; };
  const dayFactors = [0.9, 1.02, 0.86, 0.95, 1.12, 1.05, 0.98, 0.84, 0.92, 1.16, 1.04, 0.96, 1.1, 1.0];
  const payments = ['UPI', 'UPI', 'Cash', 'UPI', 'Card', 'Cash'];
  const channels = ['Dine-in', 'Dine-in', 'Takeaway', 'Zomato', 'Swiggy'];
  const staffNames = ['Arjun Mehta', 'Priya Nair'];
  const t = todayStr();
  let counter = 0;
  const push = (e) => { counter += 1; entries.push({ id: id(), clientId: `sample-${counter}`, billId: id(), ts: Date.parse(e.date + 'T10:00:00Z'), outlet: 'Spice Route Cafe', channel: '', note: '', ...e }); };
  for (let offset = 13; offset >= 0; offset--) {
    const date = addDays(t, -offset);
    const factor = dayFactors[13 - offset] ?? 1;
    for (const item of SAMPLE_ITEMS) {
      if (item.baseQty === 0) continue;
      let remaining = Math.max(1, Math.round(item.baseQty * factor * (0.9 + rand() * 0.2)));
      while (remaining > 0) {
        const qty = Math.min(remaining, 1 + Math.floor(rand() * 3));
        remaining -= qty;
        push({ type: 'sale', date, itemId: byName[item.name].id, itemName: item.name, category: item.category, qty,
          amount: qty * item.price, costAmount: qty * item.cost,
          payment: payments[Math.floor(rand() * payments.length)],
          channel: channels[Math.floor(rand() * channels.length)],
          staff: staffNames[Math.floor(rand() * staffNames.length)] });
      }
    }
    const expenses = [
      ['Vegetables & Dairy', 1400 + Math.round(rand() * 700)],
      ['Packaging', 350 + Math.round(rand() * 300)],
      offset % 2 === 0 ? ['Gas / Fuel', 900 + Math.round(rand() * 400)] : ['Transport', 400 + Math.round(rand() * 250)],
    ];
    if (offset === 3) expenses.push(['Staff Salary Advance', 6000]);
    if (offset === 0) expenses.push(['Electricity', 1850]);
    for (const [category, amount] of expenses)
      push({ type: 'expense', date, itemId: null, itemName: '', category, qty: 0, amount, costAmount: 0,
        payment: category.includes('Salary') ? 'Cash' : 'UPI', staff: 'Owner' });
  }
  for (const [name, qty, daysAgo] of [['Paneer Tikka', 20, 2], ['Cold Coffee', 24, 1], ['Butter Chicken', 30, 1]]) {
    const item = byName[name];
    push({ type: 'stock_in', date: addDays(t, -daysAgo), itemId: item.id, itemName: name, category: 'Purchase', qty,
      amount: qty * item.cost, costAmount: qty * item.cost, payment: '—', staff: 'Priya Nair', note: 'Supplier delivery' });
  }
  return {
    business: { name: 'Spice Route Cafe', type: 'Restaurant / Cafe', ownerName: 'Owner', sample: true, trialStart: t, lastDayClose: '' },
    pins: { owner: sha(process.env.OWNER_PIN || '1234'), staff: [{ name: 'Arjun Mehta', pin: sha(process.env.STAFF_PIN_1 || '1111') }, { name: 'Priya Nair', pin: sha(process.env.STAFF_PIN_2 || '2222') }] },
    items, entries, audit: [], closedDays: [],
  };
}

// ---------- persistence (1. data safety) ----------
let state = null;
let storageMode = process.env.DATABASE_URL ? 'postgres' : 'json';
let maintenance = null; // {reason} when existing data failed to load: fail closed
let activeDataFile = DATA_FILE;
let pgPool = null, pgSaveQueue = Promise.resolve();

function validState(x) {
  return x && typeof x === 'object' && x.business && typeof x.business === 'object'
    && x.pins && typeof x.pins.owner === 'string' && Array.isArray(x.pins.staff)
    && Array.isArray(x.items) && Array.isArray(x.entries);
}
function normalise() {
  if (!Array.isArray(state.audit)) state.audit = [];
  if (!Array.isArray(state.closedDays)) state.closedDays = state.business.lastDayClose ? [state.business.lastDayClose] : [];
  // Quantities/money are numbers, never strings: a stored "18" stock plus a
  // "5" quantity must be 23, not "185". Coerce on load/restore/save.
  for (const i of state.items) for (const k of ['price', 'cost', 'stock', 'reorder']) i[k] = Number(i[k]) || 0;
  for (const e of state.entries) for (const k of ['qty', 'amount', 'costAmount']) e[k] = Number(e[k]) || 0;
}
function dailySnapshot() {
  // One snapshot per day beside the data file; keep last 14. Best-effort.
  try {
    const dir = path.join(path.dirname(activeDataFile), 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `ultron-${todayStr()}.json`);
    if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify(state, null, 2));
    const old = fs.readdirSync(dir).filter(n => n.startsWith('ultron-')).sort();
    for (const n of old.slice(0, Math.max(0, old.length - 14))) fs.unlinkSync(path.join(dir, n));
  } catch (e) { console.error('daily snapshot failed:', e.message); }
}
async function save() {
  if (maintenance || !state) throw new Error('maintenance: refusing to save over unloadable data');
  normalise();
  if (storageMode === 'postgres') {
    const snapshot = JSON.stringify(state);
    pgSaveQueue = pgSaveQueue.then(() => pgPool.query(
      'INSERT INTO ultron_state(id,data,updated_at) VALUES(1,$1::jsonb,now()) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data, updated_at=now()',
      [snapshot]));
    await pgSaveQueue;
    return;
  }
  fs.mkdirSync(path.dirname(activeDataFile), { recursive: true });
  // Keep the previous good file as .bak before replacing it.
  try { if (fs.existsSync(activeDataFile)) fs.copyFileSync(activeDataFile, activeDataFile + '.bak'); } catch {}
  const tmp = activeDataFile + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  fs.writeSync(fd, JSON.stringify(state, null, 2)); fs.fsyncSync(fd); fs.closeSync(fd);
  fs.renameSync(tmp, activeDataFile);
  dailySnapshot();
}
async function load() {
  if (storageMode === 'postgres') {
    const { default: pg } = await import('pg');
    pgPool = new pg.Pool({ connectionString: process.env.DATABASE_URL,
      ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false } });
    await pgPool.query('CREATE TABLE IF NOT EXISTS ultron_state(id int PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())');
    const r = await pgPool.query('SELECT data FROM ultron_state WHERE id=1');
    if (!r.rows.length) { state = seed(); normalise(); await save(); return; } // first boot only
    if (!validState(r.rows[0].data)) {
      // Existing row is damaged: fail closed. Never overwrite it with sample.
      maintenance = { reason: 'stored data failed validation' };
      console.error('POSTGRES STATE FAILED VALIDATION. Maintenance mode: no login, no sample fallback, row untouched. Restore from backup, then restart.');
      return;
    }
    state = r.rows[0].data;
  } else if (fs.existsSync(DATA_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (!validState(parsed)) throw new Error('invalid state shape');
      state = parsed;
    } catch (e) {
      // Damaged data file: fail closed. Preserve it untouched, show a
      // maintenance page, and never fall back to sample data / demo PINs.
      maintenance = { reason: 'data file failed to load' };
      console.error(`DATA FILE FAILED TO LOAD (${e.message}). Maintenance mode: preserved untouched at ${DATA_FILE}; no login, no sample fallback. Restore from backups/ or .bak, then restart.`);
      return;
    }
  } else { state = seed(); normalise(); await save(); return; } // first boot only
  normalise();
  // Old simplified sample (no units / old menu) -> ported Muse sample.
  // Only the labelled tutorial sample is replaced; real data is never touched.
  if (state.business?.sample && !state.items?.some(i => i.unit)) {
    const pins = state.pins;
    state = seed(); normalise();
    if (pins) state.pins = pins;
    await save();
  }
  if (storageMode === 'json') dailySnapshot();
}

// ---------- audit + day lock (4. trust) ----------
function audit(who, action, detail) {
  normalise();
  state.audit.push({ id: id(), ts: Date.now(), date: todayStr(), actor: who?.name || 'system',
    role: who?.role || 'system', action, detail: String(detail || '').slice(0, 300) });
  if (state.audit.length > 5000) state.audit = state.audit.slice(-5000);
}
const isClosed = (date) => (state.closedDays || []).includes(date);

// ---------- analytics ----------
const salesOn = (date) => state.entries.filter(e => e.type === 'sale' && e.date === date);
const sum = (rows, f) => rows.reduce((a, r) => a + (Number(f(r)) || 0), 0);
function refDate() {
  const t = todayStr();
  if (salesOn(t).length) return t;
  const dates = state.entries.filter(e => e.type === 'sale').map(e => e.date).sort();
  return dates[dates.length - 1] || t;
}
function breakdown(ref, base, key) {
  const map = new Map();
  for (const e of salesOn(ref)) map.set(e[key] || '—', (map.get(e[key] || '—') || 0) + e.amount);
  for (const e of salesOn(base)) map.set(e[key] || '—', (map.get(e[key] || '—') || 0) - e.amount);
  return [...map.entries()].map(([name, change]) => ({ name, change: money(change) })).sort((a, b) => a.change - b.change);
}
function autopsy() {
  const ref = refDate();
  const out = { refDate: ref, today: money(sum(salesOn(ref), e => e.amount)), comparisons: {} };
  for (const [label, base] of [['yesterday', addDays(ref, -1)], ['lastWeek', addDays(ref, -7)]]) {
    const baseTotal = money(sum(salesOn(base), e => e.amount));
    const change = out.today - baseTotal;
    const dims = {};
    for (const [dim, key] of [['item', 'itemName'], ['outlet', 'outlet'], ['channel', 'channel'], ['category', 'category'], ['payment', 'payment'], ['staff', 'staff']])
      dims[dim] = breakdown(ref, base, key);
    const leaks = dims.item.filter(d => d.change < 0);
    const biggest = leaks[0] || null;
    out.comparisons[label] = {
      baseDate: base, baseTotal, change, dims,
      biggestLeak: biggest,
      counterfactual: biggest ? out.today - biggest.change : out.today,
      recoveryMoves: leaks.slice(0, 3).map(d => ({ name: d.name, opportunity: -d.change })),
    };
  }
  return out;
}
function publicProof() {
  if (!state.business.sample) return null;
  const ref = refDate(), rows = salesOn(ref);
  const sales = money(sum(rows, e => e.amount));
  const profit = sales - money(sum(rows, e => e.costAmount)) - money(sum(state.entries.filter(e => e.type === 'expense' && e.date === ref), e => e.amount));
  const leak = breakdown(ref, addDays(ref, -1), 'itemName').find(d => d.change < 0) || null;
  return { refDate: ref, date: ref, sales, profit, orders: rows.length,
    biggestLeak: leak, leakName: leak?.name || '', leakAmount: leak?.change || 0,
    counterfactualSales: leak ? sales - leak.change : sales };
}

// ---------- WhatsApp day summary (6. owner value) ----------
function daySummaryText(date = refDate()) {
  const rows = state.entries.filter(e => e.date === date);
  const sr = rows.filter(e => e.type === 'sale');
  const sales = money(sum(sr, e => e.amount)), cogs = money(sum(sr, e => e.costAmount));
  const expenses = money(sum(rows.filter(e => e.type === 'expense'), e => e.amount));
  const profit = sales - cogs - expenses;
  const bills = new Set(sr.map(e => e.billId || e.id)).size;
  const pay = {}; for (const e of sr) pay[e.payment || '—'] = (pay[e.payment || '—'] || 0) + e.amount;
  const yRows = state.entries.filter(e => e.date === addDays(date, -1) && e.type === 'sale');
  const ySales = money(sum(yRows, e => e.amount));
  const pct = ySales ? ` (${sales >= ySales ? '+' : ''}${((sales - ySales) / ySales * 100).toFixed(1)}% vs yesterday)` : '';
  const byItem = {}; for (const e of sr) byItem[e.itemName] = (byItem[e.itemName] || 0) + e.amount;
  const top = Object.entries(byItem).sort((a, b) => b[1] - a[1])[0];
  const low = state.items.filter(i => i.stock <= i.reorder)
    .map(i => ({ i, buy: Math.max(1, Math.ceil(i.reorder * 2 - i.stock)) }));
  const inr = (n) => '₹' + Math.round(n).toLocaleString('en-IN');
  const lines = [`⚡ *Ultron Day-Close — ${state.business.name}*${state.business.sample ? ' (sample)' : ''}`,
    date + (isClosed(date) ? ' · day closed & locked' : ''),
    `Sales: *${inr(sales)}*${pct} · ${bills} bills · avg ${inr(bills ? sales / bills : 0)}`,
    Object.entries(pay).map(([k, v]) => `${k} ${inr(v)}`).join(' · ') || 'No sales yet',
    `Expenses: ${inr(expenses)} · Item cost: ${inr(cogs)}`,
    `*Profit: ${inr(profit)}*`];
  if (top) lines.push(`Top seller: ${top[0]} (${inr(top[1])})`);
  lines.push(low.length
    ? `🛒 Restock: ${low.map(({ i, buy }) => `${i.name} (${i.stock} left, buy ~${buy} ${i.unit || 'pc'})`).join(', ')}`
    : '✅ Stock healthy — nothing below reorder level.');
  lines.push('— Sent from Ultron Mini-SAP');
  return lines.join('\n');
}

// ---------- auth ----------
const sessions = new Map(); // token -> {role,name,exp}
const loginGate = new Map(); // ip -> {fails, lockedUntil} (lock after 5 wrong)
// Overall limit too: rotating/spoofing IPs must not buy unlimited guesses.
// 20 wrong PINs from anywhere inside 15 min locks ALL logins for 15 min.
const globalGate = { fails: 0, windowStart: 0, lockedUntil: 0 };
function clientIp(req) {
  // The host proxy (Render) APPENDS the real client IP to X-Forwarded-For;
  // entries before it are client-supplied and spoofable, so trust only the
  // LAST entry — never the first. No header (direct/local) -> socket IP.
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  const ip = xff.length ? xff[xff.length - 1] : (req.socket.remoteAddress || 'unknown');
  return ip.replace(/^::ffff:/, '').slice(0, 64);
}
function auth(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  const s = sessions.get(token);
  if (!s || s.exp < Date.now()) { sessions.delete(token); return null; }
  return s;
}
// Revoke live sessions when credentials change: staff removal, any PIN
// change, onboarding/reset. A removed/rotated identity must not stay in.
function revokeSessions(pred) {
  let n = 0;
  for (const [token, s] of sessions) if (pred(s)) { sessions.delete(token); n++; }
  return n;
}
const revokeStaff = (name) => revokeSessions(s => s.role === 'staff' && s.name === name);
const revokeAllSessions = () => { const n = sessions.size; sessions.clear(); return n; };
function publicState(who) {
  // 3. Staff access: item list (no cost) + ONLY their own entries for today.
  if (who.role !== 'owner') {
    const t = todayStr();
    return { business: { name: state.business.name, type: state.business.type, sample: state.business.sample, lastDayClose: state.business.lastDayClose },
      items: state.items.map(i => ({ ...i, cost: undefined })),
      // Stock in/out amount = qty x item cost, so staff must not see it
      // (₹850 for 5 = ₹170/unit cost). Sale/expense amounts are their own.
      entries: state.entries.filter(e => e.staff === who.name && e.date === t)
        .map(e => (e.type === 'stock_in' || e.type === 'stock_out')
          ? { ...e, costAmount: undefined, amount: undefined }
          : { ...e, costAmount: undefined }),
      staffNames: [who.name], refDate: t, closedDays: state.closedDays,
      mustChangePin: !!who.mustChangePin };
  }
  return { business: state.business, items: state.items, entries: state.entries,
    staffNames: state.pins.staff.map(s => s.name), refDate: refDate(),
    closedDays: state.closedDays, audit: state.audit.slice(-200),
    daySummary: daySummaryText(), storage: storageMode,
    mustChangePin: !!who.mustChangePin };
}

// ---------- http ----------
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
function body(req) {
  return new Promise((resolve, reject) => {
    let data = '', size = 0;
    req.on('data', c => { size += c.length; if (size > 5e6) reject(new Error('too large')); data += c; });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('bad json')); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    if (maintenance) {
      // Fail closed: damaged data -> maintenance only. No app shell, no
      // sample proof, no login (demo PINs must not open the door).
      if (url.pathname.startsWith('/api/'))
        return send(res, 503, { error: 'Ultron is down for maintenance. Data could not be loaded safely — restore from backup and restart.', maintenance: true });
      res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '3600' });
      return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ultron — maintenance</title><main style="font-family:system-ui,sans-serif;max-width:420px;margin:15vh auto;padding:24px;text-align:center"><h1>⚡ Ultron</h1><h2>Down for maintenance</h2><p>Your data could not be loaded safely, so Ultron has stopped instead of guessing. Nothing has been overwritten. Restore from the latest backup, then restart the service.</p></main>');
    }
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(INDEX));
    }
    if (req.method === 'GET' && url.pathname === '/sw.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(path.join(__dirname, 'public', 'sw.js')));
    }
    if (req.method === 'GET' && url.pathname === '/manifest.webmanifest') {
      res.writeHead(200, { 'Content-Type': 'application/manifest+json' });
      return res.end(JSON.stringify({ name: 'Ultron Mini-SAP', short_name: 'Ultron', start_url: '/', display: 'standalone', background_color: '#f5f6f8', theme_color: '#2563eb', icons: [] }));
    }
    if (req.method === 'GET' && url.pathname === '/api/public')
      return send(res, 200, { business: state.business, proof: publicProof(), storage: storageMode });
    if (req.method === 'POST' && url.pathname === '/api/login') {
      const ip = clientIp(req);
      const now = Date.now();
      const gate = loginGate.get(ip);
      const lockedUntil = Math.max(gate?.lockedUntil || 0, globalGate.lockedUntil || 0);
      if (lockedUntil > now)
        return send(res, 429, { error: `Too many wrong PINs. Locked — try again in ${Math.ceil((lockedUntil - now) / 60000)} min.` });
      const { pin } = await body(req);
      let who = null;
      if (verifyPin(pin, state.pins.owner)) who = { role: 'owner', name: state.business.ownerName || 'Owner' };
      else { const s = state.pins.staff.find(s => verifyPin(pin, s.pin)); if (s) who = { role: 'staff', name: s.name }; }
      if (!who) {
        const g = gate && gate.lockedUntil > 0 && gate.lockedUntil <= now ? { fails: 0, lockedUntil: 0 } : (gate || { fails: 0, lockedUntil: 0 });
        g.fails += 1;
        if (now - globalGate.windowStart > 15 * 60000) { globalGate.fails = 0; globalGate.windowStart = now; }
        globalGate.fails += 1;
        let locked = false;
        if (g.fails >= 5) { g.lockedUntil = now + 15 * 60000; g.fails = 0; locked = true;
          audit(null, 'login.locked', `5 wrong PINs from ${ip} — locked 15 min`); }
        if (globalGate.fails >= 20) { globalGate.lockedUntil = now + 15 * 60000; globalGate.fails = 0; globalGate.windowStart = now; locked = true;
          audit(null, 'login.locked.global', `20 wrong PINs overall — all logins locked 15 min`); }
        loginGate.set(ip, g);
        if (loginGate.size > 10000) for (const [k, v] of loginGate) if (!(v.lockedUntil > now)) loginGate.delete(k);
        if (locked) await save();
        return send(res, locked ? 429 : 401,
          { error: locked ? 'Too many wrong PINs. Locked for 15 minutes.' : 'Wrong PIN' });
      }
      loginGate.delete(ip); // per-IP clears on success; overall window does not
      // Real shop still on a short/legacy PIN -> force a 6-digit change.
      who.mustChangePin = !state.business.sample && !validRealPin(pin);
      const token = crypto.randomBytes(24).toString('hex');
      sessions.set(token, { ...who, exp: Date.now() + 12 * 3600e3 });
      return send(res, 200, { token, ...who });
    }
    const who = auth(req);
    if (!who) return send(res, 401, { error: 'Login required' });
    const ownerOnly = () => who.role === 'owner' || (send(res, 403, { error: 'Owner only' }), false);

    if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, publicState(who));
    if (req.method === 'GET' && url.pathname === '/api/autopsy') { if (!ownerOnly()) return; return send(res, 200, autopsy()); }
    if (req.method === 'GET' && url.pathname === '/api/export') {
      if (!ownerOnly()) return;
      return send(res, 200, { business: state.business, items: state.items, entries: state.entries,
        audit: state.audit, closedDays: state.closedDays, exportedAt: new Date().toISOString() });
    }
    if (req.method === 'GET' && url.pathname === '/api/audit') {
      if (!ownerOnly()) return;
      return send(res, 200, { audit: state.audit.slice(-500) });
    }
    if (req.method === 'GET' && url.pathname === '/api/day-summary') {
      if (!ownerOnly()) return;
      const d = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('date') || '') ? url.searchParams.get('date') : refDate();
      return send(res, 200, { date: d, text: daySummaryText(d) });
    }

    if (req.method === 'POST' && url.pathname === '/api/entries') {
      const b = await body(req);
      if (b.clientId && state.entries.some(e => e.clientId === b.clientId || e.billId === b.clientId))
        return send(res, 200, { saved: 0, duplicates: 1 });
      // 3. Server sets the date. Offline bills keep their original date only
      // within a 3-day window (clientTs from the queue); future dates rejected.
      const t = todayStr();
      let date = t;
      const clientDate = typeof b.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : null;
      if (clientDate && clientDate < t && clientDate >= addDays(t, -3) && (b.offline || b.clientTs)) date = clientDate;
      if (isClosed(date)) return send(res, 409, { error: `Day ${date} is closed and locked. Owner can reopen it in Day-Close.` });
      const billId = b.clientId || id(), made = [];
      const PAYMENTS = ['UPI', 'Cash', 'Card'];
      if (b.payment && !PAYMENTS.includes(b.payment)) return send(res, 400, { error: 'Payment must be UPI, Cash or Card' });
      // Quantity may arrive as a string ("5"): always Number() it before
      // any stock arithmetic or storage, else 18 + "5" concatenates to 185.
      const validQty = (q) => (typeof q === 'number' || typeof q === 'string')
        && String(q).trim() !== '' && Number.isFinite(Number(q)) && Number(q) > 0 && Number(q) <= 10000;
      if (b.kind === 'sale') {
        const lines = (b.lines || []).map(line => ({ item: state.items.find(i => i.id === line.itemId), qty: Number(line.qty) }));
        if (!lines.length || lines.some(l => !l.item || !validQty(l.qty)))
          return send(res, 400, { error: 'Every bill line needs an item and quantity above 0' });
        for (const { item, qty } of lines) {
          item.stock = Number(item.stock) - qty;
          made.push({ id: id(), clientId: id(), billId, date, ts: Date.now(), type: 'sale', itemId: item.id, itemName: item.name, category: item.category, qty, amount: money(item.price * qty), costAmount: money(item.cost * qty), payment: b.payment || 'UPI', outlet: String(b.outlet || state.business.name).slice(0, 60), channel: b.channel || 'Dine-in', staff: who.name, note: b.note || '' });
        }
      } else if (b.kind === 'expense') {
        if (!Number.isFinite(Number(b.amount)) || Number(b.amount) <= 0 || Number(b.amount) > 10000000)
          return send(res, 400, { error: 'Expense amount must be above ₹0' });
        made.push({ id: id(), clientId: id(), billId, date, ts: Date.now(), type: 'expense', itemName: String(b.name || '').slice(0, 80), category: String(b.category || b.name || 'Expense').slice(0, 60), qty: 0, amount: money(b.amount), costAmount: 0, payment: b.payment || 'Cash', outlet: String(b.outlet || state.business.name).slice(0, 60), channel: '', staff: who.name, note: b.note || '' });
      } else if (b.kind === 'stock_in' || b.kind === 'stock_out') {
        const item = state.items.find(i => i.id === b.itemId);
        const qty = Number(b.qty);
        if (!item || !validQty(b.qty)) return send(res, 400, { error: 'Pick item and quantity above 0' });
        item.stock = Number(item.stock) + (b.kind === 'stock_in' ? qty : -qty);
        made.push({ id: id(), clientId: id(), billId, date, ts: Date.now(), type: b.kind, itemId: item.id, itemName: item.name, category: item.category, qty, amount: money(item.cost * qty), costAmount: money(item.cost * qty), payment: '', outlet: String(b.outlet || state.business.name).slice(0, 60), channel: '', staff: who.name, note: b.note || '' });
      } else return send(res, 400, { error: 'Unknown kind' });
      if (!made.length) return send(res, 400, { error: 'Nothing to save' });
      state.entries.push(...made); audit(who, 'entry.create', `${b.kind} ${date} ₹${money(sum(made, e => e.amount))} (${made.length} lines)`); await save();
      // Stock total = qty x cost: never return it to staff (cost leak).
      const hideTotal = who.role !== 'owner' && (b.kind === 'stock_in' || b.kind === 'stock_out');
      return send(res, 200, { saved: made.length, duplicates: 0, total: hideTotal ? undefined : money(sum(made, e => e.amount)) });
    }

    if (req.method === 'POST' && url.pathname === '/api/import') {
      if (!ownerOnly()) return;
      const { rows } = await body(req);
      let saved = 0, duplicates = 0;
      let skippedInvalid = 0;
      for (const r of rows || []) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date || '') || r.date > todayStr() || isClosed(r.date)
          || !(Number(r.qty) > 0) || !(Number(r.amount) > 0)) { skippedInvalid++; continue; }
        const key = sha([r.date, r.outlet, r.itemName, r.channel, r.qty, r.amount].join('|'));
        if (state.entries.some(e => e.clientId === key)) { duplicates++; continue; }
        const item = state.items.find(i => i.name.toLowerCase() === String(r.itemName).toLowerCase());
        state.entries.push({ id: id(), clientId: key, billId: key, date: r.date, ts: Date.now(), type: 'sale', itemId: item?.id || null, itemName: String(r.itemName).slice(0, 80), category: item?.category || r.category || 'Imported', qty: Number(r.qty) || 1, amount: money(r.amount), costAmount: item ? money(item.cost * (Number(r.qty) || 1)) : 0, payment: r.payment || 'UPI', outlet: r.outlet || 'Main', channel: r.channel || 'Imported', staff: who.name, note: 'import' });
        saved++;
      }
      audit(who, 'entry.import', `${saved} saved, ${duplicates} duplicates, ${skippedInvalid} skipped invalid/closed`);
      await save();
      return send(res, 200, { saved, duplicates, skippedInvalid });
    }

    if (req.method === 'POST' && url.pathname === '/api/items') {
      if (!ownerOnly()) return;
      const b = await body(req);
      if ([b.price, b.cost, b.stock, b.reorder].some(v => v !== undefined && (!Number.isFinite(Number(v)) || Number(v) < 0)))
        return send(res, 400, { error: 'Price, cost, stock and reorder cannot be negative' });
      const item = { id: b.id || id(), name: String(b.name || '').slice(0, 80), category: String(b.category || 'General').slice(0, 40), price: money(b.price), cost: money(b.cost), stock: Number(b.stock) || 0, reorder: Number(b.reorder) || 0, unit: String(b.unit || 'pc').slice(0, 20) };
      if (!item.name) return send(res, 400, { error: 'Item name required' });
      const ix = state.items.findIndex(i => i.id === item.id);
      audit(who, ix >= 0 ? 'item.edit' : 'item.create', item.name);
      if (ix >= 0) state.items[ix] = item; else state.items.push(item);
      await save(); return send(res, 200, { item });
    }

    if (req.method === 'DELETE' && url.pathname.startsWith('/api/entries/')) {
      if (!ownerOnly()) return;
      const eid = decodeURIComponent(url.pathname.slice('/api/entries/'.length));
      const e = state.entries.find(x => x.id === eid);
      if (!e) return send(res, 404, { error: 'Not found' });
      if (isClosed(e.date)) return send(res, 409, { error: `Day ${e.date} is closed and locked.` });
      audit(who, 'entry.delete', `${e.type} ${e.itemName || e.category} ${e.date} ₹${e.amount}`);
      const item = state.items.find(i => i.id === e.itemId);
      const q = Number(e.qty) || 0;
      if (item && e.type === 'sale' && e.note !== 'import') item.stock = Number(item.stock) + q;
      if (item && e.type === 'stock_in') item.stock = Number(item.stock) - q;
      if (item && e.type === 'stock_out') item.stock = Number(item.stock) + q;
      state.entries = state.entries.filter(x => x.id !== eid); await save();
      return send(res, 200, { deleted: 1 });
    }

    if (req.method === 'POST' && url.pathname === '/api/setup') {
      if (!ownerOnly()) return;
      const b = await body(req);
      if (b.mode === 'resetSample') { state = seed(); normalise(); audit(who, 'setup.resetSample', ''); await save(); revokeAllSessions(); return send(res, 200, { ok: true, sessionsRevoked: true }); }
      if (b.ownerPin !== undefined && b.ownerPin !== '' && !state.business.sample && !validRealPin(b.ownerPin))
        return send(res, 400, { error: PIN_ERR });
      if (b.mode === 'real') {
        // 2. Demo separate from real: going real forces a fresh 6-digit owner
        // PIN and clears sample staff PINs unless new 6-digit ones are given.
        if (!validRealPin(b.ownerPin)) return send(res, 400, { error: 'Set a new owner PIN to go real. ' + PIN_ERR });
        state.entries = []; state.business.sample = false; state.closedDays = [];
        state.pins.staff = Array.isArray(b.staff) ? b.staff.filter(s2 => s2.name && validRealPin(s2.pin))
          .map(s2 => ({ name: String(s2.name).slice(0, 40), pin: hashPin(s2.pin) })) : [];
      }
      if (b.businessName) state.business.name = String(b.businessName).slice(0, 80);
      if (b.businessType) state.business.type = String(b.businessType).slice(0, 60);
      if (b.ownerName) state.business.ownerName = String(b.ownerName).slice(0, 60);
      if (b.mode === 'closeDay') {
        const d = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : todayStr();
        if (!isClosed(d)) state.closedDays.push(d);
        state.business.lastDayClose = d;
        audit(who, 'day.close', d);
      }
      if (b.mode === 'reopenDay') {
        const d = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : todayStr();
        state.closedDays = state.closedDays.filter(x => x !== d);
        if (state.business.lastDayClose === d) state.business.lastDayClose = state.closedDays[state.closedDays.length - 1] || '';
        audit(who, 'day.reopen', d);
      }
      if (b.ownerPin) { state.pins.owner = state.business.sample && !validRealPin(b.ownerPin) ? sha(String(b.ownerPin)) : hashPin(b.ownerPin); who.mustChangePin = false; audit(who, 'pin.owner.change', ''); }
      if (Array.isArray(b.staff) && b.mode !== 'real') {
        if (!state.business.sample && b.staff.some(s2 => s2.name && !validRealPin(s2.pin)))
          return send(res, 400, { error: 'Staff ' + PIN_ERR });
        state.pins.staff = b.staff.filter(s2 => s2.name && s2.pin).map(s2 => ({ name: String(s2.name).slice(0, 40), pin: hashPin(s2.pin) }));
      }
      audit(who, 'setup.update', b.mode || 'settings');
      await save();
      // PIN change / staff replacement / go-real kills existing sessions:
      // owner PIN change revokes owner sessions (incl. this one — log in
      // again with the new PIN); staff list change revokes all staff.
      let sessionsRevoked = false;
      if (b.mode === 'real') { revokeAllSessions(); sessionsRevoked = true; }
      else {
        if (b.ownerPin) { revokeSessions(s => s.role === 'owner'); sessionsRevoked = true; }
        if (Array.isArray(b.staff)) revokeSessions(s => s.role === 'staff');
      }
      return send(res, 200, { ok: true, closedDays: state.closedDays, sessionsRevoked });
    }

    if (req.method === 'POST' && url.pathname === '/api/restore') {
      if (!ownerOnly()) return;
      const b = await body(req);
      if (!b.business || !Array.isArray(b.items) || !Array.isArray(b.entries)) return send(res, 400, { error: 'Invalid backup file' });
      state.business = b.business; state.items = b.items; state.entries = b.entries;
      if (Array.isArray(b.closedDays)) state.closedDays = b.closedDays;
      if (Array.isArray(b.audit)) state.audit = b.audit;
      audit(who, 'backup.restore', `${b.entries.length} entries`);
      await save();
      return send(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url.pathname === '/api/onboarding') {
      if (!ownerOnly()) return;
      const b = await body(req);
      if (!b.businessName || !Array.isArray(b.items) || !b.items.length)
        return send(res, 400, { error: 'Business name and at least one item required' });
      if (!validRealPin(b.ownerPin)) return send(res, 400, { error: 'Owner ' + PIN_ERR });
      if (Array.isArray(b.staff) && b.staff.some(s2 => s2.name && !validRealPin(s2.pin)))
        return send(res, 400, { error: 'Staff ' + PIN_ERR });
      state.business = { name: String(b.businessName).slice(0, 80), type: String(b.businessType || 'Other').slice(0, 60),
        ownerName: String(b.ownerName || 'Owner').slice(0, 60), sample: false, trialStart: todayStr(), lastDayClose: '' };
      state.items = b.items.slice(0, 200).map(i => ({ id: id(), name: String(i.name || '').slice(0, 80),
        category: String(i.category || 'General').slice(0, 40), price: money(i.price), cost: money(i.cost),
        stock: Math.max(0, Number(i.stock) || 0), reorder: Math.max(0, Number(i.reorder) || 0), unit: String(i.unit || 'pc').slice(0, 20) }))
        .filter(i => i.name);
      state.entries = []; state.closedDays = []; state.audit = [];
      state.pins.owner = hashPin(b.ownerPin);
      state.pins.staff = Array.isArray(b.staff) ? b.staff.filter(s2 => s2.name && validRealPin(s2.pin))
        .map(s2 => ({ name: String(s2.name).slice(0, 40), pin: hashPin(s2.pin) })) : [];
      audit(who, 'setup.onboarding', state.business.name);
      await save(); revokeAllSessions();
      return send(res, 200, { ok: true, sessionsRevoked: true });
    }

    if (req.method === 'POST' && url.pathname === '/api/staff') {
      if (!ownerOnly()) return;
      const b = await body(req);
      if (!b.name || (state.business.sample ? !/^\d{4,6}$/.test(String(b.pin || '')) : !validRealPin(b.pin)))
        return send(res, 400, { error: state.business.sample ? 'Staff name and PIN required' : 'Staff ' + PIN_ERR });
      const staffName = String(b.name).slice(0, 40);
      state.pins.staff = state.pins.staff.filter(s2 => s2.name !== staffName);
      state.pins.staff.push({ name: staffName, pin: hashPin(b.pin) });
      audit(who, 'staff.add', staffName);
      await save(); revokeStaff(staffName); // PIN set/changed: old sessions die
      return send(res, 200, { ok: true });
    }
    if (req.method === 'DELETE' && url.pathname.startsWith('/api/staff/')) {
      if (!ownerOnly()) return;
      const name = decodeURIComponent(url.pathname.slice('/api/staff/'.length));
      state.pins.staff = state.pins.staff.filter(s2 => s2.name !== name);
      audit(who, 'staff.remove', name);
      await save(); revokeStaff(name); // removed staff must not stay logged in
      return send(res, 200, { ok: true });
    }
    if (req.method === 'DELETE' && url.pathname.startsWith('/api/items/')) {
      if (!ownerOnly()) return;
      const iid = decodeURIComponent(url.pathname.slice('/api/items/'.length));
      audit(who, 'item.delete', state.items.find(i => i.id === iid)?.name || iid);
      state.items = state.items.filter(i => i.id !== iid);
      await save(); return send(res, 200, { deleted: 1 });
    }
    if ((req.method === 'PUT' || req.method === 'PATCH') && url.pathname.startsWith('/api/entries/')) {
      if (!ownerOnly()) return;
      const eid = decodeURIComponent(url.pathname.slice('/api/entries/'.length));
      const e = state.entries.find(x => x.id === eid);
      if (!e) return send(res, 404, { error: 'Not found' });
      const b = await body(req);
      if (isClosed(e.date)) return send(res, 409, { error: `Day ${e.date} is closed and locked.` });
      if (b.qty !== undefined && !(Number(b.qty) > 0)) return send(res, 400, { error: 'Quantity must be above 0' });
      if (b.amount !== undefined && !(Number(b.amount) > 0)) return send(res, 400, { error: 'Amount must be above ₹0' });
      if (b.date && (!/^\d{4}-\d{2}-\d{2}$/.test(b.date) || b.date > todayStr() || isClosed(b.date)))
        return send(res, 400, { error: 'Date cannot be future or a closed day' });
      audit(who, 'entry.edit', `${e.type} ${e.itemName || e.category} ${e.date} ₹${e.amount} -> qty ${b.qty ?? e.qty} ₹${b.amount ?? e.amount}`);
      const item = state.items.find(i => i.id === e.itemId);
      const oldQty = Number(e.qty) || 0;
      if (b.qty !== undefined && e.type !== 'expense') e.qty = Number(b.qty) || 0;
      else e.qty = oldQty;
      if (item && e.type === 'sale' && e.note !== 'import') item.stock = Number(item.stock) + oldQty - Number(e.qty);
      if (item && e.type === 'stock_in') item.stock = Number(item.stock) + Number(e.qty) - oldQty;
      if (item && e.type === 'stock_out') item.stock = Number(item.stock) + oldQty - Number(e.qty);
      if (b.amount !== undefined) e.amount = money(b.amount);
      else if (item && e.type === 'sale') e.amount = money(item.price * Number(e.qty));
      else if (item && (e.type === 'stock_in' || e.type === 'stock_out')) e.amount = money(item.cost * Number(e.qty));
      if (item && e.type === 'sale') e.costAmount = money(item.cost * Number(e.qty));
      if (item && (e.type === 'stock_in' || e.type === 'stock_out')) e.costAmount = money(item.cost * Number(e.qty));
      if (b.payment) e.payment = String(b.payment).slice(0, 20);
      if (b.category !== undefined) e.category = String(b.category).slice(0, 60);
      if (b.note !== undefined) e.note = String(b.note).slice(0, 200);
      if (b.date) e.date = String(b.date).slice(0, 10);
      if (b.outlet !== undefined) e.outlet = String(b.outlet).slice(0, 60);
      if (b.channel !== undefined) e.channel = String(b.channel).slice(0, 40);
      await save(); return send(res, 200, { ok: true, entry: e });
    }

    return send(res, 404, { error: 'Not found' });
  } catch (err) { return send(res, 500, { error: String(err.message || err) }); }
});
load().catch(err => {
  // Storage unreachable/damaged: fail closed with maintenance page.
  maintenance = { reason: 'storage failed to load' }; state = null;
  console.error('LOAD FAILED — maintenance mode, no sample fallback:', err);
}).then(() => server.listen(PORT, () =>
  console.log(maintenance
    ? `Ultron Mini-SAP MAINTENANCE on http://localhost:${PORT} (${maintenance.reason}; no login, data untouched)`
    : `Ultron Mini-SAP live on http://localhost:${PORT}  (storage: ${storageMode}${storageMode === 'json' ? ', data: ' + activeDataFile : ''})`)));
