// Smoke test: boots server with temp data, verifies core behaviour.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-test-'));
const port = 18787;
const srv = spawn('node', ['server.mjs'], {
  cwd: new URL('.', import.meta.url).pathname,
  env: { ...process.env, PORT: String(port), DATA_FILE: path.join(dir, 'data.json') },
  stdio: 'pipe',
});
const base = `http://localhost:${port}`;
let fails = 0;
const check = (name, ok, extra = '') => { console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : '')); if (!ok) fails++; };
const call = async (p, opts = {}, token = '') => {
  const r = await fetch(base + p, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } });
  return { status: r.status, j: await r.json().catch(() => ({})) };
};
try {
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/api/public'); break; } catch { await new Promise(r => setTimeout(r, 100)); } }

  const pub = await call('/api/public');
  check('sample proof before PIN', pub.j.proof && pub.j.proof.sales > 0, JSON.stringify(pub.j.proof));

  const bad = await call('/api/login', { method: 'POST', body: JSON.stringify({ pin: '9999' }) });
  check('wrong PIN rejected', bad.status === 401);

  const owner = (await call('/api/login', { method: 'POST', body: JSON.stringify({ pin: '1234' }) })).j;
  const staff = (await call('/api/login', { method: 'POST', body: JSON.stringify({ pin: '1111' }) })).j;
  check('owner + staff login', owner.role === 'owner' && staff.role === 'staff' && staff.name === 'Arjun Mehta');

  const staffState = (await call('/api/state', {}, staff.token)).j;
  check('staff redacted (no cost)', staffState.items.every(i => i.cost === undefined) && staffState.entries.every(e => e.costAmount === undefined));
  const staffAutopsy = await call('/api/autopsy', {}, staff.token);
  check('staff blocked from Autopsy', staffAutopsy.status === 403);
  const staffImport = await call('/api/import', { method: 'POST', body: JSON.stringify({ rows: [] }) }, staff.token);
  check('staff blocked from import', staffImport.status === 403);

  const st = (await call('/api/state', {}, owner.token)).j;
  const bc = st.items.find(i => i.name === 'Butter Chicken');
  const gn = st.items.find(i => i.name === 'Garlic Naan');
  const bill = { kind: 'sale', clientId: 'test-bill-1', lines: [{ itemId: bc.id, qty: 2 }, { itemId: gn.id, qty: 1 }], payment: 'UPI' };
  const saved = (await call('/api/entries', { method: 'POST', body: JSON.stringify(bill) }, staff.token)).j;
  check('multi-item bill total ₹740', saved.saved === 2 && saved.total === 740, JSON.stringify(saved));
  const retry = (await call('/api/entries', { method: 'POST', body: JSON.stringify(bill) }, staff.token)).j;
  check('bill dedupe on retry', retry.saved === 0 && retry.duplicates === 1);
  const st2 = (await call('/api/state', {}, owner.token)).j;
  check('stock decremented', st2.items.find(i => i.id === bc.id).stock === bc.stock - 2 && st2.items.find(i => i.id === gn.id).stock === gn.stock - 1);

  const today = new Date().toISOString().slice(0, 10);
  const rows = [{ date: today, outlet: 'Spice Route Cafe', itemName: 'Hyderabadi Biryani', channel: 'Zomato', qty: 3, amount: 840 }];
  const imp1 = (await call('/api/import', { method: 'POST', body: JSON.stringify({ rows }) }, owner.token)).j;
  const imp2 = (await call('/api/import', { method: 'POST', body: JSON.stringify({ rows }) }, owner.token)).j;
  check('import + dedupe', imp1.saved === 1 && imp2.saved === 0 && imp2.duplicates === 1, JSON.stringify({ imp1, imp2 }));

  const a = (await call('/api/autopsy', {}, owner.token)).j;
  for (const k of ['yesterday', 'lastWeek']) {
    const c = a.comparisons[k];
    const itemSum = c.dims.item.reduce((s, d) => s + d.change, 0);
    check(`autopsy ${k} reconciles`, itemSum === c.change, `${itemSum} vs ${c.change}`);
  }
  check('autopsy biggest leak named', !!a.comparisons.lastWeek.biggestLeak, JSON.stringify(a.comparisons.lastWeek.biggestLeak));

  check('ported Muse sample: 10 items with units', st.items.length === 10 && st.items.every(i => i.unit)
    && !!st.items.find(i => i.name === 'Cold Coffee' && i.price === 180 && i.unit === 'glass')
    && !!st.items.find(i => i.name === 'Seasonal Soup'), st.items.map(i => i.name).join(','));
  check('sample proof orders + leak', pub.j.proof.orders > 50 && !!pub.j.proof.leakName, JSON.stringify(pub.j.proof));
  const staffAdd = await call('/api/staff', { method: 'POST', body: JSON.stringify({ name: 'Ravi', pin: '3333' }) }, owner.token);
  const ravi = (await call('/api/login', { method: 'POST', body: JSON.stringify({ pin: '3333' }) })).j;
  check('add staff PIN', staffAdd.status === 200 && ravi.role === 'staff' && ravi.name === 'Ravi');
  const editTarget = st2.entries.find(e => e.type === 'expense');
  const edited = await call('/api/entries/' + editTarget.id, { method: 'PUT', body: JSON.stringify({ amount: 999 }) }, owner.token);
  check('edit entry', edited.status === 200 && edited.j.entry.amount === 999);
  const soup = st.items.find(i => i.name === 'Seasonal Soup');
  const delItem = await call('/api/items/' + soup.id, { method: 'DELETE' }, owner.token);
  check('delete item', delItem.status === 200);

  // ---- hardening 1-7 ----
  // 3 staff scope: only own entries today, no cost anywhere
  const staffState2 = (await call('/api/state', {}, staff.token)).j;
  check('3 staff sees only own today entries', staffState2.entries.every(e => e.staff === 'Arjun Mehta' && e.date === today)
    && staffState2.entries.length < st2.entries.length, `${staffState2.entries.length} vs ${st2.entries.length}`);
  // 3 validation: negative expense / qty rejected; server date overrides client future date
  const negExp = await call('/api/entries', { method: 'POST', body: JSON.stringify({ kind: 'expense', category: 'X', amount: -500 }) }, owner.token);
  const negQty = await call('/api/entries', { method: 'POST', body: JSON.stringify({ kind: 'sale', lines: [{ itemId: bc.id, qty: -1 }] }) }, owner.token);
  check('3 negative amount/qty rejected', negExp.status === 400 && negQty.status === 400);
  const future = await call('/api/entries', { method: 'POST', body: JSON.stringify({ kind: 'expense', category: 'FutureTest', amount: 10, date: '2999-01-01' }) }, owner.token);
  const stF = (await call('/api/state', {}, owner.token)).j;
  check('3 server sets date (future client date ignored)', future.status === 200
    && stF.entries.some(e => e.category === 'FutureTest' && e.date === today));
  const offlineDate = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const off = await call('/api/entries', { method: 'POST', body: JSON.stringify({ kind: 'expense', category: 'OfflineTest', amount: 10, date: offlineDate, offline: true, clientTs: Date.now() - 86400000 }) }, owner.token);
  const stO = (await call('/api/state', {}, owner.token)).j;
  check('3 offline bill keeps original date within window', off.status === 200
    && stO.entries.some(e => e.category === 'OfflineTest' && e.date === offlineDate));
  // 5 entry speed: time 20 bills end-to-end (API; real-person timing is pilot work)
  const t0 = Date.now();
  for (let i = 0; i < 20; i++)
    await call('/api/entries', { method: 'POST', body: JSON.stringify({ kind: 'sale', clientId: 'speed-' + i, lines: [{ itemId: gn.id, qty: 1 }], payment: 'UPI' }) }, staff.token);
  const perBill = (Date.now() - t0) / 20;
  check('5 twenty bills timed', perBill < 1000, `${perBill.toFixed(1)}ms/bill API round-trip`);
  // 6 WhatsApp summary has sales/expenses/profit/restock
  const summ = (await call('/api/day-summary', {}, owner.token)).j;
  check('6 day summary complete', /Sales:/.test(summ.text) && /Expenses:/.test(summ.text)
    && /Profit:/.test(summ.text) && /(Restock:|Stock healthy)/.test(summ.text), summ.text.split('\n')[2]);
  // 4 audit + day lock
  const audit1 = (await call('/api/audit', {}, owner.token)).j;
  check('4 audit log records edits/creates', audit1.audit.some(a => a.action === 'entry.edit')
    && audit1.audit.some(a => a.action === 'entry.create'));
  await call('/api/setup', { method: 'POST', body: JSON.stringify({ mode: 'closeDay', date: today }) }, owner.token);
  const lockedEntry = await call('/api/entries', { method: 'POST', body: JSON.stringify({ kind: 'expense', category: 'Locked', amount: 10 }) }, owner.token);
  const todayEntry = stO.entries.find(e => e.date === today);
  const lockedDelete = await call('/api/entries/' + todayEntry.id, { method: 'DELETE' }, owner.token);
  check('4 closed day locks create+delete', lockedEntry.status === 409 && lockedDelete.status === 409);
  await call('/api/setup', { method: 'POST', body: JSON.stringify({ mode: 'reopenDay', date: today }) }, owner.token);
  const audit2 = (await call('/api/audit', {}, owner.token)).j;
  check('4 close+reopen audited', audit2.audit.some(a => a.action === 'day.close') && audit2.audit.some(a => a.action === 'day.reopen'));
  // 2 onboarding forces 6-digit PIN; sample PINs dead after; weak PIN rejected
  const weak = await call('/api/onboarding', { method: 'POST', body: JSON.stringify({ businessName: 'Test Shop', ownerPin: '123456', items: [{ name: 'Tea', price: 20, cost: 8, stock: 50 }] }) }, owner.token);
  const short = await call('/api/onboarding', { method: 'POST', body: JSON.stringify({ businessName: 'Test Shop', ownerPin: '1234', items: [{ name: 'Tea', price: 20, cost: 8, stock: 50 }] }) }, owner.token);
  check('2 weak/short owner PIN rejected at setup', weak.status === 400 && short.status === 400);
  const ob = await call('/api/onboarding', { method: 'POST', body: JSON.stringify({ businessName: 'Test Shop', ownerPin: '481516', items: [{ name: 'Tea', price: 20, cost: 8, stock: 50 }], staff: [{ name: 'Ravi', pin: '902104' }] }) }, owner.token);
  const demoDead = await call('/api/login', { method: 'POST', body: JSON.stringify({ pin: '1234' }) });
  const realOwner = (await call('/api/login', { method: 'POST', body: JSON.stringify({ pin: '481516' }) })).j;
  const realStaff = (await call('/api/login', { method: 'POST', body: JSON.stringify({ pin: '902104' }) })).j;
  check('2 demo PINs separate from real shop', ob.status === 200 && demoDead.status === 401
    && realOwner.role === 'owner' && realStaff.role === 'staff');
  // 2 lockout after 5 wrong (fresh IP via x-forwarded-for)
  let lastStatus = 0;
  for (let i = 0; i < 5; i++) {
    const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.9.9' }, body: JSON.stringify({ pin: '000001' }) });
    lastStatus = r.status;
  }
  const lockedLogin = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.9.9' }, body: JSON.stringify({ pin: '481516' }) });
  check('2 lock after 5 wrong PINs', lastStatus === 429 && lockedLogin.status === 429);
  // 7 service worker + manifest served; entry UI has no outlet/channel fields
  const sw = await fetch(base + '/sw.js'); const swText = await sw.text();
  const mf = await fetch(base + '/manifest.webmanifest');
  const home = await fetch(base + '/');
  const homeText = await home.text();
  check('7 offline SW + manifest', sw.status === 200 && swText.includes('ultron-shell') && mf.status === 200
    && homeText.includes("serviceWorker.register('/sw.js')"));
  check('5 outlet/channel cut from entry', !homeText.includes('outletIn') && !homeText.includes('channelIn'));
  check('index served, Muse UI ported', home.status === 200 && homeText.includes('Learn Ultron in 4 taps') && homeText.includes('nav class="mob"') && homeText.includes('Sample proof'));
} finally {
  srv.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
// 1 data safety: corrupt file is preserved untouched; daily snapshot exists
{
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-corrupt-'));
  const dataFile = path.join(dir2, 'data.json');
  fs.writeFileSync(dataFile, '{corrupt!!!');
  const srv2 = spawn('node', ['server.mjs'], { cwd: new URL('.', import.meta.url).pathname,
    env: { ...process.env, PORT: '18788', DATA_FILE: dataFile }, stdio: 'pipe' });
  try {
    let pub2 = null;
    for (let i = 0; i < 50; i++) { try { pub2 = await (await fetch('http://localhost:18788/api/public')).json(); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
    check('1 corrupt file preserved, app flags it', fs.readFileSync(dataFile, 'utf8') === '{corrupt!!!'
      && pub2 && pub2.corruptPreserved === true && fs.existsSync(dataFile + '.recovered.json'));
    const backups = fs.existsSync(path.join(dir2, 'backups')) ? fs.readdirSync(path.join(dir2, 'backups')) : [];
    check('1 daily snapshot written', backups.length >= 1, backups.join(','));
  } finally { srv2.kill(); fs.rmSync(dir2, { recursive: true, force: true }); }
}
console.log(fails ? `\n${fails} FAILURES` : '\nALL TESTS PASSED');
process.exit(fails ? 1 : 0);
