# Research: TV Display (bq-tv)

> **Superseded in part (2026-12-08, constitution 2.0.0):** the API now matches the Go API: no
> `/api/v1` prefix, a Bearer token instead of the `bq_session` cookie, and `GET /events`
> (Server-Sent Events naming the changed table) plus `GET /live` instead of the WebSocket
> snapshot and numbered events. See `contracts/README.md` §2 and §6. What follows records the
> decisions as they were made.

All Technical Context unknowns are resolved below.

## R1. Toolkit and versions

- **Decision**: Qt 6.8 (Debian trixie), C++17 for logic, QML (Qt Quick) for the UI. Modules:
  Core, Network, WebSockets, Quick, Multimedia, Svg. Code MUST compile against 6.8; the dev
  machine has Qt 6.12, so no API newer than 6.8 is used (checked in review).
- **Rationale**: Every module is already in `TV_PKGS` in `build-iso.sh`; matches
  screen-manager (same CMake style); LGPL.
- **Alternatives**: Pure QML/JS logic (rejected: hard to unit test, weak file/hash I/O);
  a web page in a kiosk browser (rejected: no browser on the ISO, extra footprint).

## R2. Where logic lives

- **Decision**: Every protocol and timing rule is in plain C++ classes with no QML dependency
  (state store, announcement queue, playlist scheduler, ad cache, server clock, connection
  backoff). QML only binds to models and properties.
- **Rationale**: Constitution IV: protocol logic must have automated tests; QtTest runs these
  headless in milliseconds.

## R3. Voice announcements (spec FR-015: recorded clips)

- **Decision**: A *voice pack* directory per language, `voice/<lang>/`, holding WAV clips and a
  `pack.json` that names the clips and gives the number-composition rule for that language
  (see `contracts/voice-pack.md`). The announcer builds a clip sequence:
  `chime` → for each language in `announcement.languages` order: `ticket`, letter, number,
  [`counter`, number] → repeated `announcement.repeat` times.
  Numbers 0–99 and hundreds 100–900 are separate clips; composition (with an optional
  joiner clip such as Arabic "و" or French "et") is described in `pack.json`, so a language
  rule fix is a data change.
- **Playback**: `QSoundEffect` per clip (WAV, low latency, preloaded), played sequentially on
  `playingChanged`. Clip player is an interface so tests use a fake with simulated durations.
- **Placeholders**: `tools/make-placeholder-voice.py` writes short WAV tones (pitch per
  clip kind) for development, and uses `espeak-ng` when it is installed on the dev machine.
  Final recordings replace the files; no rebuild.
- **Install path**: `/usr/share/bank-queue/tv/voice`, overridable in config.
- **Alternatives**: TTS (rejected by the owner: poor Arabic, extra packages); one clip per
  full number 0–999 (rejected: 1000 recordings per language).

## R4. Announcement queue rules

- FIFO of calls; one active at a time; `ticket.called` and `ticket.recalled` both enqueue.
- Calls already contained in a snapshot are never enqueued (no replay on reconnect).
- An item older than 120 s (server time) when it reaches the front is shown but not spoken.
- The highlight follows the item being announced; when the queue is empty, the last item
  stays highlighted until `display.callHighlightSec` has elapsed since it started.
- Ducking: `announcer.active` → ad audio volume × `duckAdsPercent/100`, restored after.

## R5. Connection

- **Decision**: `QWebSocket` to `ws(s)://<server>/api/v1/ws?client=display&branchId=…&displayKey=…`
  with headers `X-Device-Name`, `X-App-Version`. App-level `ping` every 20 s with nonce; a
  `pong` updates the clock. No message (including server ping frames) for 45 s → abort and
  reconnect. Backoff 1, 2, 4, 8, 16, 30, 30 … s, reset after a snapshot is received.
- **Rationale**: Matches contract README §2 and §7; server sends WS ping frames every 20 s.

## R6. Event application

- Snapshot replaces all state, sets `lastEventId`. Events with `id <= lastEventId` dropped;
  targeted messages (no `id`) always applied.
- `queue.updated`, `counter.updated`, `ticket.called/recalled` update models;
  `settings.changed` replaces effective settings then reapplies `display.layoutOverrides`;
  `day.closed` clears calls; `playlist.changed` replaces the pending playlist.
- An event referencing an unknown service/counter → send `resync` (one at a time).
- Other `ticket.*` events are ignored by the display (queues come from `queue.updated`).

## R7. Server clock

- **Decision**: `offset = serverTime − localNow` taken from snapshot and pong (pong corrected by
  half the round-trip). Smoothed: take the new value when RTT < 1 s, else keep. Exposed as
  `ServerClock::now()`; used by the clock, schedules and the 120 s announcement rule.
- **Timezone**: Server sends UTC (RFC 3339). Schedules and the on-screen clock use the
  **local timezone of the machine** (set by the installer to Africa/Algiers).

## R8. Ad cache

- **Decision**: Files stored as `<cacheDir>/ads/<sha256>` (+ `.part` while downloading),
  verified with `QCryptographicHash::Sha256` before rename. Resume with `Range: bytes=N-`;
  `If-None-Match` is unnecessary since the sha256 key never changes content — a present,
  verified file is never re-downloaded. Max 2 concurrent downloads, retry with backoff
  (10 s → 10 min). Files not referenced by the active or pending playlist are deleted after
  a switch. `clearCache` deletes the directory and restarts downloads.
- **Default dir**: `QStandardPaths::CacheLocation` (`~kiosk/.cache/bank-queue/bq-tv`),
  overridable in config.

## R9. Playlist cycle (weight + schedule)

- **Decision**: At the start of each cycle, take items that are in schedule *now* and cached;
  build a sequence where item *i* appears `weight_i` times, spread with the "smooth weighted
  round-robin" algorithm (deterministic, no two copies of the same item adjacent when another
  choice exists). Before playing each entry, re-check schedule and cache; skip if no longer
  valid. Empty cycle → placeholder (branch name in primary colour), re-evaluated every 30 s.
- **Schedule**: date range inclusive, `daysOfWeek` empty = all (0 = Sunday), time window
  `[startTime, endTime)`; `endTime < startTime` means it crosses midnight.

## R10. Persistence for restart while offline

- **Decision**: On each snapshot and every 30 s while state changed, write
  `<dataDir>/last-state.json` (snapshot-equivalent state + playlist) atomically
  (`QSaveFile`). Loaded at start before the first connection; offline indicator shown until
  a snapshot arrives.

## R11. Display key

- **Decision**: `displayKey = <machine-id>-<output>`; output from env `BQ_OUTPUT` (added to the
  screen manager), else config `output=`, else `tv`. Config `displayKey=` overrides all.

## R12. Testing

- **Unit (QtTest, offscreen)**: state store (snapshot/events/dup ids/day close/overrides),
  announcer (FIFO, no overlap, staleness, repeat/languages, missing clip), clip sequence per
  language, scheduler (weights over 100 cycles, schedules, midnight crossing), server clock,
  backoff, ad cache (against a small `QTcpServer` fixture: hash mismatch, resume).
- **Integration** (`tests/mock-integration.sh`, like screen-manager's offscreen test):
  starts the mock (`--no-sim`, free port), runs `bq-tv` offscreen with a log category on, and
  checks log lines for: snapshot, call shown, burst of 10 announced in order without overlap,
  stop mock → offline + backoff, restart mock → online, commands, playlist download + verify,
  layout override (screenshot saved).
- **Manual on hardware**: HDMI audio, video decode, 1080p/4K look, 7-day soak (SC-007).
