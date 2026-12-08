---
description: "Task list for the admin dashboard (admin/)"
---

# Tasks: Admin Dashboard

**Input**: Design documents from `specs/002-admin-dashboard/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Included. Constitution IV requires automated tests for protocol and state logic,
and plan.md / research R19 ask for Vitest unit tests plus one Playwright spec per user story
(the story's independent test) against `contracts/mock-server`.

**Organization**: Grouped by user story, in priority order: US1–US3 (P1), US4–US8 (P2),
US9–US12 (P3). Stop at the end of each story to commit and push (CLAUDE.md; GitHub is
offline for now, so commit locally and push when it is back).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story from spec.md
- All paths are relative to the repo root; the component lives in `admin/`
- "dm §N" = section N of `data-model.md`; "R*N*" = research.md decision; "CR-*N*" =
  contracts/contract-changes.md

---

## Phase 1: Setup

**Purpose**: create the `admin/` project and its toolchain.

- [X] T001 Check the contract base: CR-1..CR-6 are committed on this branch (stacked on `rania018/client-config-contract`); run `npm test` in `contracts/mock-server/` and update the **Status** line of `specs/002-admin-dashboard/contracts/contract-changes.md` (committed; backend agreement still pending, per Principle I)
- [X] T002 Create `admin/package.json`: SvelteKit 2, Svelte 5, TypeScript 5 strict, Vite, `@sveltejs/adapter-static`, `openapi-fetch`; dev `openapi-typescript`, `json-schema-to-typescript`, Vitest, jsdom, `@playwright/test`, `svelte-check`; scripts `gen`, `predev`/`prebuild`/`pretest` → `gen`, `dev`, `build`, `check`, `test`, `test:e2e`; `engines.node >= 22`
- [X] T003 Create `admin/svelte.config.js` (adapter-static, `fallback: 'index.html'`, `paths.base = '/admin'`, R2), `admin/vite.config.ts` (`server.proxy['/api'] = { target: 'http://localhost:8080', ws: true }`, Vitest config with `node` and `jsdom` environments) and `admin/tsconfig.json` (strict)
- [X] T004 [P] Add `admin/build/`, `admin/.svelte-kit/`, `admin/node_modules/`, `admin/src/lib/api/generated/`, `admin/test-results/`, `admin/playwright-report/` to `.gitignore`
- [X] T005 [P] Write `admin/scripts/gen-types.mjs`: `contracts/openapi.yaml` → `admin/src/lib/api/generated/openapi.d.ts` (openapi-typescript, following `$ref`s into `models.schema.json`) and `contracts/ws-events.schema.json` → `admin/src/lib/api/generated/ws.d.ts` (R3)
- [X] T006 [P] Write `admin/playwright.config.ts`: Chromium only, `webServer` = mock (`node ../contracts/mock-server/src/server.mjs --no-sim --quiet`) + `npm run dev`, `baseURL` `http://localhost:5173/admin/` (R19)
- [X] T007 [P] Write `admin/src/app.html` (`<html lang dir>` placeholders, no external URL) and `admin/src/app.css` (neutral staff theme as CSS custom properties, system font stack, logical properties only, `:dir(rtl)` flips, 1280×720 minimum layout) (R6, R18)
- [X] T008 Create `admin/src/routes/+layout.ts` (`ssr = false`, `prerender = false`) and a placeholder `admin/src/routes/+page.svelte`; check `npm run gen`, `npm run check` and `npm run build` succeed

---

## Phase 2: Foundational (blocks all stories)

**Purpose**: API client, errors, time, i18n, permissions, live socket, UI kit and e2e
fixtures that every story uses.

**⚠️ No user story work can begin until this phase is complete.**

