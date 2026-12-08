# Contract vs the Go API: what still differs

Compared on 2026-12-08: `contracts/` (this repo, `rania018/align-go-api`) against the Go API
on `jiro-claude` (`golang/`, commits e832689 to 350a416).

## Already aligned on the client side

The contract, the mock server, the admin dashboard and the TV now follow the Go API for these
three points. Nothing to change in Go for them.

| Topic | Go API, now also the contract |
|---|---|
| Paths | Served at the root, with no `/api/v1` prefix (`/auth/login`, `/users`, `/ads`, `/events` …). nginx sends everything outside `/admin/` to Go. |
| Login | `POST /auth/login` returns `{token, expires_at, user}`. Clients send `Authorization: Bearer <token>`. Sessions last 12 h. `POST /auth/logout` returns 204. `GET /auth/me` returns the user. No cookie. |
| Live updates | `GET /events` is public Server-Sent Events. `event: <table>` comes with empty `data:`, and a `: keep-alive` comment every 25 s. Clients read again what they show. A display streams with `?monitor=<key>` and counts as connected while the stream is open. |

## What the clients need from Go, so they work at all

These are blocking. Without them the dashboard and the TV cannot run against Go.

1. **`GET /live?client=&branchId=&displayKey=`.** This is the one read a client makes when
   `/events` opens and after each event. It returns the branch, services, priority categories,
   counters, queues, the last 20 calls, effective settings and texts (filtered for the client),
   assets, and the dashboard's displays or the display's own record, playlist and pending
   commands. Shape: `events.schema.json#/$defs/Live`.
   - A display registers itself with this read (by `displayKey`, plus the `X-Device-Name` and
     `X-App-Version` headers).
   - Each pending command is returned once.
   - **What Go has instead:** `/monitor/tickets` (the last 10 calls) and `/monitor/ads`.
2. **NOTIFY on every table a client shows.** Go has triggers on `tickets`, `ads` and `services`
   only. The contract's event names are `tickets, counters, services, priority_categories,
   branches, users, settings, texts, assets, displays, display_commands, ads, playlists`
   (`events.schema.json#/$defs/EventName`).
   - `displays` must also fire when a monitor stream opens or closes, so the dashboard shows
     online and offline.
   - The reconnect fallback in `events.Start` (`tickets`, `ads`, `services`) should send them
     all.
3. **A monitor name as long as a display key.** Go refuses `monitor` longer than 50
   characters. A display key is up to 128 (`<machine-id>-<output>` is at least 34 today). The
   contract allows 1–200.
4. **`GET /health` with `serverTime`.** The installed system has no NTP. Clients set their
   clock from `serverTime` in `/health` and `/live`. Go's `/status` is admin-only and has no
   server time.
5. **Error body.** Go sends `{"error": "text"}`. The contract sends
   `{"error": {"code", "message", "details"}}`.
   - Clients translate the `code` into ar/fr/en and place `validation_failed` details on the
     field they belong to.
   - The codes are listed in `openapi.yaml`, for example `queue_empty`, `not_found`,
     `validation_failed` and `display_key_taken`.
   - Go's 404 "no waiting tickets" would be 409 `queue_empty`.
6. **List bodies.** Go returns bare arrays. The contract returns `{ "items": [...] }`, plus
   `nextCursor` where it pages (`/tickets`, `/audit`).

## Mismatches by area

### Users and roles

