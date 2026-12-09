# Research: Admin Dashboard

> **Superseded in part (2026-12-08, constitution 2.0.0):** the API now matches the Go API: no
> `/api/v1` prefix, a Bearer token instead of the `bq_session` cookie, and `GET /events`
> (Server-Sent Events naming the changed table) plus `GET /live` instead of the WebSocket
> snapshot and numbered events. See `contracts/README.md` §2 and §6. What follows records the
> decisions as they were made.

Phase 0 decisions. Each one: **Decision**, **Rationale**, **Alternatives considered**.
No open NEEDS CLARIFICATION remain.

## R1. Where the dashboard lives, and how it relates to the counter UI

- **Decision**: a standalone SvelteKit project in `admin/` at the repo root, served at
  `/admin/`. The coworker's counter (guichet) UI is its own project at `/guichet/`. Both are
  same-origin behind nginx, so the `bq_session` cookie set by `POST /auth/login` works for
  both. An agent who signs in to the dashboard is shown a page linking to `/guichet/`.
- **Rationale**: the spec says the two share only sign-in. Separate projects let each owner
  build, test and release without touching the other's code or waiting on them; the
  contract is already the shared layer. A top-level folder matches `tv-display/` and
  `screen-manager/`.
- **Alternatives**: one SvelteKit app with `/admin` and `/guichet` route groups (as the
  contract README loosely says "the SPA"): shared shell and login code, but couples two
  people's schedules and reviews on one package; can be merged later if useful. A shared
  `packages/` workspace for API types: premature with two consumers that each generate
  types from `contracts/` in one command.

## R2. SPA output

- **Decision**: `@sveltejs/adapter-static` with `fallback: 'index.html'`, `ssr = false` in
  the root layout, `paths.base = '/admin'`. nginx `try_files $uri /admin/index.html`.
  Hashed files under `_app/immutable/` are cached forever; `index.html` is `no-cache`.
- **Rationale**: Principle V forbids server-side Node at runtime; an SPA is what the contract
  README assumes (cookie auth, one WebSocket store).
- **Alternatives**: prerendered pages (nothing to prerender: every page depends on the
  signed-in user); plain Svelte + a router (SvelteKit gives routing, code-splitting and the
  dev proxy for free).

## R3. Contract types and REST client

- **Decision**: `npm run gen` (run by `predev`, `prebuild`, `pretest`) generates
  `src/lib/api/generated/openapi.d.ts` with `openapi-typescript` (it follows the `$ref`s into
  `models.schema.json`) and `ws.d.ts` from `ws-events.schema.json` with
  `json-schema-to-typescript`. Generated files are git-ignored. Calls go through
  `openapi-fetch`, so a path, parameter or body that drifts from the contract fails
  `svelte-check`. A wrapper adds: JSON error parsing into `ApiError {status, code, details}`,
  401 → sign-in redirect, 403 → refresh session and toast.
- **Rationale**: FR-039 ("only the operations of the contract") becomes a compile-time check.
  Not committing generated files follows CLAUDE.md.
- **Alternatives**: hand-written types (drift silently); a full generated SDK (heavier, and
  still needs the error wrapper).

## R4. Live data: one WebSocket store per selected branch

- **Decision**:
  - `socket.ts`: opens `/api/v1/ws?client=dashboard&branchId=…`; sends `ping` every 20 s;
    if no message for 45 s, closes and reconnects; backoff 1, 2, 4, 8, 16, 30, 30 … s,
    reset after a snapshot. On close it checks `GET /auth/me`: 401 sends the user to
    sign-in (the WS upgrade status is not visible to browsers).
  - `reducer.ts` (pure): `snapshot` replaces the state; events with `id <= lastEventId` are
    dropped, others applied and `lastEventId` advanced; id-less messages (`display.status`,
    `pong`, `error`) applied without id checks.
  - Today's tickets are not in the snapshot. After each snapshot the store reads
    `GET /tickets?branchId=…` (all pages, `limit=500`) and merges: events that arrive during
    the read are buffered and applied after it, upserting by ticket id. A ticket event
    always carries the full `Ticket`, so applying it twice is harmless.
  - `day.closed` → empty the ticket list (the server cancels or keeps per settings; the
    next events or snapshot say so).
  - Store status: `connecting | live | offline` with `since`; the last state is kept while
    offline (FR-008). Switching branch closes the socket and opens a new one.
- **Rationale**: Principle III and the contract README §7. One read per snapshot is part of
  taking the server's full state, not polling.
- **Alternatives**: polling `/tickets` (forbidden); asking the contract to add today's tickets
  to the snapshot (heavier for every TV and kiosk, which do not need them).

