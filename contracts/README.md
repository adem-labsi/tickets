# Bank Queue: API contract (draft v1.1)

This folder is the agreement between the **Go backend** and its clients: the SvelteKit SPA (admin + guichet), the Qt TV display and the Qt kiosk.

**Status: DRAFT.** It has been updated with the client/coworker answers from 2026-12-08. Review it together; after that, any change to these files must be agreed by both sides.

| File | What it is |
|---|---|
| `models.schema.json` | Domain objects (Ticket, Counter, Branch, …), JSON Schema 2020-12. **Single source of truth.** |
| `openapi.yaml` | REST API (OpenAPI 3.1, 76 operations). Its `$ref`s point into `models.schema.json`. |
| `events.schema.json` | Live updates: event names on `GET /events` and the `GET /live` answer |
| `settings.json` | Registry of every per-client option (key, type, default, scopes, labels FR/EN) |
| `strings.json` | Catalog of every customer-facing text (TV, kiosk, printed ticket) with its ar/fr/en default |
| `mock-server/` | Node mock implementing all of the above in memory, plus a simulator and 48 contract tests |

## 1. Deployments: one branch or many

Some banks run **a server in each branch**; others run **one central server** that all branches connect to. The same API covers both:

- **Bank-wide:** services, priority categories, users, settings (global and per-service scopes), UI texts, branding assets.
- **Per branch:** counters, tickets, queues, displays, ads, playlists, and settings at the branch scope.
- **`branchId` on branch-scoped lists** (`?branchId=`). It is required only when the server hosts more than one branch, so a single-branch server works without it.
- **User access:** each user has `branchIds`. Empty means all branches (bank admins). The dashboard's branch selector lists `GET /branches`, which is already filtered to what the user can access.
- **Stats without `branchId`** aggregate every branch the caller can access. `by=branch` compares branches.

## 2. Core rules

1. **REST changes state; `/events` only says what changed.** Paths have no prefix (`/auth/login`, `/tickets`, …), as in the Go API.
2. **Events name a table.** `GET /events` is a Server-Sent Events stream. Each event is named after the table that changed (`tickets`, `counters`, `settings`, … see `events.schema.json#/$defs/EventName`) and carries no data. A `: keep-alive` comment comes every 25 s. Events are not filtered by branch.
3. **Read again, never apply.**
   - On connect, on every reconnect and after each event, a client reads `GET /live?client=…&branchId=…` and replaces its state with the answer. Pages that show a list (users, ads, …) read that list again when its table is named.
   - Several events in a row may be answered by one read (wait ~100 ms, then read once).
   - Clients never read on a timer: only on connect, reconnect or an event.
   - Missed events are not replayed: the read after a reconnect is complete by itself.
4. **TVs.** A display reads `/live` with its `displayKey` (an unknown key registers a new display). It is online while its `/events?monitor=<displayKey>` stream is open. Commands from the dashboard come in `commands` of its next `/live` read, each once. New calls to announce are the `recentCalls` entries (`ticketId` + `calledAt`) it has not seen yet; the first read after start announces nothing.
5. **Bank-wide changes** (settings and texts at global scope, assets, services) are named once; every branch reads again.
6. **No envelope:** `event: tickets` then an empty `data:` line.
7. **Errors:** `{ "error": { "code": "queue_empty", "message": "...", "details": … } }`. UIs translate by `code`; `message` is English, meant for logs.
   - `400 validation_failed`: `details` is a list of `ValidationIssue` (`path`, `code`, `params`), one per invalid field, all at once. UIs point at the field by `path` and translate by issue `code` (with `params` such as `min`/`max`, `allowed`, `maxLength`). Unknown issue codes get a generic "invalid value" message.
8. **Time: there is no NTP** (timesyncd is disabled). The server clock is the only reference.
   - Every timestamp is set by the server.
   - Clients use `serverTime` of each `/live` answer (and `GET /health`) to correct their clock for the on-screen time and for ad schedules.
   - The admin should be able to see the server time (and fix it in the wizard).

## 3. Ticket lifecycle