| | Contract | Go |
|---|---|---|
| Roles | `superadmin, bank_admin, branch_manager, agent, viewer` (rank in that order, see `routes-and-roles.md`) | `admin, guichet` |
| User | `id` (string), `username`, `displayName`, `role`, `active`, `counterId`, `lastLoginAt`, `branchIds` | `id` (int), `username`, `role`, `active`, `created_at` |
| Update | `PATCH /users/{id}` | `PUT /users/{id}` (partial, so it works like PATCH) |
| Others | `GET /agents?branchId=` (names of a branch's agents, for every staff role) | none |

`guichet` maps to `agent`; `admin` sits somewhere between `bank_admin` and `superadmin`.
The vendor-only look (brand, theme) needs `superadmin`.

### Identifiers, naming, branches

- **Ids.** Go uses integers (`SERIAL`). The contract uses opaque strings (`br_central`,
  `svc_cash`, `tk_…`), which clients never parse. Integers sent as JSON strings would work.
- **JSON naming.** Go uses snake_case (`created_at`, `service_id`). The contract uses camelCase
  (`createdAt`, `serviceId`). Every model would need converting.
- **Branches.** The contract serves one branch or many from one server: `branchId` on
  counters, displays, ads, playlists, tickets and stats, plus `GET/POST/PATCH /branches`. Go has
  no branches.

### Services and priority

| | Contract | Go |
|---|---|---|
| Service | `code` (`^[A-Z]{1,2}$`), `name` in fr/en/ar, `active`, `sortOrder`, `color`, `icon` (an asset) | `prefix`, `label` (one language), `active`, `created_at` |
| Writes | `POST /services`, `PATCH/DELETE /services/{id}`, `POST /services/{id}/reset` (reset a queue) | read only (`GET /services`) |
| Priority | `/priority-categories` and the priority modes in settings | none |

### Tickets, queues, counters

| | Contract | Go |
|---|---|---|
| Issue (kiosk) | `POST /tickets {branchId, serviceId, priorityCategoryId?}` returns the Ticket | `GET /ticket/reserve/{id}` (a stub) |
| Number | `number` "A001" (string, as printed) and `seq` 1 | `number` 12 (int) and `code` "A-012" |
| Status | `waiting, called, serving, done, missed, cancelled` | `waiting, called, served, skipped` |
| Ticket fields | also `priorityCategoryId`, `servingAt`, `counterId`, `agentUserId`, `recallCount`, `missCount`, `graceUntil`, `transferredFromServiceId`, `position`, `estimatedWaitSec` | `counter` (a number, no counter table) |
| Counter actions | `/counters/{id}/open, pause, close, call-next, call-ticket, recall, start, complete, miss, transfer` | `POST /services/{id}/queue/next {counter}`, `POST /tickets/{id}/recall`, `PATCH /tickets/{id} {status}` |
| Queue | `GET /queues?branchId=` (waiting count, estimate, next tickets, last call) | `GET /services/{id}/queue` (waiting tickets) |
| Read / cancel | `GET /tickets` (today, paged), `GET /tickets/{id}`, `POST /tickets/{id}/cancel` | none |
| Rules | missed-call policies, grace, auto-recall, transfer, daily limit, opening hours, day close (settings) | none |

The TV announces a recall when the same ticket shows again in `recentCalls` with a new
`calledAt`. Go's recall already works this way: it updates `called_at`.

### Displays (Monitor Preview)

| | Contract | Go |
|---|---|---|
| Identity | a `Display` record per TV: `key`, name, location, playlist, layout overrides, status, last seen, app version | the `monitor` name of an open stream, in memory only (`/status`) |
| Management | `GET /displays`, `PATCH/DELETE /displays/{id}`, `POST /displays/{id}/command` (`identify, reload, restartApp, clearCache`) | none |

### Ads and playlists

| | Contract | Go |
|---|---|---|
| Ad | per branch; `kind` video or image; `mimeType`, `sizeBytes`, `sha256` (the TV checks it), `durationSec`, `width`, `height`, `url` = `/ads/{id}/file` (served by the API, with Range and ETag) | global; mp4 only; `url` = `/media/<file>` served by nginx; no hash or size |
| Who | `branch_manager` and up | `admin` |
| Order and time | playlists (`/playlists`) with per-item weight, duration and weekday/hour schedule; one playlist per display | `position`, `active`, `start_at` and `end_at` on each ad |
| Upload limit | 500 MB (ads), sniffed type | 1024 MB, `.mp4` with an `ftyp` box |

### Settings, texts, branding, voice

These are missing in Go: `/settings` (+ `/settings/schema`, scopes global, branch and service,
from `settings.json`), `/texts` (+ `/texts/catalog`, from `strings.json`), `/assets` (logos,
fonts, icons, voice packs, ticket logo), `/client-profile/export` and `/client-profile/import`.
Principle VI (one build for every bank) depends on them.

### Statistics and audit

These are missing in Go: `/stats/summary`, `/stats/timeseries`, `/stats/breakdown`,
`/stats/export` (CSV and Excel), and `/audit` (every admin action recorded, a product
constraint).

### Only in Go

`GET /status` and `GET /status/stream` show which local apps are up (Go, PostgreSQL, nginx) and
which monitors are connected. The setup wizard uses them. The contract has no equivalent; it
could be added as is.

## Limits of the new live-update model

- **Calls between two reads.** The TV announces the calls that were not in its previous
  `/live` read, and `recentCalls` holds 20. More than 20 calls between two reads would not all
  be announced. Reads follow each `tickets` event within about 0.1 s, so this would take 20
  calls in that window.
- **Network use.** Every client reads `/live` after each event, even events from another
  branch, because event names carry no branch. On a central server with many TVs, a
  `tickets,<branchId>` payload, or `/events?branchId=`, would cut that down.
- **Missed events.** Go drops an event for a client whose 16-slot channel is full. The client
  then shows stale data until the next event. Sending the latest names again (coalescing),
  rather than dropping them, would avoid that.

## To decide together

1. Roles: keep the contract's five, or reduce the contract to two?
2. Ids and naming: strings and camelCase (contract), or integers and snake_case (Go)?
3. One server for several branches: keep `branchId`, or one server per branch only?
4. Ads: served by the API with sha256, or by nginx under `/media/` (then the TV needs the hash
   in the ad record)?
5. Who builds `/live`, `/health` and the error format in Go, and in which order with counters,
   settings and displays.
