# Admin dashboard

Web administration of one bank's installation: live view of a branch, branches, services,
counters and users, settings, the bank's look, customer texts, kiosk screens and printed
ticket, voice packs, TV screens and ads, statistics, audit log, client profile.

SvelteKit 2 + Svelte 5, built as a static single-page app and served by nginx at `/admin/`.
No Node at runtime, nothing loaded from the internet. It talks only to the API described in
[`contracts/`](../contracts/) (REST at the root of the server with a Bearer token, live updates through `GET /events` and
`GET /live`), as the Go API serves it.

Design and decisions: [`specs/002-admin-dashboard/`](../specs/002-admin-dashboard/)
(spec, plan, research, data model, routes and roles, deploy).

## Develop against the mock

Node 22 or later.

```bash
# terminal 1: the mock API (ticket simulator on)
cd contracts/mock-server && npm install && npm start

# terminal 2: the dashboard, on http://localhost:5173/admin/
cd admin && npm install && npm run dev
```

`npm run dev` first generates the TypeScript types from the contract
(`src/lib/api/generated/`, not committed). Vite forwards every path outside `/admin` to the
mock on port 8080, as nginx does to the Go API. Sign-in keeps the token in `localStorage`.

Seeded users, password `demo`: `super` (vendor), `admin` (bank admin), `manager` (Centrale),
`manager2` (Est), `viewer` (Centrale), `agent1` (counter).

Mock-only controls, for trying things out (the dashboard never calls them):

```bash
curl -XPOST localhost:8080/_mock/reset             # back to the seed
curl -XPOST localhost:8080/_mock/profile/bankA     # load a demo bank (also bankB)
curl -XPOST localhost:8080/_mock/burst -H 'content-type: application/json' \
     -d '{"count":20,"withinSec":5,"branchId":"br_central"}'
cd contracts/mock-server && npm run tail -- display # watch what a TV receives
```

## Tests

```bash
npm run check      # svelte-check against the generated contract types
npm test           # Vitest unit tests, including the offline build check (builds if needed)
npm run test:e2e   # Playwright: one spec per user story + the role matrix
```

The e2e run starts its own mock (`--no-sim`) on :8080 and the dev server on :5173, and resets
the mock before each test. Outside CI it reuses servers already running on those ports. To be
sure a run tests this tree (for example with another checkout running), give it a private
network:

```bash
unshare -r -n sh -c 'ip link set lo up && CI=1 npx playwright test'
```

First time only: `npx playwright install chromium`.

## Build

```bash
npm run build        # static files in build/
npm run build:check  # build, then fail if the first page's JS is over 300 kB gzip
```

`tests/unit/build-offline.test.ts` fails if any file in `build/` names a web address other
than XML namespace names and Svelte's error and docs links, which are message text only
(FR-038). `scripts/check-size.mjs` prints the size of each file the first page loads.

## Deploy

| What | Installed at |
|---|---|
| `build/` | `/usr/share/bank-queue/admin/` |
| `deploy/nginx-admin.conf` | `/etc/nginx/snippets/bank-queue-admin.conf` |

`build-iso.sh` builds the dashboard first (stopping if the build or the size budget fails;
without Node it reuses an existing `build/` with a warning) and puts it on the ISO;
`scripts/main.sh` installs it. The nginx site that proxies the API includes the snippet. That
site belongs to the backend: it proxies everything outside `/admin/` to the Go API, without
buffering `/events`, and allows request bodies of at least `520m` for ad uploads.
See [deploy.md](../specs/002-admin-dashboard/contracts/deploy.md).

## Manual checks

What the automated tests do not cover. Do them before a release, at 1280×720:

1. Every page in French and in Arabic: no horizontal scroll, no untranslated text, Arabic
   right to left.
2. An Arabic name inside a French page (a user's display name, a branch name) reads right
   to left within its line.
3. Upload a 400 MB MP4 ad: progress shows, Cancel stops it, nothing is added on the server.
4. Set the browser's clock an hour off: the times shown still match the server.

Also on the real hardware: an ad reaching a TV, a voice sample through the PC's speakers,
and the dashboard against the Go API once it exists.

## Last full run

2026-12-08, all 12 user stories, against the mock (quickstart.md):

| Check | Result |
|---|---|
| `npm run check` | 0 errors, 0 warnings |
| `npm test` | 398 tests passed (39 files), offline build check included |
| `npm run test:e2e` | 74 passed (12 story specs, role matrix for 5 roles) |
| `npm run build:check` | built; first page's JS 83 kB gzip of 300 kB |
| nginx snippet (Debian 13 nginx) | `/admin` → 301; deep links → `index.html`; hashed files cached a year, the rest `no-cache`; missing file 404 |
| ISO install step (`main.sh`, Debian 13 container) | 115 files in `/usr/share/bank-queue/admin/`, all world-readable; snippet installed |

The four manual checks were scripted for this run with Playwright, in Chromium:

1. All 19 pages in French and in Arabic at 1280×720: no horizontal scroll, no dictionary key
   shown as text, `dir="rtl"` in Arabic. Only format samples stay as they are (`#RRGGBB`,
   `A045`, the font sample `Aa أب`). One fix came out of it: a bank-wide page opened
   directly (`/profile`) showed an empty branch selector.
2. An Arabic display name on the French users page renders right to left (`<bdi>`, isolated)
   inside a left-to-right cell.
3. A 400 MB MP4 ad: progress shown (22% when cancelled), Cancel stopped it, the branch still
   had 2 ads.
4. Browser clock one hour ahead: the page showed 20:23:33, the server 20:23:34 (Algiers).

Not done here: the real hardware and the Go API (see Manual checks).
