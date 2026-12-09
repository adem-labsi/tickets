---
description: "Task list for the TV display (bq-tv)"
---

# Tasks: TV Display ("Monitor Preview")

**Input**: Design documents from `specs/001-tv-display/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Included. Constitution IV requires automated tests for protocol and state logic.

**Organization**: Grouped by user story, in priority order: US1 (P1), US2 (P2), US5 (P2),
US3 (P3), US4 (P3).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: User story from spec.md
- All paths are relative to the repo root; the component lives in `tv-display/`

---

## Phase 1: Setup

- [X] T001 Create `tv-display/` tree per plan.md and `tv-display/CMakeLists.txt`: Qt 6.8 (Core Network WebSockets Quick Multimedia Svg Test), static lib `bqtv_core`, executable `bq-tv` with QML module `BankQueue.Tv`, `enable_testing()`, helper `bqtv_add_test(name)`; install rules for binary, `tv.conf` → `/etc/bank-queue`, voice → `/usr/share/bank-queue/tv/voice`
- [X] T002 [P] Add `tv-display/build/` and `tv-display/voice/` (generated placeholders) to `.gitignore`
- [X] T003 [P] Write sample config `tv-display/tv.conf` per `contracts/config.md`
- [X] T004 [P] Capture test fixtures from the mock (snapshot for a display, `ticket.called`, `ticket.recalled`, `queue.updated`, `settings.changed`, `day.closed`, `playlist.changed`, `display.command`) into `tv-display/tests/fixtures/*.json`

---

## Phase 2: Foundational (blocks all stories)

- [X] T005 [P] Implement `Config` (INI `[server]/[display]/[paths]`, CLI `--config --server --branch --key`, env `BQ_OUTPUT`, display key `<machine-id>-<output>`, URL building for ws/http) in `tv-display/src/config.{h,cpp}` per `contracts/config.md`
- [X] T006 [P] Implement `Backoff` (1,2,4,8,16,30,30… s; reset) in `tv-display/src/backoff.{h,cpp}` + test `tv-display/tests/tst_backoff.cpp`
- [X] T007 [P] Implement `ServerClock` (data-model.md `ServerClock.offsetMs`; update from snapshot time and pong with RTT/2, ignore RTT ≥ 1 s; `now()`) in `tv-display/src/serverclock.{h,cpp}` + test `tv-display/tests/tst_serverclock.cpp`
- [X] T008 Implement logging categories `bq.tv.net|state|voice|ads|cmd` with the stable lines of `contracts/config.md` in `tv-display/src/log.{h,cpp}`
- [X] T009 Implement `Connection` (QWebSocket to `/api/v1/ws?client=display&branchId&displayKey`, headers `X-Device-Name`/`X-App-Version`, app ping every 20 s, 45 s silence → abort, reconnect with `Backoff`, signals `message(QJsonObject)`, `onlineChanged`, `sendResync()`) in `tv-display/src/connection.{h,cpp}`
- [X] T010 Implement `StateStore` core: snapshot replaces state, `lastEventId` dedup (data-model.md `DisplayState.lastEventId`), settings = branch effective + `display.layoutOverrides` + defaults from `contracts/settings.json` (data-model.md `DisplayState.settings`), unknown service/counter → `resyncNeeded` signal once, in `tv-display/src/statestore.{h,cpp}`
- [X] T011 Implement `TvApp` context object wiring Config/Connection/ServerClock/StateStore, exposing `online`, `settings`, `branchName`, `displayInfo`, `serverNow` to QML, in `tv-display/src/tvapp.{h,cpp}`; `tv-display/src/main.cpp` with args, QML engine, screenshot hook (`BQ_SCREENSHOT*`, same as screen-manager)
- [X] T012 [P] `tv-display/qml/I18nLabel.qml`: text from an i18n map in `display.languages`, `sideBySide` or `alternate` (interval `display.alternateIntervalSec`), RTL for `ar`, Eastern digits per `display.digits` (not applied to ticket numbers)
- [X] T013 Test `StateStore` core in `tv-display/tests/tst_statestore.cpp`: snapshot load, old/duplicate ids ignored, targeted messages without id applied, overrides win over branch values, defaults filled

**Checkpoint**: app connects to the mock and logs `online, snapshot lastEventId=…`.

---

## Phase 3: User Story 1 — Calls on screen (P1) 🎯 MVP

**Goal**: show the current call highlighted and recent calls (per service or last N) with waiting counts.

**Independent Test**: mock + `callsOnly`; calls appear < 1 s with right number/counter; list matches server.

- [X] T014 [P] [US1] Tests in `tv-display/tests/tst_statestore.cpp`: `ticket.called` / `ticket.recalled` prepend to recent calls (max 20, data-model.md `DisplayState.recentCalls`), `queue.updated` updates `lastCall` and counts, `counter.updated`, `day.closed` clears calls and highlight
- [X] T015 [US1] Apply call/queue/counter/day events in `tv-display/src/statestore.cpp`; emit `called(Call, isNew)` only for events (never for snapshot contents); log `call <number> counter <n>`
- [X] T016 [P] [US1] `RecentCallsModel` (last N per `display.recentCallsCount`) and `QueuesModel` (per service: name, letter, `lastCall`, `waitingCount`, `estimatedWaitSec`) in `tv-display/src/models.{h,cpp}`
- [X] T017 [US1] Highlight state in `TvApp`: `currentCall` set on `called`, cleared after `display.callHighlightSec` (replaced later by the announcer in US2) in `tv-display/src/tvapp.cpp`
- [X] T018 [P] [US1] `tv-display/qml/CurrentCall.qml` (big ticket number → counter, accent colour flash) and `tv-display/qml/CallsPanel.qml` (perService rows or last-N list, waiting count / estimated wait when enabled)
- [X] T019 [US1] `tv-display/qml/Main.qml`: full-screen window, `callsOnly` layout, branch-not-configured message with key, connecting screen
- [X] T020 [US1] Integration script `tv-display/tests/mock-integration.sh` (start mock `--no-sim` on a free port, run bq-tv offscreen, helpers `check`/`wait_log`), first checks: online + snapshot, call via REST as agent shown within 1 s, `close-day` clears

**Checkpoint**: MVP — a usable calls-only TV.

---

## Phase 4: User Story 2 — Announcements (P2)

**Goal**: chime + voice per language, FIFO, no overlap, ducking, highlight follows announcement.

**Independent Test**: `burst 10 2` → 10 ordered start/end pairs, never overlapping.

- [X] T021 [P] [US2] Placeholder voice generator `tv-display/tools/make-placeholder-voice.py` (stdlib `wave`; uses `espeak-ng` when present) producing `chime.wav` and `ar|fr|en/pack.json` + clips per `contracts/voice-pack.md`
- [X] T022 [P] [US2] Tests `tv-display/tests/tst_voicepack.cpp`: number composition (0, 7, 45, 100, 345, 1200 digit-by-digit; Arabic joiner), letter + number from "A045", mode none/chime/voice, languages order, repeat, speakCounter, missing clip skipped
- [X] T023 [US2] `VoicePack` (load pack.json per language, `sequenceFor(call, settings)` → list of file paths) in `tv-display/src/voicepack.{h,cpp}`
- [X] T024 [P] [US2] Tests `tv-display/tests/tst_announcer.cpp` with a fake `ClipPlayer`: FIFO order, one active at a time, stale > 120 s skipped (data-model.md `Announcement.state`), recall of a queued ticket announced twice, `active`/`current` signals
- [X] T025 [US2] `Announcer` + `ClipPlayer` interface in `tv-display/src/announcer.{h,cpp}`; `SoundClipPlayer` (preloaded `QSoundEffect`s, volume `announcement.volume`) in `tv-display/src/soundclipplayer.{h,cpp}`
- [X] T026 [US2] Wire `StateStore::called` → `Announcer`; highlight = `announcer.current` while active, then keeps `callHighlightSec`; expose `announcing` for ducking, in `tv-display/src/tvapp.cpp`
- [X] T027 [US2] Integration checks in `tv-display/tests/mock-integration.sh`: burst of 10 → 10 `announce start`/`end` in order, never two starts in a row

---

## Phase 5: User Story 5 — Offline resilience and remote commands (P2)

**Goal**: keep last state, offline dot, backoff reconnect, restart offline, identify/reload/restartApp/clearCache.

**Independent Test**: stop/start mock; send each command from the mock.

- [X] T028 [P] [US5] Tests in `tv-display/tests/tst_statestore.cpp`: save/load `last-state.json` round-trip (data-model.md `Persisted state`), loaded state is offline
- [X] T029 [US5] Persistence (QSaveFile, on snapshot and every 30 s if changed; load at start) in `tv-display/src/statestore.cpp`
- [X] T030 [US5] `Commands` (`identify` 10 s overlay, `reload` reconnect, `restartApp` exit 3, `clearCache` via AdCache hook) in `tv-display/src/commands.{h,cpp}`
- [X] T031 [US5] QML: offline dot and identify overlay (name, location, key) in `tv-display/qml/Main.qml`
- [X] T032 [US5] Integration checks: kill mock → `offline` within 5 s and retries 1 s/2 s/4 s; restart → `online`; `identify`, `reload`, `restartApp` (exit code 3) via `POST /displays/{id}/command` as manager

---

## Phase 6: User Story 3 — Ads (P3)

**Goal**: cached, verified ads cycled by weight and schedule in the layout's ad area.

**Independent Test**: seeded playlist plays per weights; mock stopped → ads continue; playlist change switches at item end.

- [X] T033 [P] [US3] Tests `tv-display/tests/tst_scheduler.cpp`: weight counts over 100 cycles (SC-005), spreading (no adjacent duplicates when avoidable), schedule dates/weekdays/time window incl. midnight crossing (data-model.md `Playlist.item.schedule`), uncached items skipped, pending switch at item end, empty → placeholder
- [X] T034 [US3] `PlaylistScheduler` (smooth weighted round-robin per cycle, `current` item with file URL + duration, `next()`) in `tv-display/src/scheduler.{h,cpp}`
- [X] T035 [P] [US3] Tests `tv-display/tests/tst_adcache.cpp` with a local `QTcpServer` fixture: download + verify, sha mismatch discarded, resume with `Range` after cut, cleanup of unreferenced files, clearCache (data-model.md `CachedFile` states)
- [X] T036 [US3] `AdCache` (max 2 concurrent, `.part` + Range resume, sha256 verify, retry 10 s→10 min, `ready(sha)` signal, `retain(set)`, `clear()`) in `tv-display/src/adcache.{h,cpp}`
- [X] T037 [US3] Wire playlist from snapshot / `playlist.changed` → AdCache + Scheduler; persist active playlist in `tv-display/src/tvapp.cpp`
- [X] T038 [P] [US3] `tv-display/qml/AdPanel.qml`: Image or Video from cache, advance on duration/end, volume ducked to `announcement.duckAdsPercent` while announcing, placeholder with branch name
- [X] T039 [US3] Layouts `adsLeft`, `adsRight`, `adsTop` (ratio `display.adRatioPercent`) and `adsFullscreen` with call overlay during highlight, in `tv-display/qml/Main.qml`
- [X] T040 [US3] Integration checks: seeded ads downloaded `ok`, `play` lines, mock stopped → `play` continues, `clearCache` re-downloads

---

## Phase 7: User Story 4 — Appearance from settings (P3)

**Goal**: colours, languages, digits, ticker, clock, overrides, live updates.

**Independent Test**: change settings/overrides in the mock; screenshot shows the change within 2 s.

- [X] T041 [P] [US4] Tests in `tv-display/tests/tst_statestore.cpp`: `settings.changed` replaces effective values and re-applies overrides; snapshot after override change
- [X] T042 [P] [US4] `tv-display/qml/Ticker.qml` (hidden when all texts empty) and `tv-display/qml/Clock.qml` (server-corrected `tv.serverNow`, local timezone)
- [X] T043 [US4] Apply `display.primaryColor`/`accentColor`, `showClock`, `showWaitingCount`, `showEstimatedWait`, languages and digits across `tv-display/qml/*.qml`
- [X] T044 [US4] Integration check: `PATCH /displays/dsp_floor1` override and branch setting change → screenshots saved, log shows settings applied

---

## Phase 8: Polish & Cross-Cutting

- [X] T045 [P] Export `BQ_OUTPUT` (output name) to apps in `screen-manager/src/supervisor.cpp` and document it in `screen-manager/README.md`
- [X] T046 [P] `tv-display/README.md`: build, config, voice pack, test without screen, hardware checks (HDMI audio, video decode, soak)
- [X] T047 Install on ISO: copy `bq-tv`, `tv.conf`, voice pack in `build-iso.sh`; install them and set `[tv] command=/usr/bin/bq-tv` in `scripts/main.sh`
- [X] T048 Build and run all unit tests and `tests/mock-integration.sh`; check no Qt API newer than 6.8 is used
- [X] T049 Update `TODO` with TV display status

---

## Dependencies & Execution Order

- Setup (T001–T004) → Foundational (T005–T013) → stories.
- US1 (T014–T020) is the MVP; US2 and US5 depend only on Foundational + US1's `called` signal/highlight.
- US3 depends on Foundational (and on US2's `announcing` only for ducking, optional).
- US4 depends on Foundational + the QML from US1.
- Polish after the stories it documents.

## Parallel Opportunities

- Setup: T002, T003, T004 together.
- Foundational: T005, T006, T007, T012 together.
- US2: T021, T022, T024 together; US3: T033, T035, T038 together; US4: T041, T042.

## Implementation Strategy

1. Setup + Foundational → connected app.
2. US1 → MVP, validate with the integration script.
3. US2 + US5 → a dependable hall screen.
4. US3 + US4 → ads and branding.
5. Polish → ISO integration.