- [X] T009 [P] Implement `ApiError {status, code, details}` and JSON error parsing (CR-1 `ValidationIssue[]` for `validation_failed`, CR-2 shapes for `*_in_use`, network failure as `code: 'unreachable'`) in `admin/src/lib/api/errors.ts` + test `admin/tests/unit/api-errors.test.ts`
- [X] T010 Implement the typed client in `admin/src/lib/api/client.ts`: `openapi-fetch` on `/api/v1` with cookies, wrapper that throws `ApiError`, hooks `onUnauthorized` (→ `/login?next=<path>`) and `onForbidden` (→ toast + session refresh) set by the session (R3, R5)
- [X] T011 [P] Implement `serverClock.ts` (offset from `snapshot.serverTime`, `pong.serverTime`, `GET /health`; `now()`) per data-model.md `LiveState.serverOffsetMs` in `admin/src/lib/time/serverClock.ts` + test `admin/tests/unit/serverClock.test.ts` (R7)
- [X] T012 [P] Implement date/time/duration formatting with `Intl.DateTimeFormat` in the branch timezone, Latin digits in all languages, in `admin/src/lib/time/format.ts` + test `admin/tests/unit/format.test.ts` (R6, R7)
- [X] T013 [P] Implement the i18n store (`t(key, params)` with `Intl.PluralRules`, `setLanguage` updating `<html lang dir>` and `localStorage`) per data-model.md `Session.language` in `admin/src/lib/i18n/index.svelte.ts`, with starter dictionaries `admin/src/lib/i18n/fr.json`, `en.json`, `ar.json` (R6)
- [X] T014 [P] Write the dictionary parity test (same keys and same `{params}` in fr/en/ar) in `admin/tests/unit/i18n-parity.test.ts` (SC-008)
- [X] T015 Implement error code → message key mapping for every code in `contracts/openapi.yaml` and the CR-1 issue codes (with `params`), fallback per HTTP status, `invalid_credentials` / `429` never naming a field, in `admin/src/lib/i18n/errors.ts` + test `admin/tests/unit/errors.test.ts` (R17, FR-006)
- [X] T016 [P] Implement `can(role, action)` with the full matrix of `specs/002-admin-dashboard/contracts/routes-and-roles.md` and the action list of dm §2, plus `canOpen(role, route)`, and the field-level `canEditSetting(role, def)` / `canEditAssetKind(role, kind, definitions)` from `SettingDefinition.editRole` (dm §2, CR-6), in `admin/src/lib/auth/permissions.ts` + test `admin/tests/unit/permissions.test.ts` (R5)
- [X] T017 [P] Implement the socket (`/api/v1/ws?client=dashboard&branchId=…`, `ping` every 20 s, close after 45 s of silence, backoff 1, 2, 4, 8, 16, 30 s reset after a snapshot, `GET /auth/me` on close → 401 handler) in `admin/src/lib/live/socket.ts` + test with fake timers and a fake WebSocket in `admin/tests/unit/socket.test.ts` (R4, Principle II)
- [X] T018 Implement the pure reducer core: `snapshot` replaces state, events with `id <= lastEventId` dropped, id-less `pong`/`error` applied, `settings.changed` / `texts.changed` / `assets.changed` merged, per data-model.md `LiveState.lastEventId`, `LiveState.status` and the transitions table of dm §3, in `admin/src/lib/live/reducer.ts` + test `admin/tests/unit/reducer.test.ts`
- [X] T019 Implement the branch store (one socket per selected branch, `status`/`offlineSince` per data-model.md `LiveState.status` and `LiveState.offlineSince`, last state kept while offline, branch switch closes and reopens, subscribers for `settings.changed`/`texts.changed`/`assets.changed` keys for R9) in `admin/src/lib/live/branchStore.svelte.ts`
- [X] T020 [P] Build UI components `Button`, `Dialog` (native `<dialog>`), `ConfirmDialog` (names what is affected, FR-005), `Field` (label, help, error, `dir="auto"`), `Table` (client sort/filter), `Toast`, `Tabs` in `admin/src/lib/ui/` (R18)
- [X] T021 [P] Write e2e fixtures: `POST /_mock/reset` before each test, `loginAs(page, user)` for the seeded users (password `demo`), helpers to open a node `ws` client as `display`/`kiosk` and wait for a message type, in `admin/tests/e2e/fixtures/index.ts`

**Checkpoint**: `npm run check`, `npm test` green; the app builds and the reducer/socket tests cover Principle III rules.

---

## Phase 3: User Story 1 — Staff sign in and see only what their role allows (P1) 🎯 MVP

**Goal**: sign-in, role-filtered menu, branch selector, language switch with RTL, sign-out, return after session loss.

**Independent Test**: against the mock, sign in as `viewer`, `manager`, `admin`, `super`, `agent1`; check menu, branch selector and sign-out.

- [X] T022 [P] [US1] Write `admin/tests/e2e/us01-auth.spec.ts`: each seeded user's menu matches `permissions.ts`; wrong password message names no field; agent lands on `/agent`; manager sees only Centrale in the selector, admin all; FR/EN/AR switch with `dir="rtl"` for Arabic; after `POST /_mock/reset` (session lost) a click goes to `/login` and signing in returns to the same page
- [X] T023 [P] [US1] Write `admin/tests/e2e/role-matrix.spec.ts`: for every role, loop over routes of `routes-and-roles.md`; menu entries present/absent and direct URL shows "not allowed" when forbidden (extended by later stories with action buttons, SC-007)
- [X] T024 [US1] Implement the session store per data-model.md `Session.user`, `Session.branches`, `Session.selectedBranchId` (URL `?branch=`, then `localStorage`, then first branch; `null` → `/no-branch`), `Session.returnTo`; boot with `GET /auth/me` + `GET /branches`; refresh after 403 and after each WS reconnect; branch no longer accessible → next branch or `/no-branch`, in `admin/src/lib/auth/session.svelte.ts` + test `admin/tests/unit/session.test.ts`
- [X] T025 [US1] Default language: after sign-in, apply effective `ui.defaultLanguage` when nothing is in `localStorage` (data-model.md `Session.language` order) in `admin/src/lib/i18n/index.svelte.ts`
- [X] T026 [P] [US1] Sign-in page (username, password, `invalid_credentials` / 429 message, `next` param, already signed in → redirect) in `admin/src/routes/login/+page.svelte`
- [X] T027 [P] [US1] Agent page (not for agents, link to `/guichet/`, sign-out) in `admin/src/routes/agent/+page.svelte` and no-branch page in `admin/src/routes/no-branch/+page.svelte`
- [X] T028 [P] [US1] `BranchSelector` (hidden when one branch, names in `<bdi>`) and `LanguageSwitch` in `admin/src/lib/ui/BranchSelector.svelte` and `admin/src/lib/ui/LanguageSwitch.svelte`
- [X] T029 [US1] App shell: menu filtered by `canOpen`, branch selector, language switch, user name, sign-out (`POST /auth/logout`), server time in the footer, toast host, in `admin/src/routes/+layout.svelte`
- [X] T030 [US1] Route guard in `admin/src/routes/+layout.ts`: not signed in → `/login?next=`; agent → `/agent`; route not allowed → "not allowed" view; `/` → `/live?branch=…`; wire `client.ts` 401/403 hooks to the session
- [X] T031 [US1] Placeholder `admin/src/routes/live/+page.svelte` (home, branch name only) so sign-in has a landing page; add all US1 strings to `fr.json`/`en.json`/`ar.json`
- [X] T032 [US1] Run `npm run check`, `npm test`, `npm run test:e2e -- us01 role-matrix`; commit and push (end of US1)