```
           issue                 call-next / call-ticket        start              complete
 (kiosk) ───────▶ waiting ───────────────────────────▶ called ─────────▶ serving ───────────▶ done
                    ▲  ▲                                 │ │  ▲recall                 │
                    │  └──────── transfer (new service) ─┘ │  │                      │ transfer
                    │                                      │  └─ autoRecall timer     ▼
                    └──── miss: reinsert / moveToEnd ──────┤                       waiting (other service)
                                                           ▼
                                   miss: cancel / autoRecall exhausted ─▶ missed (final)
                                   miss: grace ─▶ missed + graceUntil ──call-ticket──▶ called
                                                       └── expires ─▶ cancelled
 any non-final ──cancel / queue reset / day close──▶ cancelled
```

- Pressing "call next" while the current ticket is `serving` completes it first. While it is still `called`, the server answers `409 current_ticket_active`.
- Outside opening hours or on a holiday, `POST /tickets` answers `409 branch_closed` (only when `hours.enforce` is on). Kiosks can check `GET /branches/{id}/status` to show a "closed" screen.

## 4. Missed-call policies (`missedCall.policy`)

Each bank chooses one, and can override it per service:

| Policy | What happens when the agent presses "miss" | Related settings |
|---|---|---|
| `cancel` | Ticket is final (`missed`) | none |
| `autoRecall` | Server re-announces every *X* s, up to *N* times, then `missed` (`autoRecallExhausted`) | `autoRecallCount`, `autoRecallIntervalSec` |
| `grace` *(default)* | `missed` with `graceUntil`. If the customer comes back, the agent uses `call-ticket`. After the deadline it is `cancelled`. | `graceMinutes` |
| `reinsert` | Back to `waiting`, placed after *N* people | `reinsertAfter`, `maxRequeues` |
| `moveToEnd` | Back to `waiting` at the end of the queue | `maxRequeues` |

## 5. Settings (what the admin chooses)

- Definitions are in `settings.json` (80 settings) and served by `GET /settings/schema`. **The dashboard builds its forms from this list.**
- **Resolution order:** service → branch → global → default.
- **`audience`** controls who receives a value. **`dependsOn`** hides fields that don't apply.
- **`editRole`** is the lowest role that may change a setting (absent = `bank_admin`). The bank's look (`brand.*`, `theme.*`, `ticket.logo`) is `superadmin`: the vendor sets it once, bank admins see it read-only. The same goes for the asset kinds only those settings use (`logo`, `logoMono`, `background`, `font`, `ticketLogo`).
- **`variables`** lists the `{tokens}` a text setting may contain (e.g. `ticket.qrContent`: `{ticketId}`, `{number}`, `{branchCode}`, `{serviceCode}`, `{issuedAt}`). Other tokens are rejected (`unknown_variable`).
- **`PATCH /settings` is atomic.** Sending `null` clears a value at that scope.
- **Deprecated keys** carry `replacedBy`: they always read the new key's value and cannot be set. `display.primaryColor` / `display.accentColor` now follow `theme.primary` / `theme.accent`.
- **Per-display overrides:** each display can override `display.*` and `announcement.*` through `layoutOverrides` (not assets, not deprecated keys). Example: the hall screen uses `adsLeft`, the floor-1 screen uses `callsOnly`.

| Group | Highlights |
|---|---|
| `missedCall.*` | The 5 policies above |
| `numbering.*` | Start number, digits, daily reset, max per day (per service) |
| `priority.*` | none / categories (by weight) / 1 priority every N |
| `transfer.*` | Allowed or not, front or back of the target queue |
| `announcement.*` | Chime + voice; languages **and their order** (ar/fr/en); repeat; say the counter number or not; volume; ad volume during the announcement; an uploaded **voice pack per language** |
| `display.*` | **Layout** (`adsLeft`, `adsRight`, `adsTop`, `adsFullscreen`, `callsOnly`); last call **per service** or last N; languages; side-by-side or alternating; digits; colors; ticker; clock |
| `ticket.*` | Printed languages (**FR/EN only, never Arabic**), position, estimated wait, header and footer; logo, paper width (58/80 mm), **which blocks and in what order**, QR code content |
| `hours.*` | Weekly hours (several ranges per day), holidays, enforcement, stop issuing N minutes before closing |
| `dayClose.*` | Auto-close time, what happens to unserved tickets |
| `brand.*` | Bank name, colour and light logos, background image, fonts for Latin and Arabic text (bank-wide) |
| `theme.*` | The full palette every app uses: primary, accent, background, surface, text colours, success/warning/danger |
| `kiosk.*` | Layout template (grid, list, large buttons), languages and default, welcome message and screen, idle timeout, waiting count / estimated wait on buttons |
| `retention.*` | Days to keep tickets and the audit log (0 = forever) |

