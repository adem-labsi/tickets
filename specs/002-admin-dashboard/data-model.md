# Data Model: Admin Dashboard

The dashboard stores no business data: every entity below is a contract type
(`contracts/models.schema.json`, `events.schema.json`) held in browser memory, or a view
model derived from them. Field lists of contract types are not repeated here; this file
describes what the dashboard keeps, how it derives it, and the rules it enforces before
sending anything.

## 1. Session

| Field | Type | From | Notes |
|---|---|---|---|
| `user` | `User` | `GET /auth/me`, `POST /auth/login` | `null` when signed out |
| `branches` | `Branch[]` | `GET /branches` | already filtered to the user's access |
| `selectedBranchId` | `Id \| null` | URL `?branch=`, else `localStorage`, else first of `branches` | `null` → `/no-branch` |
| `language` | `fr \| en \| ar` | `localStorage`, else `ui.defaultLanguage`, else browser, else `fr` | sets `<html lang dir>` |
| `returnTo` | path | set on 401 | used after sign-in |

Rules:
- `user.role === 'agent'` → only `/agent` is reachable.
- `branches.length === 1` → branch selector hidden.
- Refreshed (`/auth/me` + `/branches`) after any 403 and after every WS reconnect.

## 2. Permissions (derived)

`can(role, action): boolean`, a constant table copied from contract README §6. Actions:
`live.view`, `ticket.cancel`, `queue.reset`, `setup.edit` (branches, services, priorities,
counters, users), `user.grantAdmin`, `settings.view`, `settings.edit`, `texts.edit`,
`branding.edit`, `assets.edit`, `voice.edit`, `displays.view`, `displays.edit`,
`ads.edit`, `stats.view`, `stats.byAgent`, `audit.view`, `profile.export`, `profile.import`.
The full matrix is in [contracts/routes-and-roles.md](contracts/routes-and-roles.md).

Field-level rights come from the settings definitions, not from the table (CR-6):

- `canEditSetting(role, def)`: `settings.edit` and role rank ≥ `def.editRole ?? 'bank_admin'`.
  A field that fails it is read-only in every form (`branding.edit` = superadmin).
- `canEditAssetKind(role, kind)`: role rank ≥ the lowest `editRole` among the definitions
  whose `assetKinds` contain `kind` (`bank_admin` when none do). Today: `logo`, `logoMono`,
  `background`, `font`, `ticketLogo` → superadmin; `icon`, `voicePack` → bank_admin.
- Rank: viewer < agent < branch_manager < bank_admin < superadmin.

## 3. Live branch state (one per selected branch)

```
LiveState {
  status: 'connecting' | 'live' | 'offline'
  offlineSince: Timestamp | null
  serverOffsetMs: number          // serverTime − Date.now(), from each /live read
  branch, services, priorityCategories, counters, queues, recentCalls,
  settings (EffectiveSettings), texts (EffectiveTexts), assets, displays   // from GET /live
  tickets: Map<ticketId, Ticket>  // today's tickets, from GET /tickets
  ticketsLoaded: boolean
}
```

Transitions (`GET /events` names the table that changed; contracts/README.md §2):

| What happens | Effect |
|---|---|
| `/events` opens (first time or reconnect) | read `GET /live`: replace everything except `tickets`; `status=live`; reset backoff; read today's tickets and the agents |
| `/events` names a table in `/live` (tickets, counters, services, priority_categories, branches, settings, texts, assets, displays) | read `GET /live` again (one read ~100 ms after a burst), then tell the pages listening to that table |
| `tickets` | also read today's tickets again (`GET /tickets`, every page) |
| `users`, or a counter names an agent not known | read `GET /agents` again (once per unknown id) |
| `ads`, `playlists`, `display_commands` | only the pages listening to them read again |
| a page saved a display (PATCH/DELETE) | replace or drop that display at once |
| `/live` read fails, or the stream closes | `status=offline`, keep data, reconnect with backoff 1→30 s; a lost session (401) goes to sign-in |