## R5. Session, roles and branch access

- **Decision**: boot calls `GET /auth/me` and `GET /branches` (already filtered by access).
  `permissions.ts` holds the role table of contract README §6 as data
  (`can(role, action)`), and both the menu and every action button use it; see
  [contracts/routes-and-roles.md](contracts/routes-and-roles.md). Agents get the `/agent`
  page only. Any 401 → `/login?next=<current path>`; after sign-in the user returns there.
  Any 403 → toast in the user's language, then refresh `/auth/me` and `/branches`; if the
  current branch is gone, switch to the first accessible branch or `/no-branch`.
  One branch → no selector. The selected branch is kept in the URL (`?branch=`) and in
  `localStorage`.
  Rights on single settings and asset kinds come from `SettingDefinition.editRole`
  (CR-6), read from `/settings/schema`, so the bank's look (`brand.*`, `theme.*`,
  `ticket.logo`) is read-only below superadmin without a second list in the dashboard.
- **Rationale**: SC-007 needs forbidden actions absent from the UI; the server still refuses
  them. Keeping the table as data makes the e2e role matrix a loop.
- **Alternatives**: deriving rights from 403s by trial (bad UX); a permissions endpoint
  (not in the contract and not needed: roles are fixed).

## R6. Interface languages and RTL

- **Decision**: a small store (`i18n/index.svelte.ts`) with three flat JSON dictionaries and
  `t(key, params)` using `Intl.PluralRules`. `<html lang dir>` follows the language. CSS uses
  logical properties only (`margin-inline-start`, `inset-inline-end`, …); directional icons
  flip with `:dir(rtl)`. User-entered or server names are wrapped in `<bdi>` / `dir="auto"`
  so an Arabic name stays RTL inside a French page. Choice order: `localStorage`, then the
  effective `ui.defaultLanguage` (read after sign-in from the snapshot settings), then the
  browser language, then French. Numbers use Latin digits in all three languages (staff
  read ticket numbers like `A045`). A Vitest test fails if any key is missing in one
  dictionary. Labels of settings come from the definitions (`label`, `description`,
  `options[].label`), falling back to French when a language is missing; CR-4 adds Arabic.
- **Rationale**: FR-004, SC-008, Principle V (no library needed for ~600 keys).
- **Alternatives**: Paraglide / svelte-i18n (fine, but a dependency and build step for
  little gain).

## R7. Time

