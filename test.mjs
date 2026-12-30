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

  const home = await fetch(base + '/');
  const homeText = await home.text();
  check('index served, Muse UI ported', home.status === 200 && homeText.includes('Learn Ultron in 4 taps') && homeText.includes('nav class="mob"') && homeText.includes('Sample proof'));
} finally {
  srv.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FAILURES` : '\nALL TESTS PASSED');
process.exit(fails ? 1 : 0);