Open forms (settings, texts) re-read their values on `settings`/`texts` and compare with what
they had: an edited key whose saved value moved becomes a conflict (R9).

Derived for the live view: per service `{waiting, estimatedWait, lastCall}` from `queues`;
per counter `{status, agent, currentTicket}` from `counters` + `tickets`; ticket list
filtered by number (exact or prefix), service and status.

## 4. Setup entities (US3)

Branch, Service, PriorityCategory, Counter, User: contract types, read with `GET` on page
open and after each change the user makes. Client checks before sending:

| Entity | Check | Server code if it disagrees |
|---|---|---|
| Service | `code` matches `^[A-Z]{1,2}$`; `name.fr` required; icon is an asset of kind `icon` | `duplicate_code`, `validation_failed` |
| Service delete | offered "deactivate" when refused | `service_has_waiting_tickets` |
| Counter | `number ≥ 1`; at least one service | `duplicate_number`; delete: `counter_open` |
| User | username 3–64; password ≥ 8 on create; role list excludes `bank_admin`/`superadmin` unless current user is `superadmin`; counter picker lists only counters of the user's branches | `duplicate_username`, `forbidden` |
| User delete | own account: action hidden | `cannot_delete_self` |
| Branch | `code` unique; timezone from `Intl.supportedValuesOf('timeZone')` | `duplicate_code`, `validation_failed` |

Service order: a drag produces new `sortOrder` values; only changed services are patched.

## 5. Settings form (US4, and the settings parts of US5, US7, US9)

```
SettingsForm {
  scope: 'global' | 'branch' | 'service'
  scopeId: Id | null
  definitions: SettingDefinition[]       // GET /settings/schema, minus replacedBy
  stored: { global, branch?, service? }  // GET /settings values per scope level
  effective: EffectiveSettings           // from GET /settings at this scope
  edits: Map<key, value | null>          // null = "use the level above"
  conflicts: Set<key>                    // changed by someone else while edited (R9)
  errors: Map<path, ValidationIssue>     // client checks + server details (CR-1)
}
```

- **Source of a value** at scope S: the first of `service → branch → global` (starting at S)
  whose stored values contain the key; otherwise `default`.
- **Visible** if no `replacedBy`, S is in `scopes`, and `dependsOn` is unset or
  `value(dependsOn.key)` (edits first, then effective) is in `dependsOn.values`.
- **Read-only** unless `can(role, 'settings.edit')`.
- **Save**: one `PATCH /settings` with `edits`; success replaces `stored`/`effective` and
  clears `edits`; `400` maps `details[].path` to fields and keeps `edits`.
- Client validation by type: integer/number within `min`/`max`; enum in `options`;
  enumList subset of `options`, no duplicates; i18nText `fr` required; color `#RRGGBB`;
  time `HH:MM`; weeklyHours ranges with start < end and no overlap per day; holidays valid
  dates; asset id present in `assets` with kind in `assetKinds` and, for voice packs,
  `language === assetLanguage`.

## 6. Branding (US5)

- **Theme draft** (`ThemeDraft`): `theme.*`, `brand.*` effective values + edits; feeds the previews.
- **Contrast warning** (`ContrastWarning`): `{ fg: key, bg: key, ratio: number, screens: SettingAudience[] }`
  for each checked pair with `ratio < 4.5` (research R12). Never blocks saving.
- **Asset**: contract `Asset`, plus `references: AssetReference[]` computed per R16.
  `AssetReference` (CR-2): `{ kind: 'setting', key, scope, scopeId } | { kind: 'service',
  serviceId }`. Delete is offered only when `references` is empty; a `409 asset_in_use`
  still shows the server's list.
- **Upload** (`Upload`): `{ file, kind, language?, progress 0..1, state: 'sending'|'done'|'failed'|'cancelled' }`.
  Before sending: size ≤ 20 MB, file type plausible for `kind` (logo/logoMono/icon: PNG/SVG;
  ticketLogo: PNG; background: PNG/JPEG; font: TTF/OTF; voicePack: ZIP + language).

