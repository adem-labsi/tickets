# Implementation Plan: Admin Dashboard

> **Superseded in part (2026-12-08, constitution 2.0.0):** the API now matches the Go API: no
> `/api/v1` prefix, a Bearer token instead of the `bq_session` cookie, and `GET /events`
> (Server-Sent Events naming the changed table) plus `GET /live` instead of the WebSocket
> snapshot and numbered events. See `contracts/README.md` §2 and §6. What follows records the
> decisions as they were made.

**Branch**: `rania018/admin` (spec dir `002-admin-dashboard`) | **Date**: 2026-12-08 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/002-admin-dashboard/spec.md`

## Summary

`admin/` is a SvelteKit single-page app, built to static files and served by nginx under
`/admin/`. It talks only to the API in `contracts/` (REST through a typed client generated
from `openapi.yaml`, live data through one WebSocket per selected branch). Pages are gated
by a role table that mirrors the contract. Settings, texts and branding forms are built from
the server's definitions (`/settings/schema`, `/texts/catalog`), so new settings need no
dashboard change. Previews of the TV, kiosk and ticket are drawn by the dashboard from the
effective values being edited. The interface is in French, English and Arabic (RTL).
Logic (sync store, permissions, validation, contrast, voice sequence) is unit-tested with
Vitest; each user story's independent test runs end to end with Playwright against
`contracts/mock-server`.

Building it exposed five small gaps in the contract (structured validation errors, asset
reference details, a "new display" flag, Arabic setting labels, QR code variables). They are fixed in the
contract and the mock first ([contracts/contract-changes.md](contracts/contract-changes.md)),
as the spec's assumptions require.

## Technical Context

**Language/Version**: TypeScript 5 (strict), Svelte 5 (runes), SvelteKit 2, Vite. Node ≥ 22
on developer and ISO build machines only (same as the mock server); no Node at runtime.

**Primary Dependencies**: `@sveltejs/adapter-static` (SPA output), `openapi-fetch` (typed
REST client, ~6 kB). Dev only: `openapi-typescript` and `json-schema-to-typescript`
(types from `contracts/`), Vitest, Playwright, svelte-check. No UI kit, no chart library,
no i18n library (research R6, R15, R18).

**Storage**: None on the server side for this feature (the API owns all data). In the
browser: `localStorage` for the interface language and the last selected branch only.

**Testing**: Vitest (unit: stores, reducers, validators, pure helpers) + Playwright (e2e per
user story against the mock, Chromium). `svelte-check` for types. A parity test keeps the
three dictionaries complete (SC-008).

**Target Platform**: Recent desktop browsers (Chromium, Firefox, Edge; Safari not tested) on
the bank's LAN; screens ≥ 1280×720. Served by nginx on Debian 13 from the ISO.

**Project Type**: Web application (static SPA client of an existing API).

**Performance Goals**: sign-in to home < 2 s; live event visible < 2 s (SC-001); statistics
figures < 3 s; reconnect within 35 s of a server restart (SC-002); initial JS ≤ 300 kB gzip.

**Constraints**: fully offline (no CDN, no web fonts from the internet); contract-only
(FR-039); server clock is the time reference; RTL Arabic; uploads up to 500 MB with progress
and cancel; no client-specific literal anywhere (Principle VI).

**Scale/Scope**: 12 user stories, ~20 pages; 1–50 branches; ≤ ~2,000 tickets per branch per
day; 80 settings and ~70 texts today; tens of concurrent dashboard users per server.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Status |
|---|---|---|
| I. Contract-First | Types generated from `contracts/`; every call is a contract operation. Gaps found (CR-1..CR-6: validation details, asset refs, display `isNew`, Arabic labels, QR variables, superadmin-only look) are changed in `contracts/` + mock + mock tests first, on the contract branch, before the dashboard relies on them. Mock-only `/_mock/*` used only by e2e setup. | PASS |
| II. Offline-First | Static build, no external URLs, system fonts. Live store keeps last state, shows "not live", reconnects 1 s → 30 s backoff from a fresh snapshot. Times from server clock offset (`snapshot.serverTime`, `pong`, `/health`). Forms keep input when the server is unreachable. | PASS |
| III. REST changes / WS reports | All changes via REST. WS sends only `ping`/`resync`. Snapshot replaces state; events `id <= lastEventId` dropped. Today's tickets and stored setting values are fetched once per snapshot or when an event says they changed, never on a timer (research R4, R9). | PASS |
| IV. Testable without hardware | Everything runs against the mock on a dev machine. Sync, reconnect, permissions, validation, contrast and voice sequence have Vitest tests; each story's independent test is a Playwright spec. | PASS |
| V. Simplicity / footprint | No runtime Debian package added (nginx is already on the ISO). One small runtime JS dependency; no UI/chart/i18n libraries. Node only at build time. | PASS |
| VI. Client-Agnostic | The dashboard is itself neutral (its own UI texts are not per bank, per spec). Every bank value it shows or previews comes from effective settings, texts and assets. Previews use templates selected by `display.layout` / `kiosk.template`. Client profile export/import exposed (US12). | PASS |
| Product constraints | ar/fr/en + RTL; ticket preview never Arabic; agents refused; role checks in UI and server; audit visible; both one-branch and multi-branch servers (branch selector hidden for one). | PASS |

Post-design re-check (after research, data model, contracts): still PASS. The contract
changes (CR-1..CR-6) are additive except the shape of `validation_failed.details`, which no client parses
yet (TV and kiosk never receive 400s from these endpoints), and CR-6, which only narrows who may
change the bank's look.

## Project Structure

### Documentation (this feature)

```text
specs/002-admin-dashboard/
├── plan.md              # This file
├── research.md          # Phase 0: decisions R1–R20
├── data-model.md        # Phase 1: client-side state and view models
├── quickstart.md        # Phase 1: how to run and validate each story
├── contracts/
│   ├── contract-changes.md   # CR-1..CR-6: changes to contracts/ this feature needs
│   ├── routes-and-roles.md   # URL map, page/action × role matrix
│   └── deploy.md             # build output, base path, nginx site, ISO install
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
admin/
├── package.json  svelte.config.js  vite.config.ts  tsconfig.json  playwright.config.ts
├── README.md                       # dev, test against mock, build, manual checks
├── deploy/nginx-admin.conf         # location /admin/ + /api proxy snippet
├── scripts/gen-types.mjs           # contracts/ → src/lib/api/generated/ (git-ignored)
├── src/
│   ├── app.html  app.css           # logical CSS properties, tokens, RTL
│   ├── lib/
│   │   ├── api/      client.ts (openapi-fetch + 401/403 handling) errors.ts upload.ts (XHR)
│   │   ├── auth/     session.svelte.ts  permissions.ts (role table)
│   │   ├── live/     socket.ts (connect, backoff, ping) branchStore.svelte.ts reducer.ts tickets.ts
│   │   ├── time/     serverClock.ts  format.ts (branch timezone, Intl)
│   │   ├── i18n/     index.svelte.ts  fr.json en.json ar.json  errors.ts (code → key)
│   │   ├── settings/ resolve.ts (source level) dependsOn.ts validate.ts fields/*.svelte
│   │   ├── texts/    validate.ts (length, placeholders, no-ar for ticket.*)
│   │   ├── branding/ contrast.ts  fonts.ts (FontFace from assets)  assetRefs.ts
│   │   ├── preview/  TvPreview.svelte KioskPreview.svelte TicketPreview.svelte
│   │   ├── voice/    unzip.ts  sequence.ts  player.ts
│   │   ├── charts/   LineChart.svelte BarChart.svelte
│   │   └── ui/       Button Dialog ConfirmDialog Field Table Toast BranchSelector LiveBadge …
│   └── routes/
│       ├── +layout.ts (ssr=false)  +layout.svelte (shell, menu, branch, language)
│       ├── login/  agent/  no-branch/
│       ├── live/                         # US2
│       ├── setup/ branches/ services/ priorities/ counters/ users/   # US3
│       ├── settings/[group]/             # US4
│       ├── branding/ library/            # US5
│       ├── texts/                        # US6
│       ├── kiosk/  ticket/               # US7
│       ├── displays/ ads/ playlists/     # US8
│       ├── voice/                        # US9
│       ├── stats/                        # US10
│       ├── audit/                        # US11
│       └── profile/                      # US12
└── tests/
    ├── unit/   reducer tickets socket permissions i18n-parity settings texts contrast voice unzip …
    └── e2e/    us01-auth … us12-profile .spec.ts, fixtures/ (mock reset, login helpers)
```

Also touched:
- `contracts/` (`models.schema.json`, `openapi.yaml`, `settings.json`, mock `src/` + `test/`):
  CR-1..CR-6, on `rania018/client-config-contract`, then `rania018/admin` is rebased on it.
- `build-iso.sh` / `scripts/main.sh`: build `admin/` and install it plus the nginx snippet
  ([contracts/deploy.md](contracts/deploy.md)).
- `.gitignore`: `admin/build/`, `admin/.svelte-kit/`, `admin/src/lib/api/generated/`,
  `admin/test-results/`, `admin/playwright-report/`.
- `TODO`, `CLAUDE.md` layout list: add `admin/`.

**Structure Decision**: one new top-level component `admin/`, beside `tv-display/` and
`screen-manager/`. It is a standalone SvelteKit project served at `/admin/`; the coworker's
counter UI is a separate project at `/guichet/` that shares only the session cookie
(research R1). Pure logic lives in `src/lib/**.ts` so Vitest tests it without a browser.

## Complexity Tracking

No constitution violations. Nothing to justify.