- **Decision**: `serverClock.ts` keeps `offset = serverTime − Date.now()` from the snapshot and
  each `pong`; before any socket (sign-in, stats pages) it uses `GET /health`. "Now" is always
  `Date.now() + offset`. Dates are formatted with `Intl.DateTimeFormat` in the branch's
  `timezone` (bank-wide pages: the first branch's timezone, stated on the page). The server
  time is shown in the footer.
- **Rationale**: Principle II, FR-009, edge case "server and browser clocks differ".
- **Alternatives**: browser time (wrong without NTP).

## R8. Settings forms built from definitions

- **Decision**: `GET /settings/schema` once per session; one page per `group`. Each
  `SettingType` maps to one field component (boolean, integer/number with min/max/unit, enum,
  enumList with order, i18nText, color, time, weeklyHours, holidays, asset picker filtered by
  `assetKinds`/`assetLanguage`). Definitions with `replacedBy` are never shown;
  `dependsOn` is evaluated on the effective value including unsaved edits. A level picker
  (bank / branch / service, only those in `scopes` and the user's access) selects the scope.
  The source of each value is computed from the stored `values` of the scopes above
  (`GET /settings` for global, branch and service as needed): first scope with a stored
  value, else "default". "Use the level above" sends `null`. Save sends only changed keys in
  one `PATCH` (atomic on the server). Client checks (min/max, required languages, time range
  order, enum membership) run as the user types; server `validation_failed` details
  (CR-1) are mapped back to fields by `path`.
- **Rationale**: FR-017..FR-020: a new setting in `settings.json` appears with no dashboard
  change, as long as its type is one of the twelve.
- **Alternatives**: hand-written forms per group (fails FR-017); JSON-schema form library
  (heavier, does not know scopes, sources or `dependsOn`).

## R9. Concurrent edits

- **Decision**: settings, texts and branding pages listen to `settings.changed` /
  `texts.changed` / `assets.changed` from the branch store. For keys that are not edited
  locally, the page re-reads the stored values of its scope (one read per event). For keys
  with unsaved local edits, a banner names the setting and offers "keep my edit" or "take
  the new value". Last save wins on the server.
- **Rationale**: spec edge cases on simultaneous edits; no polling.
- **Alternatives**: optimistic locking with versions (not in the contract, not required).

## R10. Customer texts editor

- **Decision**: `GET /texts/catalog`, `GET /texts?scope=global` and, for a branch,
  `GET /texts?scope=branch&scopeId=…`. One row per key: screens from `audience`, defaults per
  language, current wording and source level. Checks while typing mirror the server: length
  in UTF-16 code units (`string.length`, as the mock does) ≤ `maxLength`; the set of
  `{placeholders}` equal to the French default's; no Arabic field for `ticket.*`
  (and generally for any key whose default has no `ar`). Search over key and every language;
  filter by screen and "changed only". Arabic inputs have `dir="rtl"` and `lang="ar"`.
- **Rationale**: FR-026..FR-028; same rules as `checkTextValue` in the mock so the client
  never accepts what the server refuses.
- **Alternatives**: grapheme counting (would disagree with the server).

## R11. Previews (TV, kiosk, ticket)

- **Decision**: three Svelte components that take `effective` (settings merged with unsaved
  edits), `texts`, `services`, `assets` and draw an approximation: TV layouts by
  `display.layout`, kiosk by `kiosk.template`, ticket by `ticket.fields` order at
  `ticket.paperWidthMm` (drawn at `mm × 96 / 25.4` px, scaled to fit, with the real width
  labelled). Fonts are loaded from asset URLs with the `FontFace` API and scoped to the
  preview. The ticket preview uses only `fr`/`en` from `ticket.languages` (never Arabic,
  whatever the kiosk languages are). Sample data (ticket `A045`, counter 3) comes from the
  first real service and counter of the branch.
- **Rationale**: FR-023, FR-029, FR-030; the spec accepts approximations.
- **Alternatives**: embedding the real TV/kiosk apps (Qt, not available in a browser).

## R12. Contrast warnings

- **Decision**: `contrast.ts` implements WCAG 2.1 relative luminance and contrast ratio. The
  pairs checked, and the screens each pair affects (from the settings' `audience`):
  `theme.text`/`theme.background`, `theme.text`/`theme.surface`,
  `theme.textOnPrimary`/`theme.primary`, `theme.textOnAccent`/`theme.accent`. Below 4.5:1 → a
  warning naming both colours and the screens; saving is allowed (FR-024).
- **Rationale**: a fixed, documented list of pairs is testable; the template keys are fixed
  by the contract.
- **Alternatives**: computing every possible pair (noise).

## R13. Uploads

- **Decision**: `upload.ts` uses `XMLHttpRequest` with `FormData` (progress events and
  `abort()`); `fetch` cannot report upload progress. The dashboard checks size and MIME
  before sending (20 MB assets, 500 MB ads) for an early message; the server stays the
  authority (`413`, `415`). A failed or cancelled upload changes nothing on the server.
- **Rationale**: edge case "large uploads"; FR-033.
- **Alternatives**: chunked uploads (not in the contract, not needed on a LAN).

## R14. Voice pack sample

- **Decision**: after upload, the dashboard downloads the pack (`asset.url`), reads the zip
  in the browser (`unzip.ts`: central directory parse; stored entries and deflate via
  `DecompressionStream('deflate-raw')`), builds the clip list with `sequence.ts`, a port of
  the rules in `specs/001-tv-display/contracts/voice-pack.md` (letter, number composition
  with `useJoiner` / `hundredsFirst`, counter), and plays the clips one after another with
  `HTMLAudioElement` from object URLs. The chime is part of the TV install, not the pack, so
  the sample starts with the voice. Missing-clip validation is the server's (`400`, CR-1
  details list each clip).
- **Rationale**: US9 asks for a sample before activating; no contract change needed.
- **Alternatives**: a server endpoint rendering the sample (not in the contract, needs audio
  tooling on the server); a JS zip library (≈ 30 kB for ~80 lines of code).

## R15. Charts

- **Decision**: two hand-written SVG components: a line/area chart for `/stats/timeseries`
  and horizontal bars for `/stats/breakdown`, with axis labels from `Intl`, RTL-aware, and a
  table view of the same numbers for accessibility.
- **Rationale**: two chart kinds do not justify a library (Principle V).
- **Alternatives**: Chart.js / LayerChart (60–200 kB).

## R16. Asset library: "where used"

- **Decision**: the library computes references from contract data: stored values of every
  `asset`-type setting at global and every branch scope (`GET /settings` per scope; asset
  settings have no service scope today, but the code loops over each definition's `scopes`)
  and `Service.icon`. The result uses the `AssetReference` shape that CR-2 also gives to
  `409 asset_in_use` details, so the library and the delete refusal show the same list.
  Displays' `layoutOverrides` cannot hold assets (contract rule), so they are not scanned.
- **Rationale**: the rule "in use = a setting at any scope or a service icon" is in the
  contract; computing it needs no new endpoint (1 + branches requests on page open).
- **Alternatives**: a `GET /assets/{id}/references` endpoint: cleaner if more reference kinds
  appear; revisit then.

## R17. Error messages

- **Decision**: `i18n/errors.ts` maps every error `code` in `openapi.yaml` and the mock
  (`invalid_credentials`, `duplicate_code`, `service_has_waiting_tickets`, `counter_open`,
  `cannot_delete_self`, `asset_in_use`, `ad_in_use`, `playlist_in_use`, `display_offline`,
  `too_large`, `unsupported_media`, `validation_failed`, `forbidden`, …) to a dictionary key,
  with `details` as parameters. Unknown codes fall back to a message per HTTP status.
  Network errors say "server unreachable" and leave the form as typed. Sign-in errors never
  say which field was wrong (`invalid_credentials` only; `429` → "too many attempts").
- **Rationale**: FR-006, US1 AS2, edge case "server restarting".

## R18. UI building blocks and look

- **Decision**: a dozen in-house components (`Button`, `Dialog` on native `<dialog>`,
  `ConfirmDialog` naming what is affected, `Field`, `Table` with client-side
  sort/filter, `Toast`, `Tabs`, `BranchSelector`, `LiveBadge`, `UploadProgress`), CSS
  custom properties for a neutral staff theme, system font stack (no downloaded fonts),
  inline SVG icons. Layout works at 1280×720 without horizontal scroll. Reordering
  (services, ticket blocks, languages) uses native drag and drop plus up/down buttons for
  keyboard users.
- **Rationale**: offline, small, fully RTL-controllable; Principle V.
- **Alternatives**: Skeleton / shadcn-svelte / Flowbite (bring Tailwind and more JS; RTL
  support uneven).

## R19. Testing strategy

- **Decision**:
  - **Vitest** (node + jsdom): `reducer`, `tickets` merge, `socket` backoff/ping with fake
    timers and a fake WebSocket, `permissions`, i18n parity, settings `resolve`/`dependsOn`/
    `validate`, texts `validate`, `contrast`, `voice/sequence`, `unzip`, `serverClock`,
    `errors` mapping.
  - **Playwright** (Chromium): one spec per user story = the spec's independent test.
    `webServer` starts the mock (`--no-sim` by default; tests that need traffic start the
    simulator or use `/_mock/burst`) and the Vite dev server with the `/api` proxy. Each test
    calls `POST /_mock/reset`. A role-matrix spec signs in as each seeded user and checks
    menu items and action buttons against `permissions.ts` (SC-007).
  - Live-latency checks (SC-001, SC-006) assert the UI updates within 2 s of the triggering
    REST call.
- **Rationale**: Principle IV: protocol and state logic automated; UI flows checked end to end
  against the mock (SC-009).
- **Alternatives**: Testing Library component tests for every page (slower to write than e2e
  for the same confidence here).

## R20. Contract gaps (resolved by contract changes, not workarounds)

Found while mapping the spec to `contracts/`; details in
[contracts/contract-changes.md](contracts/contract-changes.md):

| # | Gap | Needed by | Change |
|---|---|---|---|
| CR-1 | `validation_failed.details` is free English text, so fields cannot be pointed out or translated | FR-006, FR-020, US4 AS3, US6, US7 AS5, US9 AS1, US12 AS4 | `details: ValidationIssue[]` (`path`, `code`, `params`) |
| CR-2 | `asset_in_use` (and `ad_in_use`, `playlist_in_use`) details have no schema | US5 AS4–5, US8 AS6 | `AssetReference`; `ad_in_use.details.playlistIds`, `playlist_in_use.details.displayIds` |
| CR-3 | No way to tell a newly auto-registered display | US8 AS3 | `Display.isNew` (true on auto-registration, false after the first PATCH) |
| CR-4 | Setting labels/descriptions/options have no Arabic (1 of 80) | FR-004, SC-008 | Add `ar` to `settings.json` (data only; schema already allows it) |
| CR-5 | QR code variables exist only in prose; the mock accepts any value | US7 AS5 | `SettingDefinition.variables`; server rejects unknown `{tokens}` |
| CR-6 | Bank admins could change the bank's look, which the vendor sets | US5 AS8, US7 AS6, FR-021/022 | `SettingDefinition.editRole`; `brand.*`, `theme.*`, `ticket.logo` and their asset kinds superadmin-only |

The mock and its tests change in the same commits (Principle I). These land on
`rania018/client-config-contract`; `rania018/admin` is rebased on it (both are local only).
