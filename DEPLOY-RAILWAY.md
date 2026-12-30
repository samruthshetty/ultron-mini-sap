# Ultron on Railway Hobby — exact steps (30 Dec 2026)

## Done by Jarvis
- Package verified: `npm test` 14/14 passed.
- `railway.toml` added (Nixpacks, `npm start`, healthcheck `/api/public`).
- Env PINs added: set `OWNER_PIN`, `STAFF_PIN_1`, `STAFF_PIN_2` before first boot
  and defaults (1234/1111/2222) never exist on the live link. Verified locally:
  custom owner PIN logs in, 1234 rejected.
- Zip refreshed: `~/workspace/your_files/ultron-mini-sap-standalone.zip`

## Blocked — needs Samruth (account/payment/browser)
1. GitHub: Muse GitHub App cannot create repositories (403 on create).
   Create private repo `ultron-mini-sap` at github.com/new (no README),
   then tell Jarvis — Jarvis pushes the files, or upload the zip contents yourself.
2. Railway: sign up / log in at railway.com with GitHub, upgrade workspace to
   Hobby ($5/month, card required). Jarvis cannot pay or create the account.
3. In Railway: New Project → Deploy from GitHub repo → `ultron-mini-sap`.
4. Service → Variables: `DATA_FILE=/data/ultron-data.json`,
   `OWNER_PIN=<new>`, `STAFF_PIN_1=<new>`, `STAFF_PIN_2=<new>`.
5. Service → Volumes: add volume, mount path `/data`.
6. Settings → Networking → Generate Domain. That is the live link.
7. Redeploy once after volume/variables, then test: sample proof, owner PIN,
   staff PIN (no profit), one multi-item bill, Day Close backup download.
   Send Jarvis the link — Jarvis verifies it live before any client sees it.

## Notes
- Without the volume, data resets on redeploy. Do not skip step 5.
- PIN env vars only seed a fresh data file; later PIN changes are in Setup.
- One deployment = one business. Per client: duplicate service + fresh volume + fresh PINs.
