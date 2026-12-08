# Contract: bq-tv configuration and process interface

The server protocol is **not** redefined here: bq-tv conforms to `contracts/` at the repo root
(WebSocket `client=display`, `GET /api/v1/ads/{id}/file`). This file covers what bq-tv exposes
to the system: its config file, command line, environment, exit codes and log lines.

## Config file `/etc/bank-queue/tv.conf` (INI, all keys optional)

```ini
[server]
; Base URL of the API (nginx on the same machine by default)
url=http://127.0.0.1
; Branch to show. Required only if the server hosts several branches.
branchId=
; Sent as X-Device-Name on first registration
name=

[display]
; Overrides the computed key (<machine-id>-<output>)
displayKey=
; Output name used in the key when BQ_OUTPUT is not set
output=

[paths]
; Defaults: ~/.cache/bank-queue/bq-tv and ~/.local/share/bank-queue/bq-tv
cacheDir=
dataDir=
voiceDir=/usr/share/bank-queue/tv/voice
```

(Section is not called `[general]`: Qt treats `[General]` specially, as in screen-manager.)

## Command line

```
bq-tv [--config <file>] [--server <url>] [--branch <id>] [--key <displayKey>]
```

Command-line values override the file. `--config` defaults to `/etc/bank-queue/tv.conf`.

## Environment

| Variable | Meaning |
|---|---|
| `BQ_ROLE=tv` | Set by screen-manager; informational |
| `BQ_OUTPUT` | Output name (e.g. `HDMI-A-1`), set by screen-manager; part of the display key |
| `BQ_SCREENSHOT=<png>` `BQ_SCREENSHOT_DELAY_MS` `BQ_QUIT_AFTER_SCREENSHOT=1` | Tests only: save a screenshot (same names as screen-manager) |

## Exit codes

| Code | When | Effect |
|---|---|---|
| 0 | normal quit | screen-manager restarts it |
| 3 | `restartApp` command | screen-manager restarts it |
| 2 | bad command line | — |

## Log lines (category `bq.tv.*`, stable: used by tests)

```
bq.tv.net:   connecting <url>
bq.tv.net:   online, snapshot lastEventId=<n> layout=<layout>
bq.tv.state: loaded last state lastEventId=<n>
bq.tv.state: settings applied layout=<layout>
bq.tv.state: day closed <date>
bq.tv.net:   offline (<reason>), retry in <ms> ms
bq.tv.state: call <number> counter <n> (recall=<bool>)
bq.tv.state: event <type> id=<n> ignored (old)
bq.tv.voice: announce start <number> counter <n>
bq.tv.voice: announce end <number>
bq.tv.voice: announce skipped <number> (stale)
bq.tv.ads:   download <sha256-prefix> ok|mismatch|error <detail>
bq.tv.ads:   play <adId> <sha256-prefix>
bq.tv.ads:   playlist switch <playlistId>
bq.tv.cmd:   <command>
```