**Checkpoint**: signing in works for every role; MVP shell ready.

---

## Phase 4: User Story 2 — A manager watches a branch live and handles problems (P1)

**Goal**: live view of queues, counters and today's tickets; cancel a ticket; reset a queue; offline badge and reconnect.

**Independent Test**: with the simulator, the live view follows within 2 s without reload; cancel and reset work.

- [X] T033 [P] [US2] Write `admin/tests/e2e/us02-live.spec.ts`: issue a ticket via REST → waiting count and list update < 2 s (SC-001); call/serve via REST → counter row updates; cancel with confirmation → cancelled; reset service A → count of cancelled shown; drop the socket with `page.routeWebSocket` → "not live" badge, data kept, live again after it reconnects; search by number and filter by service/status; viewer sees no cancel/reset buttons
- [X] T034 [P] [US2] Extend `admin/tests/unit/reducer.test.ts`: every `ticket.*` event upserts `data.ticket`, `queue.updated`, `counter.updated`, `day.closed` clears tickets (data-model.md `LiveState.tickets`)
- [X] T035 [P] [US2] Test `admin/tests/unit/tickets.test.ts`: read all pages of `GET /tickets` (`limit=500`), buffer events during the read and apply after, upsert by id, duplicate application harmless (data-model.md `LiveState.ticketsLoaded`)
- [X] T036 [US2] Apply ticket, queue, counter and day events in `admin/src/lib/live/reducer.ts`
- [X] T037 [US2] Implement today's tickets loader with buffering in `admin/src/lib/live/tickets.ts` and call it after each snapshot from `admin/src/lib/live/branchStore.svelte.ts` (R4)
- [X] T038 [P] [US2] Derived view models (per service `{waiting, estimatedWait, lastCall}`, per counter `{status, agent, currentTicket}`, ticket filter by number exact/prefix, service, status) in `admin/src/lib/live/view.ts` + test `admin/tests/unit/live-view.test.ts` (dm §3)
- [X] T039 [P] [US2] `LiveBadge` (connecting / live / offline since …, server time) in `admin/src/lib/ui/LiveBadge.svelte`
- [X] T040 [US2] Live page: service cards, counters table, today's tickets table with search and filters, cancel (`POST /tickets/{id}/cancel`, waiting/called/missed only) and reset (`POST /services/{id}/reset`, shows number cancelled) behind `ConfirmDialog` and `can(role, 'ticket.cancel' | 'queue.reset')`, in `admin/src/routes/live/+page.svelte`
- [X] T041 [US2] Add US2 strings to the three dictionaries; extend `admin/tests/e2e/role-matrix.spec.ts` with cancel/reset buttons
- [X] T042 [US2] Run checks and e2e `us02`; commit and push (end of US2)

**Checkpoint**: live view follows the simulator over a full simulated day.

---

## Phase 5: User Story 3 — The bank admin sets up branches, services, counters and users (P1)

**Goal**: CRUD for branches, services (with reorder), priority categories, counters and users.

**Independent Test**: create a branch, service, priority category, counter and agent; the kiosk snapshot has the new service; the new agent can sign in.