## 7. Customer text row (US6)

```
TextRow {
  key, audience (screens), maxLength, default: FullText,
  stored: { global?: I18nTextPartial, branch?: I18nTextPartial },
  effective: FullText, source per language: 'default' | 'bank' | 'branch',
  edit: I18nTextPartial | null,
  languages: Lang[]   // keys of default; never 'ar' for ticket.*
}
```

Rules per language value: `length ≤ maxLength`; `placeholders(value)` equals
`placeholders(default.fr)` (same names, same count); field direction `rtl` for `ar`.
Reset sends `null` for the key at this scope (whole override) or saves the override without
that language (one language).

## 8. Kiosk and ticket (US7)

Settings forms (§5) restricted to `kiosk.*` and `ticket.*`, plus:
- **Ticket blocks** (`TicketBlocks`): ordered `ticket.fields` (enumList) edited as a sortable list with
  on/off per block.
- **QR content** (`QrContent`): `ticket.qrContent` with `{variable}` tokens; allowed variables come from the
  definition's `variables` (CR-5); unknown → error listing the allowed ones.
- **Preview languages**: `ticket.languages ∩ {fr, en}`.

## 9. Displays, ads, playlists (US8)

- **Display**: contract `Display` (+ `isNew`, CR-3); `status`/`lastSeenAt` kept live by the
  branch store. Commands offered only when `status === 'online'`.
- **Layout override draft** (`LayoutOverrideDraft`): subset of definitions with `audience ∋ display`, no `asset`
  type, no `replacedBy`; compared with branch effective values to show "same as branch".
- **Ad**: contract `Ad`; upload state as §6 with 500 MB limit and PNG/JPEG/MP4.
- **Playlist draft** (`PlaylistDraft`): `name`, `items: PlaylistItem[]`. Checks: image items need
  `durationSec ≥ 1`; `weight` 1–10; schedule `startDate ≤ endDate`, `startTime < endTime`,
  `daysOfWeek ⊆ 0..6`; ads of the same branch only.

## 10. Voice pack (US9) (`VoicePack`)

- Upload per language with `kind=voicePack`, `language`.
- **Sample**: `pack.json` + clips read from the zip; sequence per
  `specs/001-tv-display/contracts/voice-pack.md` for a sample call (first service letter,
  number 45, counter 3), languages = the pack's language only.
- Active pack per language = setting `announcement.voicePack.<lang>`; removing it sends
  `null` (the TV's built-in voice applies).

## 11. Statistics query (US10)

```
StatsQuery { from, to (server-time dates in branch tz), branchId | null,
             serviceId?, metric, interval: 'hour' | 'day',
             by: 'branch' | 'service' | 'counter' | 'agent' | 'hourOfDay' }
```

- `by=agent` and export with agent column only when `can(role, 'stats.byAgent')`.
- `interval` defaults to `hour` for a 1-day period, `day` otherwise.
- **Empty**: `issued === 0` → "no data" state, no zero charts.
- Export file name: `tickets-<from>-<to>.<xlsx|csv>` (dates in `YYYY-MM-DD`).

## 12. Audit query (US11) (`AuditQuery`)

`{ from, to, userId?, action?, branchId?, cursor }`; pages appended with `nextCursor`
("load older"). Entry detail shows `before`/`after` as a key-by-key diff (added, removed,
changed). Branch managers see only their branches (server-filtered).

## 13. Client profile (US12)

- **Export**: `GET /client-profile/export` downloaded as is (server names the file).
- **Import** (`ProfileImport`): `{ file, preview: ClientProfileChange[] | null, problems: ValidationIssue[] | null,
  state: 'idle'|'previewing'|'ready'|'applying'|'done'|'failed' }`.
  1. `POST ?dryRun=true` → `preview` grouped by `type` and `action`;
     all `reuse` / empty → "nothing would change".
  2. Confirm → `POST` without `dryRun` → `done`; connected screens update by server events.
  3. `400` → `problems` listed, nothing applied.
