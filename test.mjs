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
  check('owner + staff login', owner.role === 'owner' && staff.role === 'staff' && staff.name === 'Arjun');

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
  const rows = [{ date: today, outlet: 'Main', itemName: 'Biryani', channel: 'Delivery', qty: 3, amount: 840 }];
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

  const home = await fetch(base + '/');
  check('index served', home.status === 200 && (await home.text()).includes('Ultron'));
} finally {
  srv.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FAILURES` : '\nALL TESTS PASSED');
process.exit(fails ? 1 : 0);