- [X] T043 [P] [US3] Write `admin/tests/e2e/us03-setup.spec.ts`: create branch, service `E` with three names, priority category, counter serving `E`, agent on that counter; a `kiosk` ws client receives the service; `POST /auth/login` as the new agent succeeds; reuse code `A` → field error; delete service with waiting tickets → deactivate offered; delete open counter → "close it first"; drag services → order saved; bank admin cannot pick `bank_admin`/`superadmin`, superadmin can; own account has no delete
- [X] T044 [P] [US3] Client checks per data-model.md `Service.code`, `Service.name`, `Service.icon`, `Counter.number`, `Counter.services`, `User.username`, `User.password`, `User.role`, `User.counter`, `Branch.code`, `Branch.timezone` (dm §4) in `admin/src/lib/setup/validate.ts` + test `admin/tests/unit/setup-validate.test.ts`
- [X] T045 [P] [US3] Reorder helper (new `sortOrder` values, only changed items patched) in `admin/src/lib/setup/reorder.ts` + test `admin/tests/unit/reorder.test.ts`; `SortableList` (native drag and drop + up/down buttons) in `admin/src/lib/ui/SortableList.svelte` (R18)
- [X] T046 [P] [US3] `I18nTextInput` (fr/en/ar inputs, `ar` with `dir="rtl" lang="ar"`) in `admin/src/lib/ui/I18nTextInput.svelte`; `AssetPicker` filtered by kind in `admin/src/lib/ui/AssetPicker.svelte`
- [X] T047 [US3] Setup section layout with tabs in `admin/src/routes/setup/+layout.svelte`
- [X] T048 [P] [US3] Branches page (`GET/POST /branches`, `PATCH /branches/{id}`, timezone from `Intl.supportedValuesOf('timeZone')`) in `admin/src/routes/setup/branches/+page.svelte`
- [X] T049 [P] [US3] Services page (list in `sortOrder`, form with code, names, colour, icon, active, reorder, delete with `service_has_waiting_tickets` → offer deactivate) in `admin/src/routes/setup/services/+page.svelte`
- [X] T050 [P] [US3] Priority categories page (names, weight, active, delete) in `admin/src/routes/setup/priorities/+page.svelte`
- [X] T051 [P] [US3] Counters page per selected branch (number, name, services, active; delete `counter_open` → "close it first") in `admin/src/routes/setup/counters/+page.svelte`
- [X] T052 [P] [US3] Users page (name, username, role list filtered by `user.grantAdmin`, password on create / reset, branches, counter picker limited to the user's branches, no delete for self, `duplicate_username`) in `admin/src/routes/setup/users/+page.svelte`
- [X] T053 [US3] Map server `validation_failed` issues and `duplicate_*` codes onto form fields (shared helper `admin/src/lib/api/fieldErrors.ts` + test `admin/tests/unit/fieldErrors.test.ts`); add US3 strings; extend role matrix with setup actions
- [X] T054 [US3] Run checks and e2e `us03`; commit and push (end of US3)

**Checkpoint**: P1 complete: sign in, live branch, bank structure.

---

## Phase 6: User Story 4 — Settings are changed without technical help (P2)

**Goal**: settings forms built from `/settings/schema`, by scope, with source level, reset, validation and conflict handling.

**Independent Test**: set a value at bank level, override for one branch, compare both branches, reset the override.

- [X] T055 [P] [US4] Write `admin/tests/e2e/us04-settings.spec.ts`: `missedCall.graceMinutes` at bank, override for Centrale, source labels for Centrale and Est, "use the bank's value"; invalid weekly hours range → fields pointed out, nothing saved; `display.primaryColor` (deprecated) never shown; a `dependsOn` setting hides; `manager` and `viewer` read-only; second browser context saves → first form updates or shows the conflict banner
- [X] T056 [P] [US4] Source level resolution (service → branch → global → default) per data-model.md `SettingsForm.stored` in `admin/src/lib/settings/resolve.ts` + test `admin/tests/unit/settings-resolve.test.ts`
- [X] T057 [P] [US4] Visibility (`replacedBy` hidden, scope in `scopes`, `dependsOn` on edits then effective) per data-model.md `SettingsForm.definitions` and `SettingsForm.edits` in `admin/src/lib/settings/dependsOn.ts` + test `admin/tests/unit/settings-dependsOn.test.ts`
- [X] T058 [P] [US4] Client validation by type (all twelve `SettingType`s, dm §5 list) producing data-model.md `SettingsForm.errors` in `admin/src/lib/settings/validate.ts` + test `admin/tests/unit/settings-validate.test.ts`
- [X] T059 [US4] Form state (load schema once per session, stored values per scope, `edits` with `null` = level above, save as one `PATCH /settings`, 400 → `errors` by `path` keeping edits, R9 `conflicts` from branch store keys) per data-model.md `SettingsForm.scope`, `SettingsForm.scopeId`, `SettingsForm.edits`, `SettingsForm.conflicts` in `admin/src/lib/settings/form.svelte.ts` + test `admin/tests/unit/settings-form.test.ts`
- [X] T060 [P] [US4] Field components `BooleanField`, `NumberField` (integer/number, min/max/unit), `EnumField`, `EnumListField` (ordered, uses `SortableList`), `StringField`, `I18nTextField`, `ColorField`, `TimeField`, `WeeklyHoursField`, `HolidaysField`, `AssetField` (filters `assetKinds`/`assetLanguage`) and the type → component map in `admin/src/lib/settings/fields/`
- [X] T061 [US4] `SettingsForm.svelte` (label/description/options from definitions in the UI language with fr fallback, source badge, "use the level above", read-only when not `settings.edit` and per field when `canEditSetting` fails (`editRole`, CR-6), conflict banner "keep my edit / take the new value", save/cancel, unreachable server keeps edits) and `ScopePicker.svelte` (bank / branch / service limited to `scopes` and access) in `admin/src/lib/settings/`
- [X] T062 [US4] Settings pages: group list in `admin/src/routes/settings/+page.svelte`, one group per page in `admin/src/routes/settings/[group]/+page.svelte`
- [X] T063 [US4] Add US4 strings; extend role matrix with settings save
- [X] T064 [US4] Run checks and e2e `us04`; commit and push (end of US4)

**Checkpoint**: any setting in `settings.json` can be edited at its scopes with no page code.

---

## Phase 7: User Story 5 — The bank's look is set once, and every screen follows (P2)

**Goal**: branding page with previews and contrast warnings; asset library with uploads and "where used".

**Independent Test**: as `super`, upload a logo and a font, set name and two colours, check previews, and a connected display receives the change < 2 s; as `admin`, the page is read-only.

- [X] T065 [P] [US5] Write `admin/tests/e2e/us05-branding.spec.ts`: as `super`, upload PNG logo and TTF font; font as logo refused; change `theme.primary` → previews change before save; low-contrast text colour → warning names pair and screens, save allowed; library lists usages; delete used logo refused with list, unused deleted; a `display` ws client receives `settings.changed`/`assets.changed` < 2 s (SC-006); branch-level background changes only that branch; as `admin`, every branding field is read-only and the library upload offers only `icon` and `voicePack` (US5 AS8)
- [X] T066 [P] [US5] WCAG relative luminance and ratio, checked pairs of R12 with screens from `audience`, per data-model.md `ContrastWarning.ratio` and `ContrastWarning.screens` in `admin/src/lib/branding/contrast.ts` + test `admin/tests/unit/contrast.test.ts`
- [X] T067 [P] [US5] Asset references (asset settings at every scope of their `scopes`, `Service.icon`) in the CR-2 `AssetReference` shape per data-model.md `Asset.references` in `admin/src/lib/branding/assetRefs.ts` + test `admin/tests/unit/assetRefs.test.ts` (R16)
- [X] T068 [P] [US5] XHR upload with progress and `abort()`, pre-checks of size and type per kind per data-model.md `Upload.file`, `Upload.kind`, `Upload.language`, `Upload.state` (20 MB assets; ads 500 MB added in US8) in `admin/src/lib/api/upload.ts` + test `admin/tests/unit/upload.test.ts` (R13)
- [X] T069 [P] [US5] Load font assets with `FontFace`, scoped to previews, in `admin/src/lib/branding/fonts.ts`
- [X] T070 [P] [US5] `UploadProgress.svelte` (progress, cancel, error) in `admin/src/lib/ui/UploadProgress.svelte`
- [X] T071 [P] [US5] `TvPreview.svelte` (layouts by `display.layout`, theme colours, logos, fonts, texts, sample call from first real service/counter) in `admin/src/lib/preview/TvPreview.svelte` (R11)
- [X] T072 [P] [US5] `KioskPreview.svelte` (default template, theme, logo, services with icons and colours) in `admin/src/lib/preview/KioskPreview.svelte`
- [X] T073 [P] [US5] `TicketPreview.svelte` (logo, default blocks, `fr`/`en` only, at `ticket.paperWidthMm` drawn at `mm × 96 / 25.4` px scaled with real width label) in `admin/src/lib/preview/TicketPreview.svelte`
- [X] T074 [US5] Branding page: `brand.*` and `theme.*` via `SettingsForm` with scope picker (read-only for bank admins through `editRole`, previews still shown), theme draft (effective + unsaved edits) per data-model.md `ThemeDraft` feeding the three previews, contrast warnings, in `admin/src/routes/branding/+page.svelte`
- [X] T075 [US5] Library page: assets by kind with thumbnails, upload with kind limited to `canEditAssetKind` (and language for voice packs), delete hidden for kinds the user cannot edit, references per asset, delete only when unused, `409 asset_in_use` shows the server list, refresh on `assets.changed`, in `admin/src/routes/branding/library/+page.svelte`
- [X] T076 [US5] Add US5 strings; extend role matrix with branding/library actions
- [X] T077 [US5] Run checks and e2e `us05`; commit and push (end of US5)

**Checkpoint**: a new bank's look can be set from files alone (SC-003).

---

## Phase 8: User Story 6 — Every text customers see can be reworded (P2)

**Goal**: texts editor over the catalog with defaults, overrides per level and language, validation and filters.

**Independent Test**: French wording of a TV text at bank level and its Arabic for one branch; effective texts per branch; a connected TV receives `texts.changed`.

- [X] T078 [P] [US6] Write `admin/tests/e2e/us06-texts.spec.ts`: change a TV text (fr) at bank level and its `ar` for Centrale; effective per branch; type past `maxLength` → count shown, save refused; remove `{count}` → expected placeholders listed; `ticket.*` text has no Arabic field; Arabic input is RTL; reset returns to the level above; search, filter by screen, "changed only"; a `display` ws client receives `texts.changed` < 2 s
- [X] T079 [P] [US6] Value checks per data-model.md `TextRow.maxLength` (UTF-16 length), `TextRow.default` (placeholders equal to `default.fr`'s) and `TextRow.languages` (no `ar` for `ticket.*` or when the default has none) in `admin/src/lib/texts/validate.ts` + test `admin/tests/unit/texts-validate.test.ts` (R10)
- [X] T080 [P] [US6] Build rows (catalog + stored global/branch → effective and source per language; search over key and all languages; screen and "changed only" filters; reset of one language or whole override) per data-model.md `TextRow.stored`, `TextRow.effective`, `TextRow.edit` in `admin/src/lib/texts/rows.ts` + test `admin/tests/unit/texts-rows.test.ts`
- [X] T081 [US6] `TextRowEditor.svelte` (screens, default per language, current wording, source, inputs with counter, Arabic `dir="rtl" lang="ar"`, errors) in `admin/src/lib/texts/TextRowEditor.svelte`
- [X] T082 [US6] Texts page (scope bank/branch, search, filters, save via `PATCH /texts`, issues by path `key.<lang>`, R9 conflicts on `texts.changed`, read-only without `texts.edit`) in `admin/src/routes/texts/+page.svelte`
- [X] T083 [US6] Add US6 strings; extend role matrix with text edit
- [X] T084 [US6] Run checks and e2e `us06`; commit and push (end of US6)

---

## Phase 9: User Story 7 — The kiosk screens and the printed ticket match the bank (P2)

**Goal**: kiosk and ticket pages with templates, languages, blocks, QR content and true-width previews.

**Independent Test**: switch kiosk layout and ticket blocks; previews and the effective settings a kiosk receives follow.

- [X] T085 [P] [US7] Write `admin/tests/e2e/us07-kiosk-ticket.spec.ts`: "large buttons" preview shows real services; one language → no language choice; reorder/remove ticket blocks → preview follows at 58 and 80 mm; preview never contains Arabic even with `ar` in kiosk languages; QR content `{foo}` → refused with the allowed variables; as `admin`, `ticket.logo` is read-only and the other ticket fields editable (US7 AS6); a `kiosk` ws client receives `settings.changed`
- [X] T086 [P] [US7] Ticket helpers: preview languages = `ticket.languages ∩ {fr, en}`, blocks list from data-model.md `TicketBlocks` (`ticket.fields` order with on/off), QR tokens checked against the definition's `variables` (data-model.md `QrContent`, CR-5) in `admin/src/lib/preview/ticket.ts` + test `admin/tests/unit/ticket.test.ts`
- [X] T087 [US7] Add kiosk templates (grid, list, large buttons per `kiosk.template`), language choice and welcome screen to `admin/src/lib/preview/KioskPreview.svelte`
- [X] T088 [US7] Add block order/visibility, QR placeholder and header/footer texts to `admin/src/lib/preview/TicketPreview.svelte`
- [X] T089 [P] [US7] `TicketBlocksField.svelte` (sortable on/off list) and `QrContentField.svelte` (lists allowed variables, inline error) in `admin/src/lib/settings/fields/`, mapped for `ticket.fields` and `ticket.qrContent`
- [X] T090 [US7] Kiosk page (`kiosk.*` via `SettingsForm` + `KioskPreview`) in `admin/src/routes/kiosk/+page.svelte`
- [X] T091 [US7] Ticket page (`ticket.*` via `SettingsForm` + `TicketPreview`) in `admin/src/routes/ticket/+page.svelte`
- [X] T092 [US7] Add US7 strings; extend role matrix
- [X] T093 [US7] Run checks and e2e `us07`; commit and push (end of US7)

---

## Phase 10: User Story 8 — The TV screens and their advertising are managed remotely (P2)

**Goal**: displays with live status, commands and per-TV layout; ads upload; playlists with weight and schedule.

**Independent Test**: with a display connected, rename it, switch its playlist, send identify; online status follows when it disconnects.

- [ ] T094 [P] [US8] Write `admin/tests/e2e/us08-displays.spec.ts`: a `display` ws client with a new key → listed as new; rename clears it; identify reaches the client; offline TV has no commands; client closes → offline with last seen within 30 s; image ad upload; playlist item weight 3 with weekday-morning schedule → `playlist.changed` reaches the client; image without duration refused; delete used ad / assigned playlist refused with reason; `callsOnly` override for one display only
- [ ] T095 [P] [US8] Reducer: `display.status` updates `status`/`lastSeenAt`, unknown `displayId` asks for `GET /displays` (data-model.md `Display.status`, `Display.isNew`), in `admin/src/lib/live/reducer.ts` + cases in `admin/tests/unit/reducer.test.ts`
- [ ] T096 [P] [US8] Playlist checks per data-model.md `PlaylistItem.durationSec`, `PlaylistItem.weight`, `PlaylistItem.schedule` (and same-branch ads) in `admin/src/lib/playlists/validate.ts` + test `admin/tests/unit/playlists-validate.test.ts`
- [ ] T097 [P] [US8] Layout override draft (definitions with `audience ∋ display`, no `asset`, no `replacedBy`; "same as branch" comparison) per data-model.md `LayoutOverrideDraft` in `admin/src/lib/displays/overrides.ts` + test `admin/tests/unit/overrides.test.ts`
- [ ] T098 [US8] Displays page: list with name, location, online/offline, last seen, new badge; edit name/location/playlist; layout overrides with settings fields; commands (identify, reload, restart, clearCache) only when online; delete with confirm, in `admin/src/routes/displays/+page.svelte`
- [ ] T099 [US8] Ads page: upload images/videos (PNG/JPEG/MP4, 500 MB, per data-model.md `Ad` and `Upload.state`) with progress and cancel, list, delete with `ad_in_use` → playlists named, in `admin/src/routes/ads/+page.svelte`
- [ ] T100 [US8] Playlists page: create/edit/delete, items (ad, duration, weight, schedule dates/weekdays/hours) with `SortableList`, `playlist_in_use` → displays named, in `admin/src/routes/playlists/+page.svelte`
- [ ] T101 [US8] Add US8 strings; extend role matrix with display/ad/playlist actions
- [ ] T102 [US8] Run checks and e2e `us08`; commit and push (end of US8)

**Checkpoint**: P2 complete.

---

## Phase 11: User Story 9 — The bank's own voice announces the calls (P3)

**Goal**: upload a voice pack per language, see problems, play a sample, activate or remove.

**Independent Test**: upload a valid and an invalid French pack; errors listed; sample plays; activation reaches a connected TV.

- [ ] T103 [P] [US9] Fixture generator for voice packs (valid FR, FR missing clips, valid FR used as AR) built from `specs/001-tv-display/contracts/voice-pack.md` with short silent WAV clips in `admin/tests/e2e/fixtures/voice-packs.ts`
- [ ] T104 [P] [US9] Write `admin/tests/e2e/us09-voice.spec.ts`: missing clips listed by name; FR pack as AR refused; valid pack sample builds the expected clip list (audio playback stubbed); activate → `display` ws client receives `settings.changed`; remove → setting `null`
- [ ] T105 [P] [US9] Zip reader (central directory, stored and `deflate-raw` via `DecompressionStream`) in `admin/src/lib/voice/unzip.ts` + test `admin/tests/unit/unzip.test.ts` (R14)
- [ ] T106 [P] [US9] Announcement sequence (letter, number with `useJoiner`/`hundredsFirst`, counter) ported from `specs/001-tv-display/contracts/voice-pack.md` in `admin/src/lib/voice/sequence.ts` + test `admin/tests/unit/sequence.test.ts` against the 001 examples
- [ ] T107 [US9] Player (object URLs, `HTMLAudioElement` one after another, stop) in `admin/src/lib/voice/player.ts`
- [ ] T108 [US9] Voice page: per language upload (`kind=voicePack`, `language`), issues listed (`voice_clip_missing`, `voice_pack_language`), sample play, active pack via `announcement.voicePack.<lang>` per data-model.md `VoicePack` (remove sends `null`), in `admin/src/routes/voice/+page.svelte`
- [ ] T109 [US9] Add US9 strings; extend role matrix
- [ ] T110 [US9] Run checks and e2e `us09`; commit and push (end of US9)

---

## Phase 12: User Story 10 — Managers and the bank measure the service (P3)

**Goal**: key figures, a chart over time, breakdowns and exports for a period.

**Independent Test**: on the mock's history, choose a period; check figures, a chart, one breakdown and the export file.

- [ ] T111 [P] [US10] Write `admin/tests/e2e/us10-stats.spec.ts`: last 7 days Centrale then all branches; figures < 3 s; breakdown by service and hour; `agent` only for admin; export xlsx and csv named `tickets-<from>-<to>`; manager export without agent column; a period without history → "no data"
- [ ] T112 [P] [US10] Query helpers per data-model.md `StatsQuery.from`, `StatsQuery.to`, `StatsQuery.interval` (hour for one day, else day), `StatsQuery.by` (`agent` only with `stats.byAgent`), empty state, export file name, in `admin/src/lib/stats/query.ts` + test `admin/tests/unit/stats-query.test.ts`
- [ ] T113 [P] [US10] `LineChart.svelte` and `BarChart.svelte` (SVG, `Intl` axis labels, RTL aware, table view) in `admin/src/lib/charts/` (R15)
- [ ] T114 [US10] Stats page: period picker (server dates in branch timezone), branch or all, key figures (`/stats/summary`), chart (`/stats/timeseries`), breakdown (`/stats/breakdown`), export (`/stats/export`, xlsx default, csv) in `admin/src/routes/stats/+page.svelte`
- [ ] T115 [US10] Add US10 strings; extend role matrix with agent breakdown
- [ ] T116 [US10] Run checks and e2e `us10`; commit and push (end of US10)

---

## Phase 13: User Story 11 — Every admin action can be traced (P3)

**Goal**: audit log newest first, filters, before/after detail.

**Independent Test**: change a setting and reset a queue; both entries are found with user and before/after.

- [ ] T117 [P] [US11] Write `admin/tests/e2e/us11-audit.spec.ts`: change a setting and reset a queue; both newest first; filter by user and action; entry shows before/after; "load older" appends; `manager2` sees only Est entries
- [ ] T118 [P] [US11] Key-by-key diff (added, removed, changed, nested) in `admin/src/lib/audit/diff.ts` + test `admin/tests/unit/audit-diff.test.ts`
- [ ] T119 [US11] Audit page (filters per data-model.md `AuditQuery.from`, `AuditQuery.to`, `AuditQuery.userId`, `AuditQuery.action`, `AuditQuery.branchId`; paging with `AuditQuery.cursor`/`nextCursor`; detail dialog with side-by-side diff) in `admin/src/routes/audit/+page.svelte`
- [ ] T120 [US11] Add US11 strings; extend role matrix
- [ ] T121 [US11] Run checks and e2e `us11`; commit and push (end of US11)

---

## Phase 14: User Story 12 — A bank's configuration moves to another installation in one file (P3)

**Goal**: export the client profile; import with a dry-run preview, confirm, problems list.

**Independent Test**: export, reset the mock, import with preview, confirm, compare with the originals.

- [ ] T122 [P] [US12] Write `admin/tests/e2e/us12-profile.spec.ts`: as `super`, `POST /_mock/profile/bankA`; export (file named with the date); read settings/texts/services/assets; `POST /_mock/reset`; as `admin`, import → refused because it changes the bank's look (403 message, nothing applied); as `super`, import → preview grouped by kind, nothing applied yet; confirm → field-by-field equal to the source (SC-004); same file again → "nothing would change"; damaged zip → problems listed, nothing applied
- [ ] T123 [P] [US12] Import state machine and grouping per data-model.md `ProfileImport.state`, `ProfileImport.preview` (by `type` and `action`; all `reuse` → nothing to change), `ProfileImport.problems` in `admin/src/lib/profile/import.ts` + test `admin/tests/unit/profile-import.test.ts`
- [ ] T124 [US12] Profile page: export (`GET /client-profile/export`, server file name), import (`POST /client-profile/import?dryRun=true`, preview table, confirm, problems by path, `403 forbidden` → "only the vendor can change the bank's look") in `admin/src/routes/profile/+page.svelte`
- [ ] T125 [US12] Add US12 strings; extend role matrix
- [ ] T126 [US12] Run checks and e2e `us12`; commit and push (end of US12)

**Checkpoint**: all user stories done.

---

## Phase 15: Polish & Cross-Cutting

- [ ] T127 [P] Offline build check: a Vitest test that builds or reads `admin/build/` and fails on any `http://` or `https://` URL, in `admin/tests/unit/build-offline.test.ts` (FR-038)
- [ ] T128 [P] Bundle budget: check initial JS ≤ 300 kB gzip after `npm run build` (script `admin/scripts/check-size.mjs`, run by `npm run build:check`)
- [ ] T129 [P] nginx snippet per `specs/002-admin-dashboard/contracts/deploy.md` in `admin/deploy/nginx-admin.conf`
- [ ] T130 Build `admin/` and copy `admin/build/` + snippet into the ISO in `build-iso.sh`; install to `/usr/share/bank-queue/admin/` and `/etc/nginx/snippets/bank-queue-admin.conf` in `scripts/main.sh`
- [ ] T131 [P] `admin/README.md`: dev against the mock, tests, build, deploy, manual checks (1280×720 in FR and AR, Arabic names in French pages, 400 MB ad upload with cancel, browser clock off by an hour)
- [ ] T132 [P] Add `admin/` to the layout list in `CLAUDE.md` and the admin status in `TODO`
- [ ] T133 Review every page for untranslated text and logical CSS only (grep `admin/src` for `left`/`right`/`margin-left`/`padding-right` and literal strings in `.svelte` markup)
- [ ] T134 Run the full quickstart (`specs/002-admin-dashboard/quickstart.md`): `npm run check`, `npm test`, `npm run test:e2e`, `npm run build`, and the manual-only checks; record results in `admin/README.md`

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: none. T001 first (contract base must be green).
- **Foundational (Phase 2)**: after Setup; blocks every story.
- **User stories (Phases 3–14)**: after Foundational, in priority order. One person works them in order, pushing at the end of each.
- **Polish (Phase 15)**: after the stories you want to ship.

### User story dependencies

- **US1**: none beyond Foundational. Every later story needs its shell, guard and session.
- **US2**: US1 (shell, branch selection).
- **US3**: US1. Adds `SortableList`, `I18nTextInput`, `AssetPicker`, `fieldErrors.ts` reused later.
- **US4**: US1; uses `SortableList`/`I18nTextInput` from US3.
- **US5**: US4 (`SettingsForm`, fields). Adds upload and the three previews.
- **US6**: US1 (+ `fieldErrors.ts` from US3); independent of US4/US5.
- **US7**: US4 (`SettingsForm`) and US5 (`KioskPreview`, `TicketPreview`).
- **US8**: US2 (branch store display status), US4 (fields for overrides), US5 (`upload.ts`, `UploadProgress`).
- **US9**: US4 (asset setting), US5 (`upload.ts`).
- **US10**, **US11**: US1 only.
- **US12**: US1 only (best checked after US3–US6 exist, but not required).

### Within each story

- e2e spec and unit tests first; they fail before implementation.
- Pure `lib/` logic before components, components before pages.
- Strings and role-matrix extension, then checks, then commit and push.

---

## Parallel Examples

```text
# Foundational, after T010:
T011 serverClock.ts   T012 format.ts   T013 i18n store   T014 parity test
T016 permissions.ts   T017 socket.ts   T020 UI kit       T021 e2e fixtures

# US3, after the spec T043:
T044 setup/validate.ts   T045 reorder + SortableList   T046 I18nTextInput + AssetPicker
then T048 branches   T049 services   T050 priorities   T051 counters   T052 users

# US5:
T066 contrast   T067 assetRefs   T068 upload   T069 fonts   T070 UploadProgress
T071 TvPreview  T072 KioskPreview  T073 TicketPreview

# US10 and US11 can be built side by side by two people once US1 is done.
```

---

## Implementation Strategy

### MVP first (US1)

1. Phase 1 Setup, Phase 2 Foundational.
2. Phase 3 US1: sign-in, role menu, branch selector, languages.
3. Stop and validate with `us01-auth` and `role-matrix`; commit.

### Incremental delivery

1. P1 (US1–US3): a usable dashboard for a pilot branch: live view and bank structure.
2. P2 (US4–US8): configuration without developers: settings, branding, texts, kiosk/ticket, displays and ads.
3. P3 (US9–US12): voice, statistics, audit, profile import.
4. Each story ends with its e2e spec green and a push; earlier specs must stay green.

---

## Notes

- Contract-only (FR-039): every call goes through `client.ts` with generated types; `/_mock/*` is used only by e2e fixtures.
- Any new contract gap found during implementation goes into `contracts/` + mock + mock tests on `rania018/client-config-contract` first, then this branch is rebased on it.
- No client-specific literal anywhere in `admin/src` (Principle VI).
