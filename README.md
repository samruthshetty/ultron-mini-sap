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
