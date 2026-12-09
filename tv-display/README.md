# bq-tv: TV display ("Monitor Preview")

Full-screen Qt Quick app for the TV in the branch hall. `bq-screen-manager` starts it
on the HDMI output. It shows the called tickets, announces them by voice, and plays
the branch's ads. Spec: [specs/001-tv-display](../specs/001-tv-display/spec.md).

```
branch server ──GET /events?monitor=<key> (SSE)──▶ bq-tv ──▶ calls, announcements, ads, clock
              ──GET /live?client=display…──────▶ (read on connect and after each event)
              ──GET /ads/{id}/file─────────────▶ local ad cache (sha256)
```

- **State.** `GET /events` (Server-Sent Events, no auth) only names the table that changed;
  the TV then reads `GET /live` and replaces its state (contract README §2). A burst of
  events gives one read. The display is online for the dashboard while its stream is open.
  REST is never used to change anything.
- **Announcements.** The calls in `/live` that were not in the previous read, oldest first.
  The first read after connecting announces nothing. More than 20 calls between two reads
  would not all be announced (the answer holds the last 20).
- **Calls.** One row per service or the last N calls, with the current call highlighted.
  Every call and recall is announced, one at a time, in arrival order.
- **Voice.** Pre-recorded clips per language (ar/fr/en), assembled as
  chime → "ticket" → letter → number → "counter" → number. See
  [voice-pack.md](../specs/001-tv-display/contracts/voice-pack.md).
- **Ads.** Downloaded once, checked against their sha256, played only from the cache.
  Weight and schedule are applied with server time.
- **Offline.** Keeps the last state (also across restarts), shows a red "offline" dot,
  and reconnects after 1 s, 2 s, 4 s … at most 30 s. 45 s without a byte on the stream
  (the server sends a keep-alive every 25 s) counts as a lost connection. The clock comes
  from `serverTime` in `/live`, corrected by half the round trip.
- **Settings.** All `display.*` and `announcement.*` settings apply live, including
  per-TV overrides set in the dashboard.
- **Remote commands** from the dashboard, delivered once in `/live`: `identify`, `reload`,
  `restartApp` (exit 3), `clearCache`.

## Configuration

`/etc/bank-queue/tv.conf`, see the comments in [tv.conf](tv.conf) and
[config.md](../specs/001-tv-display/contracts/config.md). Usually only `branchId`
is needed, and only when the server hosts several branches.

The display key is `<machine-id>-<output>`, with the output name from `BQ_OUTPUT`
(set by the screen manager). The first key is saved in `dataDir/display-key`, so the
TV keeps its identity even when it starts with the screen unplugged.

## Build

On Debian trixie (the binary must be built against the Qt on the ISO, Qt 6.8):

```
sudo apt install cmake g++ qt6-base-dev qt6-declarative-dev qt6-multimedia-dev
cmake -S tv-display -B tv-display/build -DCMAKE_BUILD_TYPE=Release
cmake --build tv-display/build
```

The setting defaults are embedded at build time from `contracts/settings.json`.
Runtime packages are already in `TV_PKGS` in `build-iso.sh`.

To check the build on Qt 6.8 from another distribution:

```
docker run --rm -v "$PWD/tv-display:/src/tv-display:ro" \
  -v "$PWD/contracts/settings.json:/src/contracts/settings.json:ro" debian:trixie bash -c '
  apt-get update && apt-get install -y cmake g++ qt6-base-dev qt6-declarative-dev qt6-multimedia-dev &&
  cmake -S /src/tv-display -B /tmp/b && cmake --build /tmp/b -j && cd /tmp/b && QT_QPA_PLATFORM=offscreen ctest'
```

## Voice clips

```
tv-display/tools/make-placeholder-voice.py tv-display/voice   # beeps, or espeak-ng if installed
```

`build-iso.sh` copies `tv-display/voice/` onto the ISO and warns while it still holds
placeholders. For the final pack, record every clip listed in a `pack.json` (same file
names), per language. Clips are WAV files, trimmed, with the same loudness.

## Test without a screen

```
QT_QPA_PLATFORM=offscreen ctest --test-dir tv-display/build --output-on-failure
tv-display/tests/mock-integration.sh tv-display/build/bq-tv
```

- **Unit tests** (QtTest): config, backoff, server clock, state store, voice pack,
  announcement queue, ad scheduler and ad cache.
- **Integration test**: starts `contracts/mock-server` (run `npm install` there first)
  and runs bq-tv headless (`BQ_AUDIO=null`). It checks connection, calls within 1 s, a
  burst of 10 calls announced in order without overlap, settings and per-TV layout,
  commands, day close, server loss and reconnect, restart while offline, and the
  calls-only layout. Screenshots are kept in `$OUT`.

Manual run on a desktop against the mock (its simulator makes calls):

```
(cd contracts/mock-server && npm start)
tv-display/build/bq-tv --server http://localhost:8080 --branch br_central --key dev-display-hall --config tv.conf
```

Put `voiceDir=` in that `tv.conf` to point at your placeholder voice pack. Diagnostic
variables: `BQ_AUDIO=null` (no sound card), `BQ_MIN_HOLD_MS` (minimum highlight per
call), `BQ_SCREENSHOT=file.png` with `BQ_SCREENSHOT_DELAY_MS` and `BQ_QUIT_AFTER_SCREENSHOT=1`.
Logs use the categories `bq.tv.*` (in the journal under Cage:
`journalctl -b -u cage@tty1 | grep bq.tv`).

## To check on the real hardware

- **Sound on the TV.** Announcements and ad sound must come out of HDMI (default sink of
  the `kiosk` user in PipeWire/WirePlumber).
- **Video ads.** 1080p H.264 plays smoothly (VA-API through `va-driver-all`).
- **Look from a distance.** Ticket numbers are readable from the back of the hall,
  on both 1080p and 4K TVs.
- **Soak.** Run 7 days with the mock simulator: the memory of `bq-tv` must stay
  stable (SC-007).
- **Voice.** The final recordings sound natural in every language, including the
  composed numbers (e.g. 345, and 71 in French).