## 5b. Client branding (Constitution Principle VI)

One installation serves one bank, and the same build serves every bank. Nothing client-specific is in code: it is all data the admin sets.

- **Assets** (`/assets`) are the bank's files: `logo`, `logoMono`, `ticketLogo`, `icon`, `background`, `font`, `voicePack`.
  - The server detects the file type from the content and checks it against the kind (see `AssetKind`). Max 20 MB.
  - A voice pack is a zip with `pack.json` at its root, in the same format as `tv-display/voice/<lang>/pack.json`. The server rejects it if `lang` differs from the upload's `language` or if a listed clip is missing.
  - Settings of type `asset` and `Service.icon` point to assets by id. An asset still in use cannot be deleted (`409 asset_in_use`, `details` lists each `AssetReference`: a setting at a scope, or a service icon). Likewise `ad_in_use` gives `details.playlistIds` and `playlist_in_use` gives `details.displayIds`.
  - Every `/live` answer carries `assets`; `assets` is named on `/events` when the list changes.
- **Settings** hold the rest: `brand.*`, `theme.*`, `kiosk.*`, the `ticket.*` template and `announcement.voicePack.*` (see section 5). Apps take every colour, font, logo and layout choice from them.
- **Texts:** every fixed text a customer sees is in `strings.json` with its default. The admin overrides any of them per language, bank-wide or per branch (`GET/PATCH /texts`).
  - Resolution per language: branch override → global override → catalog default. `null` removes an override.
  - Checks: length ≤ `maxLength` (so layouts hold), the same `{placeholders}` as the default, and no Arabic for `ticket.*` (printed).
  - Apps embed `strings.json` as defaults, read `texts` of `/live` (filtered by audience) and read it again when `texts` is named.
  - Staff UIs (dashboard, guichet, wizard) are not in the catalog: they keep their own translations.
- **Layout templates** are built into the apps once and picked by a setting: `display.layout` for the TV, `kiosk.template` for the kiosk.
- **Client profile:** `GET /client-profile/export` downloads the bank's whole configuration as one zip: global settings, global text overrides, services and assets (`ClientProfile`). `POST /client-profile/import` loads it on another installation, offline.
  - Use `?dryRun=true` first: it returns the list of changes without applying anything.
  - Everything is validated before anything is applied. Identical assets are reused, services are matched by code, and global values missing from the profile go back to their defaults.
  - Branches, counters, users, displays, ads and branch-level values are not part of a profile.

## 6. Authentication and roles

**Who authenticates how:**

| Client | How |
|---|---|
| Dashboard, guichet (SPA) | `POST /auth/login` returns `{token, expires_at, user}`. Every call sends `Authorization: Bearer <token>`; the session lasts 12 h. `GET /events` needs no token. |
| TV display (Qt) | **No auth.** Reads `GET /live?client=display&branchId=…&displayKey=…` and listens to `GET /events?monitor=<displayKey>`. An unknown key **auto-registers** a new display (`isNew: true`), which the admin then names and assigns a playlist in the dashboard; the first edit clears `isNew`. Optional headers: `X-Device-Name`, `X-App-Version`. |
| Kiosk (Qt) | **No auth.** `POST /tickets` with `branchId`; reads services, queues and branch status. |

> No auth for devices was the decision, because the devices sit on the branch LAN. The consequence is that **any machine on that LAN can issue tickets and read the queues.** No personal data is exposed. If a bank objects, restrict device endpoints by IP in nginx; the API shape doesn't change.

**Roles:**

| Role | Can do |
|---|---|
| `viewer` | Read live state, agents' names (`GET /agents`) and stats of their branches |
| `agent` | Counter actions on **their own** counter only |
| `branch_manager` | All counters of their branches, queue reset, displays, ads, playlists, audit |
| `bank_admin` | + branches, services, counters, priority categories, users, settings, UI texts, service icons, voice packs, client profile, **per-agent stats**, agent column in exports |
| `superadmin` | + create other admins, **the bank's look**: settings with `editRole: superadmin` (`brand.*`, `theme.*`, `ticket.logo`) and their assets (us, the vendor) |

## 7. Notes for clients

