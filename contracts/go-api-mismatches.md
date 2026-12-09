# Contract vs the Go API: what still differs

Updated 2026-12-09: `contracts/` against the Go API on `jiro-claude` (`golang/`). The Node
mock server was removed the same day: the Go API is the reference implementation now, and
`dev/go-api-check.py` measures the distance to `openapi.yaml`.

## Decided

| Topic | Decision |
|---|---|
| Naming | **snake_case everywhere**: JSON keys (`server_time`, `display_key`, `service_ids`), query parameters, setting and text keys (`missed_call.policy`, `tv.now_serving`). Enum *values* stay as written (`adsLeft`, `restartApp`, `voicePack`). See the naming rule in `CLAUDE.md`. The contract files and the clients follow it (QR variables such as `{ticketId}` are data too). |
| Paths | At the root, no `/api/v1` prefix. nginx sends everything outside `/admin/` and `/media/` to Go. |
| Login | `POST /auth/login` → `{token, expires_at, user}`; `Authorization: Bearer <token>`; 12 h sessions; `POST /auth/logout` → 204; `GET /auth/me`. |
| Errors | `{"error": {"code", "message", "details"}}`. Every 400 is `validation_failed` with `details` = `[{path, code, message, params?}]`, one per invalid field, codes from `ValidationIssueCode`. Conflict codes used: `queue_empty`, `ticket_not_callable`, `counter_not_open`, `current_ticket_active`, `service_inactive`, `branch_closed` (details `{reason}`), `daily_limit_reached`, `display_offline`, `asset_in_use`, `ad_in_use`, `playlist_in_use`; plus `unauthorized`, `forbidden`, `not_found`, `payload_too_large`, `internal_error`. |
| Lists | `{"items": [...]}`. |
| Monitor key | `?monitor=` and `display_key`: 1–128 characters. |
| Branches | One server per branch. One branch row (id 1); `GET/PATCH /branch`. `branch_id` is accepted on `/live` (only `1`). |

## Done in Go

