# Implementation Plan: TV Display ("Monitor Preview")

> **Superseded in part (2026-12-08, constitution 2.0.0):** the API now matches the Go API: no
> `/api/v1` prefix, a Bearer token instead of the `bq_session` cookie, and `GET /events`
> (Server-Sent Events naming the changed table) plus `GET /live` instead of the WebSocket
> snapshot and numbered events. See `contracts/README.md` §2 and §6. What follows records the
> decisions as they were made.

**Branch**: `rania018/dashboard-tv` (spec dir `001-tv-display`) | **Date**: 2026-12-08 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/001-tv-display/spec.md`

## Summary

`bq-tv` is a full-screen Qt Quick app, started by `bq-screen-manager` on the HDMI output. A C++
core connects to the branch server as an unauthenticated display over the contract's
WebSocket, keeps a local state (snapshot + id'd events), announces calls one at a time from
pre-recorded voice clips, caches and schedules ads by sha256, and follows server time. QML
renders five layouts from the effective `display.*` settings. All logic is unit-tested with
QtTest; end-to-end behaviour is checked headless against `contracts/mock-server`.

## Technical Context

**Language/Version**: C++17, QML; Qt 6.8 (Debian trixie). Dev machine has Qt 6.12; code must
stay within the 6.8 API.

**Primary Dependencies**: Qt Core, Network, WebSockets, Quick (+ Controls/Layouts), Multimedia,
Svg — all already in `TV_PKGS` in `build-iso.sh`. No new runtime package.

**Storage**: Local files only: ad cache (`<cacheDir>/ads/<sha256>`), `last-state.json`.

**Testing**: QtTest + CTest (offscreen); shell integration test against the Node mock server.

**Target Platform**: Debian 13, Wayland client inside bq-screen-manager (inside Cage), HDMI TV
1080p (4K must scale).

**Project Type**: Desktop (kiosk) application.

**Performance Goals**: call visible < 1 s after event; 60 fps animations on modest Intel/AMD
iGPU; announcement starts < 300 ms after the previous ends.

**Constraints**: offline-first, no NTP (server-corrected time), no auth, no new packages,
RTL Arabic, memory stable over 7 days.

**Scale/Scope**: one branch per TV; ≤ 20 recent calls; ≤ ~50 ads per playlist; burst of
20 calls in 5 s.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Status |
|---|---|---|
| I. Contract-First | Uses `contracts/` as is; no contract change needed. Integration test runs against the mock. Any gap → contract change request, not a workaround. | PASS |
| II. Offline-First | Last state kept and persisted; offline dot; backoff 1→30 s; ads from verified cache; server-corrected clock. | PASS |
| III. REST changes / WS reports | Display only sends `ping`/`resync`; snapshot then events; ids deduplicated; no polling. Ad file GETs are downloads, not state polling. | PASS |
| IV. Testable without hardware | QtTest offscreen for all logic; mock integration script; hardware checks listed in README. | PASS |
| V. Simplicity / footprint | Only TV_PKGS modules; no third-party libs; voice packs are data. | PASS |
| Product constraints | ar/fr/en + RTL; no personal data shown; device unauthenticated. | PASS |

Post-design re-check (after research/data-model/contracts): still PASS. One small change outside
the app: screen-manager exports `BQ_OUTPUT` (research R11), a 1-line addition that keeps its
"apps need no special code" design.

## Project Structure

### Documentation (this feature)

```text
specs/001-tv-display/
├── plan.md              # This file
├── research.md          # Phase 0: decisions R1–R12
├── data-model.md        # Phase 1: local state model
├── quickstart.md        # Phase 1: how to validate
├── contracts/
│   ├── config.md        # config file, CLI, env, exit codes, log lines
│   └── voice-pack.md    # voice clip pack layout and number rules
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
tv-display/
├── CMakeLists.txt            # bq-tv executable + bqtv_core static lib + tests
├── README.md                 # build, run, test without screen, hardware checks
├── tv.conf                   # sample /etc/bank-queue/tv.conf
├── src/
│   ├── main.cpp              # args, config, wiring, QML engine, screenshot hook
│   ├── config.{h,cpp}        # INI + CLI + env → Config, display key
│   ├── serverclock.{h,cpp}   # offset from snapshot/pong
│   ├── backoff.{h,cpp}       # 1→30 s exponential
│   ├── connection.{h,cpp}    # QWebSocket, ping/pong, silence timeout, reconnect
│   ├── statestore.{h,cpp}    # snapshot/events → state, overrides, persistence
│   ├── models.{h,cpp}        # RecentCallsModel, QueuesModel (QAbstractListModel)
│   ├── voicepack.{h,cpp}     # pack.json → clip sequence for a call
│   ├── announcer.{h,cpp}     # FIFO, staleness, ClipPlayer interface
│   ├── soundclipplayer.{h,cpp} # QSoundEffect implementation of ClipPlayer
│   ├── adcache.{h,cpp}       # download, Range resume, sha256 verify, cleanup
│   ├── scheduler.{h,cpp}     # weighted cycle + schedule evaluation, playlist switch
│   ├── commands.{h,cpp}      # display.command handling
│   └── tvapp.{h,cpp}         # owns everything, exposes `tv` context object to QML
├── qml/
│   ├── Main.qml              # window, layout switch, offline dot, identify overlay
│   ├── CallsPanel.qml        # current call + recent list / per-service rows
│   ├── CurrentCall.qml       # highlight animation
│   ├── AdPanel.qml           # image/video player bound to scheduler
│   ├── Ticker.qml  Clock.qml  I18nLabel.qml (side-by-side / alternating, RTL, digits)
├── voice/                    # placeholder pack (generated, git-ignored) / final pack later
├── tools/make-placeholder-voice.py
└── tests/
    ├── tst_statestore.cpp  tst_announcer.cpp  tst_voicepack.cpp
    ├── tst_scheduler.cpp   tst_serverclock.cpp tst_backoff.cpp  tst_adcache.cpp
    ├── fixtures/           # snapshot/event JSON taken from the mock
    └── mock-integration.sh
```

Also touched: `screen-manager/src/supervisor.cpp` (export `BQ_OUTPUT`), `build-iso.sh` and
`scripts/main.sh` (copy/install `bq-tv`, `tv.conf`, voice pack; set `[tv] command=/usr/bin/bq-tv`
in screen-manager.conf), `.gitignore` (`tv-display/build/`).

**Structure Decision**: one new top-level component `tv-display/`, mirroring `screen-manager/`
(monorepo, CMake). Logic in a static library `bqtv_core` linked by both the app and the tests,
so tests never need QML.

## Complexity Tracking

No constitution violations. Nothing to justify.