**Qt TV display:**
- Keep the last `/live` answer as the local model; read it again after each event and after a reconnect.
- **Announcements:** each `recentCalls` entry not seen yet (by `ticketId` + `calledAt`) is a call; put them into a FIFO, oldest first, and play them one at a time, never overlapping. The first read after start only marks entries as seen. Test with `npm run burst`.
- **Layout:** read `display.layout`. For `display.recentCallsMode = perService`, show `queues[].lastCall` (one row per service).
- **Ads:**
  - Download each `ad.url` to disk, keyed by `ad.sha256`, and verify the hash. Downloads support `ETag`/`304` and `Range`.
  - Play only from the cache, so ads continue when the server is down.
  - Build each cycle from `weight` (an item with weight 3 plays 3 times per cycle, spread out) and `schedule` (dates, weekdays, time window). Evaluate both with server-corrected time.
- **Branding assets:** cache the files your settings reference (logo, fonts, voice packs) the same way as ads: keyed by `sha256`, verified, used from disk. When `assets` is named, fetch what is new.
- **Key:** use a stable `displayKey`, e.g. `/etc/machine-id` plus the output name (`HDMI-A-1`).
- **Reconnect:** keep the last state, show an "offline" dot, reconnect with backoff (1 s → 30 s), then read `/live` again. 45 s without a byte (event or keep-alive) means the stream is lost.

**SvelteKit SPA (admin + guichet):**
- One `/events` stream; the selected branch's state comes from `/live` and is read again after each event. Switching branch means one new `/live` read.
- Keep the token where a reload finds it (the admin uses `localStorage`) and drop it on `401`.
- In development, proxy the API paths (everything outside the SPA's own path) to the mock, so the SPA and the API share one origin.
- In production, nginx serves the static builds under their own paths (`/admin/`, …) and proxies the rest to Go. It must not buffer `/events` (Go sends `X-Accel-Buffering: no`).

## 8. What the Go backend must match

- [ ] Every endpoint in `openapi.yaml`, with the same error `code`s
- [ ] Live updates: `/events` names every table a call changed; `/live` with audience filtering, display auto-registration and commands delivered once; displays online while their `?monitor=` stream is open; keep-alive every 25 s
- [ ] What `go-api-mismatches.md` lists as still different
- [ ] Policy behaviour from sections 3–5. The mock's `src/state.mjs` is a readable reference.
- [ ] The tests in `mock-server/test/` can later run against the real backend as a conformance suite

## 9. Decisions recorded (2026-12-08)

- **Counter (guichet) UI:** a web page in the SvelteKit SPA, built by the coworker.
- **Database:** PostgreSQL.
- **Deployments:** per-branch servers *or* one central server, depending on the bank. Some banks won't share their architecture, so both must work.
- **API:** REST + Server-Sent Events, JSON. The mock and contract are owned by me. No versioning scheme was decided.
- **Changed 2026-12-08, to match the Go API:** no `/api/v1` prefix; Bearer token instead of the `bq_session` cookie; `GET /events` naming the changed table plus `GET /live` instead of the WebSocket (snapshot and event ids). The rest is listed in `go-api-mismatches.md`.
- **TV:** connected by HDMI, no auth.
- **Ticket printing:** never in Arabic.
- **Clocks:** NTP is disabled.
- **Ads:** cached locally on the machine that drives the TV. Videos, managed per branch for now, with weight and schedules.
- **Updates:** fully offline (no internet).
- **Qt:** LGPL. **Repo:** monorepo.
- **Services to start with:** cash withdrawal, account opening, loans, money transfer. The admin can add more.
- **Stats:** all metrics, Excel export, per-agent figures for admins only.
- **Bank settings:** each bank sets its own hours, holidays and data retention.
- **Audit log:** required for admin actions.
- **Personal data:** none on tickets.

## 10. Still open

- **Screens on one machine:** the decision is to keep Cage (no Weston) and run two Qt apps, the kiosk and the TV. One Cage instance can't be pinned to one screen, and two Cage instances can't share one graphics card, so one Cage runs in `extend` mode with `bq-screen-manager` inside it, a small Qt Wayland compositor that puts the kiosk app on the touchscreen and the TV app on HDMI (see `screen-manager/README.md`). Still to check on the real machine: touch mapping and HDMI sound.
- Ad storage on the server side (disk path, size limit) and how ads reach branches when the server is central.

Answered 2026-12-08: the kiosk talks **only to the API** (never directly to Postgres). "Monitor Preview" in the Qt TODO is the TV screen. Security hardening of the ISO comes later.
- How retention is enforced (nightly purge job?), and whether exports must be kept.
