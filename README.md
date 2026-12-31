# Ultron — Mini-SAP (standalone)

Live app for small businesses: staff enter every sale / expense / stock move in the
website itself, owner sees sales, profit, low stock and **Revenue Autopsy**
(biggest money leak in rupees vs yesterday and vs same weekday last week).
No Excel needed day-to-day; Excel/CSV import and paste are there for old data.

Zero dependencies. One deployment = one business. Data = one JSON file.

## Run locally

```bash
node server.mjs          # http://localhost:3000
```

Sample business loads first. Default PINs — **change them in Day-Close → Staff & PINs before sharing**:
Owner `1234`, Staff `1111` (Arjun Mehta) / `2222` (Priya Nair). Staff see entry only,
never profit, cost, Autopsy or import.

## Put it live (pick one)

**Render / Railway / Fly / any Node host**
1. Push this folder to a GitHub repo, create a Web Service from it.
2. Start command: `npm start`. Node 18+.
3. Add a persistent disk and set env `DATA_FILE=/data/ultron-data.json`
   (without a disk, data resets on redeploy — do not skip this).
4. Host gives you an HTTPS link. That link is the product: send it to the client,
   they open it on any phone, enter PIN, start billing. Add to home screen = app feel.

**Your own VPS**
```bash
PORT=3000 DATA_FILE=/var/lib/ultron/data.json node server.mjs
```
Put nginx/Caddy in front for HTTPS + your domain. Run under pm2/systemd so it restarts.

## Per client

Deploy one copy per business (own link, own data file, own PINs), or reset a copy:
Dashboard → *Set up my business (5 min)* replaces the sample with your items/PINs.
Offer: free 7 days → ₹3,999 setup → optional ₹999/month.

## Backups

Owner: Day-Close → *One-tap backup* / *Restore backup*.
Also back up the `DATA_FILE` itself on the host.

## Honest limits

- Single-business per deployment; not multi-tenant SaaS yet.
- PIN login (hashed at rest), no per-user passwords/OTP. Fine for a shop counter;
  add real accounts before storing sensitive data at scale.
- Offline bills queue on the phone and sync when back online (dedupe by bill id).
- Very old binary `.xls` can't be read in browser — Save-As `.xlsx` or CSV.
- Keep the data file private; anyone with the file has the business data.

## Verify

```bash
npm test   # boots server on a temp data file, checks login, roles, multi-item
           # bill + stock, dedupe, import dedupe, Autopsy reconciliation
```

UI/theme/sample ported from the Muse Trial Dashboard Pro version (bottom tab bar,
compact 14px light theme, tutorial sample, Revenue Autopsy, onboarding), keeping
outlet/channel selectors, Excel/CSV/paste import and backup/restore.

## Hardening (2026-12-31, in priority order)

1. **Data safety** — Set `DATABASE_URL` (hosted Postgres, e.g. Render/Neon/Supabase)
   and state lives in table `ultron_state` (one JSONB row, upserted on every save).
   Without it, JSON file fallback: atomic tmp+fsync+rename, previous file kept as
   `.bak`, one snapshot/day in `backups/` (last 14 kept). **Fail closed:** data
   that exists but fails to load/validate (JSON file or Postgres row) is never
   overwritten and never replaced with sample data — the server shows a
   maintenance page (503), no login is possible, until restored + restarted.
   Owner should still download a backup daily (Day-Close → One-tap backup).
   Render free Postgres is attached via `DATABASE_URL` (expires 30 Jan 2027 —
   upgrade/renew before then or data is lost).
2. **Login** — Real shops: exactly 6-digit PINs (weak sequences/repeats rejected),
   forced at onboarding/go-real; sample PINs (1234/1111/2222) die when a real
   business is set up. 5 wrong PINs from one IP locks that IP 15 minutes —
   IP = last `X-Forwarded-For` entry (the one the host proxy appends; earlier
   entries are spoofable) — plus an overall limit: 20 wrong PINs from anywhere
   in 15 minutes locks all logins 15 minutes. Removing staff, changing any PIN,
   onboarding or resetting revokes the affected live sessions immediately.
   PINs stored scrypt+salt. Legacy short PIN on a real shop flags `mustChangePin`.
3. **Staff access** — Staff state = item list (no cost) + only their own entries
   for today; stock in/out entries carry no amount/cost for staff (amount would
   reveal unit cost), and the stock-save response omits its total for staff.
   Quantities are `Number()`-coerced before any stock arithmetic (a string
   `"5"` adds 5, never concatenates). Negative/zero amounts/quantities rejected.
   Server (Asia/Kolkata) sets entry date; offline-queued bills keep their
   original date within 3 days.
4. **Trust** — Audit log (who/when: entry create/edit/delete/import, item and
   staff changes, PIN change, day close/reopen, restore, login lockout) in
   Day-Close + `GET /api/audit`. Closing a day locks it: no create/edit/delete/
   import into a closed day until the owner reopens it (logged).
5. **Entry speed** — Outlet/channel fields cut from Quick Entry (one-counter
   defaults server-side). 20-bill API timing in tests (~13ms/bill locally);
   real-person 20-bill timing still needs the 7-day one-shop pilot.
6. **Owner value** — WhatsApp day summary (server-computed, `GET /api/day-summary`):
   sales vs yesterday, bills/avg, payment split, expenses, item cost, profit,
   top seller, restock list with quantities.
7. **Real offline** — Service worker (`/sw.js`) caches the app shell
   (network-first, cache fallback) + web manifest; API never cached, entries
   queue on-device and sync on reconnect.

No new features until 1–4 were done (they are, in code). Next: one shop, 7 days,
let what breaks decide the rest.
