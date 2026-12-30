// Ultron — Mini-SAP (standalone, zero dependencies, Node >= 18)
// One deployment = one business. Data lives in a single JSON file (DATA_FILE).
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
const todayStr = (d = new Date()) => d.toISOString().slice(0, 10);
const addDays = (dateStr, n) => { const d = new Date(dateStr + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return todayStr(d); };
const money = (n) => Math.round(Number(n) || 0);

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
    items, entries,
  };
}

// ---------- persistence ----------
let state;
function load() {
  try { state = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { state = seed(); save(); return; }
  // Old simplified sample (no units / old menu) -> ported Muse sample.
  // Only the labelled tutorial sample is replaced; real data is never touched.
  if (state.business?.sample && !state.items?.some(i => i.unit)) {
    const pins = state.pins;
    state = seed();
    if (pins) state.pins = pins;
    save();
  }
}
function save() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}
load();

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

// ---------- auth ----------
const sessions = new Map(); // token -> {role,name,exp}
function auth(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  const s = sessions.get(token);
  if (!s || s.exp < Date.now()) return null;
  return s;
}
function publicState(role) {
  const items = state.items.map(i => role === 'owner' ? i : { ...i, cost: undefined });
  const entries = state.entries.map(e => role === 'owner' ? e : { ...e, costAmount: undefined });
  return { business: state.business, items, entries, staffNames: state.pins.staff.map(s => s.name), refDate: refDate() };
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
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(INDEX));
    }
    if (req.method === 'GET' && url.pathname === '/api/public')
      return send(res, 200, { business: state.business, proof: publicProof() });
    if (req.method === 'POST' && url.pathname === '/api/login') {
      const { pin } = await body(req);
      const h = sha(String(pin || ''));
      let who = null;
      if (h === state.pins.owner) who = { role: 'owner', name: 'owner' };
      else { const s = state.pins.staff.find(s => s.pin === h); if (s) who = { role: 'staff', name: s.name }; }
      if (!who) return send(res, 401, { error: 'Wrong PIN' });
      const token = crypto.randomBytes(24).toString('hex');
      sessions.set(token, { ...who, exp: Date.now() + 12 * 3600e3 });
      return send(res, 200, { token, ...who });
    }
    const who = auth(req);
    if (!who) return send(res, 401, { error: 'Login required' });
    const ownerOnly = () => who.role === 'owner' || (send(res, 403, { error: 'Owner only' }), false);

    if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, publicState(who.role));
    if (req.method === 'GET' && url.pathname === '/api/autopsy') { if (!ownerOnly()) return; return send(res, 200, autopsy()); }
    if (req.method === 'GET' && url.pathname === '/api/export') {
      if (!ownerOnly()) return;
      return send(res, 200, { business: state.business, items: state.items, entries: state.entries });
    }

    if (req.method === 'POST' && url.pathname === '/api/entries') {
      const b = await body(req);
      if (b.clientId && state.entries.some(e => e.clientId === b.clientId || e.billId === b.clientId))
        return send(res, 200, { saved: 0, duplicates: 1 });
      const date = b.date || todayStr(), billId = b.clientId || id(), made = [];
      if (b.kind === 'sale') {
        for (const line of b.lines || []) {
          const item = state.items.find(i => i.id === line.itemId);
          if (!item || !(line.qty > 0)) continue;
          item.stock -= line.qty;
          made.push({ id: id(), clientId: id(), billId, date, ts: Date.now(), type: 'sale', itemId: item.id, itemName: item.name, category: item.category, qty: line.qty, amount: money(item.price * line.qty), costAmount: money(item.cost * line.qty), payment: b.payment || 'UPI', outlet: b.outlet || 'Main', channel: b.channel || 'Dine-in', staff: who.name, note: b.note || '' });
        }
      } else if (b.kind === 'expense') {
        made.push({ id: id(), clientId: id(), billId, date, ts: Date.now(), type: 'expense', itemName: String(b.name || '').slice(0, 80), category: String(b.category || b.name || 'Expense').slice(0, 60), qty: 0, amount: money(b.amount), costAmount: 0, payment: b.payment || 'Cash', outlet: b.outlet || 'Main', channel: '', staff: who.name, note: b.note || '' });
      } else if (b.kind === 'stock_in' || b.kind === 'stock_out') {
        const item = state.items.find(i => i.id === b.itemId);
        if (!item || !(b.qty > 0)) return send(res, 400, { error: 'Pick item and quantity' });
        item.stock += b.kind === 'stock_in' ? b.qty : -b.qty;
        made.push({ id: id(), clientId: id(), billId, date, ts: Date.now(), type: b.kind, itemId: item.id, itemName: item.name, category: item.category, qty: b.qty, amount: money(item.cost * b.qty), costAmount: money(item.cost * b.qty), payment: '', outlet: b.outlet || 'Main', channel: '', staff: who.name, note: b.note || '' });
      } else return send(res, 400, { error: 'Unknown kind' });
      if (!made.length) return send(res, 400, { error: 'Nothing to save' });
      state.entries.push(...made); save();
      return send(res, 200, { saved: made.length, duplicates: 0, total: money(sum(made, e => e.amount)) });
    }

    if (req.method === 'POST' && url.pathname === '/api/import') {
      if (!ownerOnly()) return;
      const { rows } = await body(req);
      let saved = 0, duplicates = 0;
      for (const r of rows || []) {
        const key = sha([r.date, r.outlet, r.itemName, r.channel, r.qty, r.amount].join('|'));
        if (state.entries.some(e => e.clientId === key)) { duplicates++; continue; }
        const item = state.items.find(i => i.name.toLowerCase() === String(r.itemName).toLowerCase());
        state.entries.push({ id: id(), clientId: key, billId: key, date: r.date, ts: Date.now(), type: 'sale', itemId: item?.id || null, itemName: String(r.itemName).slice(0, 80), category: item?.category || r.category || 'Imported', qty: Number(r.qty) || 1, amount: money(r.amount), costAmount: item ? money(item.cost * (Number(r.qty) || 1)) : 0, payment: r.payment || 'UPI', outlet: r.outlet || 'Main', channel: r.channel || 'Imported', staff: who.name, note: 'import' });
        saved++;
      }
      save();
      return send(res, 200, { saved, duplicates });
    }

    if (req.method === 'POST' && url.pathname === '/api/items') {
      if (!ownerOnly()) return;
      const b = await body(req);
      const item = { id: b.id || id(), name: String(b.name || '').slice(0, 80), category: String(b.category || 'General').slice(0, 40), price: money(b.price), cost: money(b.cost), stock: Number(b.stock) || 0, reorder: Number(b.reorder) || 0, unit: String(b.unit || 'pc').slice(0, 20) };
      if (!item.name) return send(res, 400, { error: 'Item name required' });
      const ix = state.items.findIndex(i => i.id === item.id);
      if (ix >= 0) state.items[ix] = item; else state.items.push(item);
      save(); return send(res, 200, { item });
    }

    if (req.method === 'DELETE' && url.pathname.startsWith('/api/entries/')) {
      if (!ownerOnly()) return;
      const eid = decodeURIComponent(url.pathname.slice('/api/entries/'.length));
      const e = state.entries.find(x => x.id === eid);
      if (!e) return send(res, 404, { error: 'Not found' });
      const item = state.items.find(i => i.id === e.itemId);
      if (item && e.type === 'sale' && e.note !== 'import') item.stock += e.qty;
      if (item && e.type === 'stock_in') item.stock -= e.qty;
      if (item && e.type === 'stock_out') item.stock += e.qty;
      state.entries = state.entries.filter(x => x.id !== eid); save();
      return send(res, 200, { deleted: 1 });
    }

    if (req.method === 'POST' && url.pathname === '/api/setup') {
      if (!ownerOnly()) return;
      const b = await body(req);
      if (b.mode === 'resetSample') { state = seed(); save(); return send(res, 200, { ok: true }); }
      if (b.mode === 'real') { state.entries = []; state.business.sample = false; }
      if (b.businessName) state.business.name = String(b.businessName).slice(0, 80);
      if (b.businessType) state.business.type = String(b.businessType).slice(0, 60);
      if (b.ownerName) state.business.ownerName = String(b.ownerName).slice(0, 60);
      if (b.mode === 'closeDay') state.business.lastDayClose = b.date || todayStr();
      if (b.ownerPin) state.pins.owner = sha(String(b.ownerPin));
      if (Array.isArray(b.staff)) state.pins.staff = b.staff.filter(s => s.name && s.pin).map(s => ({ name: String(s.name).slice(0, 40), pin: sha(String(s.pin)) }));
      save(); return send(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url.pathname === '/api/restore') {
      if (!ownerOnly()) return;
      const b = await body(req);
      if (!b.business || !Array.isArray(b.items) || !Array.isArray(b.entries)) return send(res, 400, { error: 'Invalid backup file' });
      state.business = b.business; state.items = b.items; state.entries = b.entries; save();
      return send(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url.pathname === '/api/onboarding') {
      if (!ownerOnly()) return;
      const b = await body(req);
      if (!b.businessName || !Array.isArray(b.items) || !b.items.length)
        return send(res, 400, { error: 'Business name and at least one item required' });
      state.business = { name: String(b.businessName).slice(0, 80), type: String(b.businessType || 'Other').slice(0, 60),
        ownerName: String(b.ownerName || 'Owner').slice(0, 60), sample: false, trialStart: todayStr(), lastDayClose: '' };
      state.items = b.items.slice(0, 200).map(i => ({ id: id(), name: String(i.name || '').slice(0, 80),
        category: String(i.category || 'General').slice(0, 40), price: money(i.price), cost: money(i.cost),
        stock: Number(i.stock) || 0, reorder: Number(i.reorder) || 0, unit: String(i.unit || 'pc').slice(0, 20) }))
        .filter(i => i.name);
      state.entries = [];
      if (b.ownerPin) state.pins.owner = sha(String(b.ownerPin));
      if (Array.isArray(b.staff)) state.pins.staff = b.staff.filter(s2 => s2.name && s2.pin)
        .map(s2 => ({ name: String(s2.name).slice(0, 40), pin: sha(String(s2.pin)) }));
      save(); return send(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url.pathname === '/api/staff') {
      if (!ownerOnly()) return;
      const b = await body(req);
      if (!b.name || !/^\d{4,6}$/.test(String(b.pin || ''))) return send(res, 400, { error: 'Staff name and 4-6 digit PIN required' });
      state.pins.staff = state.pins.staff.filter(s2 => s2.name !== String(b.name).slice(0, 40));
      state.pins.staff.push({ name: String(b.name).slice(0, 40), pin: sha(String(b.pin)) });
      save(); return send(res, 200, { ok: true });
    }
    if (req.method === 'DELETE' && url.pathname.startsWith('/api/staff/')) {
      if (!ownerOnly()) return;
      const name = decodeURIComponent(url.pathname.slice('/api/staff/'.length));
      state.pins.staff = state.pins.staff.filter(s2 => s2.name !== name);
      save(); return send(res, 200, { ok: true });
    }
    if (req.method === 'DELETE' && url.pathname.startsWith('/api/items/')) {
      if (!ownerOnly()) return;
      const iid = decodeURIComponent(url.pathname.slice('/api/items/'.length));
      state.items = state.items.filter(i => i.id !== iid);
      save(); return send(res, 200, { deleted: 1 });
    }
    if ((req.method === 'PUT' || req.method === 'PATCH') && url.pathname.startsWith('/api/entries/')) {
      if (!ownerOnly()) return;
      const eid = decodeURIComponent(url.pathname.slice('/api/entries/'.length));
      const e = state.entries.find(x => x.id === eid);
      if (!e) return send(res, 404, { error: 'Not found' });
      const b = await body(req);
      const item = state.items.find(i => i.id === e.itemId);
      const oldQty = e.qty;
      if (b.qty !== undefined && e.type !== 'expense') e.qty = Number(b.qty) || 0;
      if (item && e.type === 'sale' && e.note !== 'import') item.stock += oldQty - e.qty;
      if (item && e.type === 'stock_in') item.stock += e.qty - oldQty;
      if (item && e.type === 'stock_out') item.stock += oldQty - e.qty;
      if (b.amount !== undefined) e.amount = money(b.amount);
      else if (item && e.type === 'sale') e.amount = money(item.price * e.qty);
      if (item && e.type === 'sale') e.costAmount = money(item.cost * e.qty);
      if (b.payment) e.payment = String(b.payment).slice(0, 20);
      if (b.category !== undefined) e.category = String(b.category).slice(0, 60);
      if (b.note !== undefined) e.note = String(b.note).slice(0, 200);
      if (b.date) e.date = String(b.date).slice(0, 10);
      if (b.outlet !== undefined) e.outlet = String(b.outlet).slice(0, 60);
      if (b.channel !== undefined) e.channel = String(b.channel).slice(0, 40);
      save(); return send(res, 200, { ok: true, entry: e });
    }

    return send(res, 404, { error: 'Not found' });
  } catch (err) { return send(res, 500, { error: String(err.message || err) }); }
});
server.listen(PORT, () => console.log(`Ultron Mini-SAP live on http://localhost:${PORT}  (data: ${DATA_FILE})`));
