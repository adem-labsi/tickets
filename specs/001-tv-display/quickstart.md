# Quickstart: validate bq-tv

## Prerequisites

- Debian trixie: `sudo apt install cmake g++ qt6-base-dev qt6-declarative-dev qt6-websockets-dev qt6-multimedia-dev qt6-svg-dev`
  (other distros: Qt ≥ 6.8 with the same modules, CMake ≥ 3.21)
- Node ≥ 22 for the mock: `cd contracts/mock-server && npm install`

## Build and unit tests

```
cmake -S tv-display -B tv-display/build -DCMAKE_BUILD_TYPE=Release
cmake --build tv-display/build
QT_QPA_PLATFORM=offscreen ctest --test-dir tv-display/build --output-on-failure
```

Expected: all unit tests pass (state, announcer, voice sequence, scheduler, clock, backoff,
ad cache).

## Integration against the mock (no screen)

```
tv-display/tests/mock-integration.sh tv-display/build/bq-tv
```

Expected `ok` lines for: snapshot received; a called ticket is logged as shown within 1 s;
burst of 10 calls → 10 `announce start/end` pairs in order, never two starts without an end;
mock stopped → `offline` and retries at 1 s, 2 s, 4 s…; mock restarted → `online`; each
display command logged; seeded playlist files downloaded and verified; `callsOnly` override
screenshot shows no ad area. Screenshots are kept in `$OUT`.

## Manual run on a desktop

```
cd contracts/mock-server && npm start            # simulator on, x10 speed
tv-display/tools/make-placeholder-voice.py /tmp/voice
tv-display/build/bq-tv --server http://localhost:8080 --branch br_central \
    --key dev-display-hall   # then set voiceDir via a --config file if needed
npm run burst -- 10 2                            # in contracts/mock-server
```

Watch: calls highlighted, announcements one at a time, ads cycling; stop `npm start` →
offline dot, ads continue; start it again → back online.

## On the real machine (manual, per constitution IV)

- Sound comes out of the TV (HDMI sink).
- Video ads decode smoothly at 1080p.
- 7-day soak with the simulator: memory stable (SC-007).