- **`GET /health`** `{status, version, server_time}` (public; no NTP on the box).
- **`GET /live?client=dashboard|display|kiosk|counter`**: `server_time`, `branch`, `closed`
  (why tickets can't be issued now, `""` when open), `services`, `priority_categories`,
  `counters` (with `service_ids`, `current_ticket_id`, `agent_user_id`), `queues`
  (`waiting_count`, `estimated_wait_sec`, `next_tickets` with `position` and
  `estimated_wait_sec`, `last_call`), the last 20 `recent_calls` (with `counter_id` and
  `counter_number`), `settings` and `texts` filtered by the client's audience, `assets`.
  Dashboard: `displays`. Display: its record (registered by `display_key`, `X-Device-Name`,
  `X-App-Version`), its `playlist` (items whose ad plays now, each with its `ad`), its
  `layout_overrides` merged into `settings`, and its pending `commands`, each once.
- **`/events`**: NOTIFY on every table a client shows (`tickets, counters, services,
  priority_categories, branches, users, settings, texts, assets, displays,
  display_commands, ads, playlists`), row level, so a display's own `/live` read wakes
  nobody. `displays` also fires when a monitor stream opens or closes. A reconnect of the
  listener sends every name. A slow client gets merged names instead of losing them.
- **Setup**: services (`POST`, `PATCH`, `DELETE` = deactivate; `prefix`, `label`,
  `sort_order`, `color`, `icon_asset_id`), priority categories (`GET/POST/PATCH`; category 1
  is "normal"), counters (`GET/POST/PATCH`; `open`, `pause`, `close`, `call-next`).
- **Tickets**: `POST /tickets {service_id, priority_category_id?}` (kiosk, public) with
  numbering settings (`numbering.start_number`, `daily_reset`, `max_per_day`, `digits`),
  opening hours and holidays (`hours.*`), per-service lock against duplicate numbers;
  `GET /tickets/{id}`; dispatch by `priority.mode` (`none`, `categories`, `ratio`);
  waiting estimate from today's service times and the open counters.
- **Settings and texts**: `GET/PATCH /settings` (branch values and per-service overrides,
  validated against `settings.json` by type, range, options, asset kind/language, weekly
  hours, holidays; `null` resets), `GET/PATCH /texts` (validated against `strings.json`).
- **Assets**: `GET/POST/DELETE /assets` (type sniffed from the content; voice packs checked
  against their `pack.json`), served by nginx under `/media/`.
- **Ads**: size, `sha256`, `duration_sec`, `width`, `height` read from the mp4; new ads join
  the default playlist; updates lock the row. **Playlists**: `GET/POST/PATCH/DELETE` with
  weight, duration and weekday/date/time schedule. **Displays**: `GET`, `PATCH` (name,
  location, `playlist_id`, `layout_overrides` checked against the display settings),
  `DELETE`, `POST /displays/{id}/command`.

## Still different

### Not in Go yet (contract only)

- Statistics: `GET /stats/summary`, `/stats/timeseries`, `/stats/breakdown`, `/stats/export`.
- Audit: `GET /audit` (and recording every admin action).
- Client profile: `GET /client-profile/export`, `POST /client-profile/import`.
- Counter actions beyond call-next: `call-ticket`, `recall`, `start`, `complete`, `miss`,
  `transfer` (Go has `POST /tickets/{id}/recall` and `PATCH /tickets/{id} {status}`), and
  the missed-call policies (`missed_call.*`: grace, auto-recall, reinsert).
- `GET /queues`, `GET /tickets` (paged), `POST /tickets/{id}/cancel`,
  `POST /services/{id}/reset`, day close (`day_close.*`).
- Single-item reads: `GET /services/{id}`, `/counters/{id}`, `/displays/{id}`,
  `/playlists/{id}`, `/assets/{id}`; `DELETE /counters/{id}` (Go: `PATCH active=false`),
  `DELETE /priority-categories/{id}` (Go: `PATCH active=false`).
- `GET /settings/schema` and `GET /texts/catalog` (Go returns the definitions inside
  `GET /settings` and `GET /texts`).
- `GET /agents`; multi-branch `GET/POST/PATCH /branches`, `GET /branches/{id}/status`.

### Shape differences

| | Contract | Go |
|---|---|---|
| Ids | opaque strings (`svc_cash`) | integers |
| Roles | `superadmin, bank_admin, branch_manager, agent, viewer` | `admin, guichet` |
| User | `display_name`, `counter_id`, `last_login_at`, `branch_ids`; `PATCH /users/{id}` | `id, username, role, active, created_at`; `PUT /users/{id}` (partial) |
| Service | `code`, `name` in fr/en/ar | `prefix`, `label` (one language) |
| Ticket number | `number` "A001" + `seq` | `number` 12 + `code` "A-012" (digits from `numbering.digits`) |
| Ticket status | `waiting, called, serving, done, missed, cancelled` | `waiting, called, served, skipped` |
| Ad file | `url` = `/ads/{id}/file` served by the API | `url` = `/media/<file>` served by nginx (Range on); `sha256` in the record |
| Ad kinds | video and image | mp4 video only, upload limit `MAX_UPLOAD_MB` (1024) |
| Playlist item | `duration_sec` null = whole video; `schedule` null = always | `duration_sec` 0 = whole video; `schedule` always an object (`days_of_week` [] = every day, null bounds = none) |
| Display status | | also `is_new` until an admin edits it |

### Only in Go

`GET /status` and `GET /status/stream` (apps up/down and connected monitors, used by the
setup wizard), `GET /services/{id}/queue`, `POST /services/{id}/queue/next {counter}`,
`GET /monitor/tickets`, `GET /monitor/ads`, `GET/PATCH /branch`.

## Still to decide

1. Roles: keep the contract's five, or reduce the contract to two?
2. Ids: strings (contract) or integers (Go)?
3. Ticket statuses and the counter actions that go with them (`serving`, `missed`, `cancelled`).
