# Data Model: TV Display (bq-tv)

Wire shapes are defined in `contracts/` (repo root): `events.schema.json#/$defs/Live` (the answer
of `GET /live`, read when `GET /events` opens and after each event it names),
`models.schema.json` (`RecentCall`, `QueueSummary`, `ResolvedPlaylist`, `Ad`, `Display`).
This file describes the display's **local** model built from them.

## DisplayState (C++ `StateStore`)

| Field | Source | Notes |
|---|---|---|
| `branch` | `live.branch` | name (i18n) shown in placeholder/header |
| `services` | `live.services` | id → letter, i18n name, colour |
| `counters` | `live.counters` | id → number |
| `queues` | `live.queues` | per service: `waitingCount`, `estimatedWaitSec`, `lastCall` |
| `recentCalls` | `live.recentCalls` | newest first, max 20; empty after the day close |
| `branchSettings` | `live.settings` | already filtered to audience `display` |
| `display` | `live.display` | own record: id, name, location, key, `layoutOverrides` |
| `settings` (derived) | `branchSettings` overlaid with `display.layoutOverrides` | what QML binds to; defaults from `settings.json` when a key is absent |
| `online` | connection | false until `/live` has been read on an open `/events` stream |

Each `/live` answer replaces all of it. Calls to announce: the `recentCalls` entries
(`ticketId` + `calledAt`) not in the previous answer, oldest first; none for the first answer
after connecting. `live.commands` are run once each. `recentCalls` turning empty is the day
close (announcements and the current call are cleared).

Exposed to QML as: `RecentCallsModel` (list), `QueuesModel` (list, joined with service
names), `settings` (QVariantMap), `branchName`, `online`, `displayInfo`.

**Validation**: a call or queue referencing an unknown service/counter is shown with the raw
values; the next read brings the service.

## Call

`ticketId, number, serviceId, counterNumber, calledAt, recall` — from `RecentCall` or from
`ticket.called/recalled` (`data.ticket` + `data.counter`).

## Announcement (C++ `Announcer`)

`call: Call`, `enqueuedAt` (server time), state:

```
queued ──front & fresh──▶ playing ──last clip ends──▶ done
   └────front & older than 120 s──▶ skipped (shown, not spoken)
```

Invariant: at most one `playing`. Order = arrival order.
Exposed: `active` (bool, drives ducking), `current` (Call, drives highlight).

## VoicePack

Per language: clip name → file, and number rule (see `contracts/voice-pack.md`).
Missing clip → that clip skipped and a warning logged once per name.

## Playlist (C++ `PlaylistScheduler`)

`active: ResolvedPlaylist|null`, `pending: ResolvedPlaylist|null`.
Item: `ad (sha256, kind, mimeType, url, sizeBytes)`, `durationSec`, `weight 1–10`,
`schedule|null`.

```
pending set (a /live answer with another playlist)
   └─ all its files cached? ──yes──▶ becomes active at end of current item
       (items not yet cached are skipped until they are)
```

Note: a pending playlist becomes active at the end of the current item even if some files are
still downloading (spec US3-5); those items are skipped until present.

## CachedFile (C++ `AdCache`)

Key `sha256`. States: `missing → downloading (.part, offset) → verifying → ready` or
`→ invalid` (deleted, retry later with backoff). `ready` files referenced by neither active nor
pending playlist are deleted after a switch.

## ServerClock

`offsetMs` (server − local), `lastSyncAt`. `now() = local + offset`.

## Config (file, read at start)

See `contracts/config.md`.

## Persisted state

`<dataDir>/last-state.json`: `{ savedAt, clockOffsetMs, state }`, the state in the shape of a `/live` answer.
