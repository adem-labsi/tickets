# Mock server

An in-memory implementation of the contract in `..` (REST + WebSocket). It also runs a simulator that plays a bank day. Use it to build the dashboard and the TV display before the Go backend exists.

```bash
npm install
npm start                 # http://localhost:8080, simulator on at x10 speed
npm start -- --no-sim     # nothing happens unless you call the API
npm start -- --speed 60   # faster simulated day
npm test                  # 48 contract tests (every WS message and error body is schema-validated)
npm run tail -- display   # print live events as a display sees them (or: dashboard, kiosk; --branch br_east)
npm run burst -- 20 5     # 20 calls within 5 s: tests the display's announcement queue
```

Requires Node 22 or newer. Run `npm run lint:openapi` to lint `openapi.yaml` with Redocly (it is downloaded through npx).

## Logins and devices

| Who | How |
|---|---|
| Users | Password `demo` for all. `super` (the vendor, the only one who can change the bank's look), `admin` (all branches), `manager` and `viewer` (Centrale), `manager2` (Est), `agent1`–`agent5` (Centrale, counters 1–5), `agent6`–`agent7` (Est). |
| Display | No auth: `ws://localhost:8080/api/v1/ws?client=display&branchId=br_central&displayKey=dev-display-hall`. Any new key auto-registers a display. |
| Kiosk | No auth: `POST /api/v1/tickets {"branchId":"br_central","serviceId":"svc_cash"}` |

## Seed data

- **2 branches:** `br_central` (5 counters; counter 5 starts closed) and `br_east` (2 counters).
- **4 bank-wide services:** A Retrait d'espèces, B Ouverture de compte, C Crédit, D Envoi d'argent (FR/EN/AR names).
- **3 priority categories.**
- **Per branch:** 2 placeholder image ads and a playlist with weights and a morning-only item.
- **Displays:** `dsp_hall` and `dsp_floor1` (with a `callsOnly` layout override) in Centrale, and `dsp_east` in Est.
- **14 days of deterministic history**, so the stats pages have data. Friday and Saturday are off.
- **Opening hours are not enforced** in the mock (`hours.enforce=false` globally), so the simulator runs at any hour.

## Mock-only endpoints (not part of the contract)

| Endpoint | Body |
|---|---|
| `GET  /api/v1/_mock/info` | Simulator state, branches, dev display keys, users |
| `POST /api/v1/_mock/sim` | `{"running": true \| false, "speed": 30}` |
| `POST /api/v1/_mock/burst` | `{"count": 20, "withinSec": 5, "branchId": "br_central"}` |
| `POST /api/v1/_mock/close-day?branchId=…` | Runs the end-of-day close (all branches if omitted) |
| `POST /api/v1/_mock/reset` | Back to seed data |
| `POST /api/v1/_mock/profile/bankA` (or `bankB`) | Imports a demo client profile: name, logos, background, theme, kiosk settings, a text override. Switch between the two to see every client change with no rebuild |

## Layout

```
src/contracts.mjs   loads ../*.json schemas, validators (Ajv)
src/state.mjs       Store (bank-wide) + Branch: queue logic, policies, hours, settings, texts, assets, stats  ← reference for the Go backend
src/zip.mjs         tiny ZIP writer/reader (Excel export, voice packs, client profiles)
src/profile.mjs     client profile export/import
src/xlsx.mjs        minimal Excel writer for /stats/export
src/http.mjs        REST routes, auth, roles
src/ws.mjs          WebSocket hub (snapshot, event ids, per-branch delivery, display registration)
src/simulator.mjs   fake customers and agents
src/seed.mjs        seed data, placeholder PNGs, history, demo client profiles
test/               contract tests
```

## Limits

- **Everything is in memory**, so it is lost on restart.
- **Timers are compressed** by `--speed`. Grace periods and auto-recall intervals run faster, and so does the simulated day.
- **Uploads are not checked for codec.** Uploaded videos are not probed, so any MP4 is accepted. Asset types are only sniffed from the first bytes; fonts and images are not parsed, and voice clips are not checked to be valid WAV.
- **Retention settings are stored but not enforced.**
