# Contract changes needed by the admin dashboard

> **Superseded in part (2026-12-08, constitution 2.0.0):** the API now matches the Go API: no
> `/api/v1` prefix, a Bearer token instead of the `bq_session` cookie, and `GET /events`
> (Server-Sent Events naming the changed table) plus `GET /live` instead of the WebSocket
> snapshot and numbered events. See `contracts/README.md` §2 and §6. What follows records the
> decisions as they were made.

**Status**: committed on `rania018/client-config-contract` with the mock (CR-1..CR-6, then
CR-7 found during US2; 50 tests green; `rania018/admin` is stacked on it), not yet agreed
with the backend side.

Constitution Principle I: a gap is fixed in `contracts/` first, with the mock and its tests in
the same change, and agreed with the backend side before the dashboard relies on it.
These changes go on `rania018/client-config-contract`; `rania018/admin` is then rebased on it.

All changes are additive (CR-7 adds an endpoint), except CR-1, which gives a shape to a field (`details`) that was
free-form, and CR-6, which takes the bank's look away from bank admins. No existing client
parses `validation_failed.details` (the TV and the kiosk do not call the endpoints that return
it), and no client but this dashboard changes settings or assets, so nothing breaks.

## CR-1. Structured validation errors

**Gap**: `validation_failed.details` is a list of English sentences (`"missedCall.graceMinutes:
must be ≤ 120"`). The dashboard cannot point at the wrong field (FR-020) or say it in the
user's language (FR-006).

**Change** (`models.schema.json`): new `ValidationIssue` `{ path, code, params?, message }`
and `ValidationIssueCode` (enum). `Error` now requires, with `if`/`then` on `code`:
`validation_failed` → `details: ValidationIssue[]` (at least one). All issues of a request
come back at once.

`path` rules: body field (`code`, `name.fr`, `items.2.durationSec`); for `PATCH /settings`
and `/texts` the key, plus `.<lang>` for a text language or the inner path of a structured
value (`hours.weekly.1.0`); `layoutOverrides.<key>`; query parameters by name; uploads
`file` / `kind` / `language` / the clip file name; profile import `settings.<key>`,
`texts.<key>`, `services.<code>`, `assets.<id>`, `profile.json`.

Issue codes (clients fall back to a generic "invalid value" for a code they do not know):

| Code | params |
|---|---|
| `required`, `invalid_value`, `invalid_body`, `duplicate_item`, `unknown_key`, `immutable`, `range_order`, `range_overlap`, `duration_required`, `voice_pack_invalid`, `profile_unreadable`, `file_missing`, `checksum_mismatch`, `asset_not_found` | none |
| `invalid_type` | `expected` |
| `invalid_format` | `format` (color, time, date-time, timezone, or a pattern) |
| `out_of_range` | `min`, `max` |
| `too_short` / `too_long` | `minLength` / `maxLength` (or `minItems` / `maxItems`) |
| `not_in_options` | `allowed` |
| `unknown_reference` | `entity` |
| `deprecated_key` | `replacedBy` |
| `scope_not_allowed` | `scopes` |
| `not_overridable` | none |
| `range_too_large` | `maxPoints` |
| `placeholders_mismatch` | `expected` |
| `language_not_allowed` | `allowed` |
| `unknown_variable` | `unknown`, `allowed` (CR-5) |
| `asset_kind` / `asset_language` | `allowed` / `expected` |
| `voice_pack_language` | `expected` |
| `voice_clip_missing` | `clip` |
| `profile_version` | `supported` |

**Mock**: `checkSettingValue`, `checkTextValue`, the voice-pack check, `validate()` in
`http.mjs` (Ajv errors mapped to issue codes with the instance path), and `profile.mjs`
return issues instead of strings. Every error body the mock sends is checked against
`Error`, and the tests validate every error response. **Tests**: settings, texts, bodies,
query parameters, playlists, layout overrides, voice packs and profile import assert
`path`, `code` and `params`.

## CR-2. Details of "in use" conflicts

**Gap**: `409 asset_in_use` returns references with no schema; `ad_in_use` and
`playlist_in_use` return none. US5 AS4–5 and US8 AS6 must show what uses the item.

**Change** (`models.schema.json`):

```jsonc
"AssetReference": {
  "oneOf": [
    { "type": "object", "required": ["kind", "key", "scope", "scopeId"],
      "properties": { "kind": { "const": "setting" }, "key": { "type": "string" },
                      "scope": { "$ref": "#/$defs/SettingScope" }, "scopeId": { "$ref": "#/$defs/NullableId" } },
      "additionalProperties": false },
    { "type": "object", "required": ["kind", "serviceId"],
      "properties": { "kind": { "const": "service" }, "serviceId": { "$ref": "#/$defs/Id" } },
      "additionalProperties": false }
  ]
}
```

- `asset_in_use.details` = `AssetReference[]`.
- `ad_in_use.details` = `{ "playlistIds": Id[] }`.
- `playlist_in_use.details` = `{ "displayIds": Id[] }`.

**Mock**: `assetRefs()` returns the new shape; ad and playlist deletes add details.
**Tests**: delete of a used asset / ad / playlist checks the details.

## CR-3. New displays

**Gap**: an auto-registered display cannot be told apart from a named one (US8 AS3).

**Change**: `Display.isNew: boolean` (required). `true` when the server auto-registers the
display; set to `false` by the first successful `PATCH /displays/{id}`. Read-only
(not in `DisplayInput`).

**Mock**: `registerDisplay` sets `isNew: true`; `PATCH` clears it; seed displays `false`.
**Tests**: connect with a new key → listed with `isNew: true`; rename → `false`.

## CR-4. Arabic labels for settings

**Gap**: 1 of 80 setting labels, 0 of 21 descriptions and few option labels have Arabic, so
the settings pages cannot be fully Arabic (FR-004, SC-008).

**Change** (data only; `I18nText` already allows `ar`): add `ar` to every `label`,
`description` and `options[].label` in `settings.json`. A mock test asserts every definition
has `fr`, `en` and `ar` for each of them, so future settings cannot miss it.

**Open point for the owner**: `ui.defaultLanguage` offers only `fr` and `en`. The dashboard
supports Arabic; the counter UI (coworker) may not yet. Proposed: add `ar` once the counter
UI supports it; until then, Arabic is chosen per browser only.

## CR-5. Variables of the QR code content

**Gap**: the variables allowed in `ticket.qrContent` are only written in the description
text, and the mock accepts any value. US7 AS5 needs the server to refuse unknown variables and
the dashboard to list the allowed ones.

**Change**: optional `SettingDefinition.variables: string[]` for `string` and `i18nText`
settings whose value may contain `{name}` tokens. `ticket.qrContent` gets
`["ticketId", "number", "branchCode", "serviceCode", "issuedAt"]`. The server rejects a value
using any other token (`unknown_variable`, `params.allowed`).

**Mock**: `checkSettingValue` checks tokens when `variables` is set. **Tests**: valid and
invalid `ticket.qrContent`.

## CR-6. The bank's look is superadmin-only

**Gap**: the role table let every bank admin replace the logo, fonts, name, palette and printed
logo that the vendor sets when installing a bank. The look should be the vendor's.

**Change**: optional `SettingDefinition.editRole: Role`, the lowest role that may set or clear
a setting (absent = `bank_admin`). `brand.*`, `theme.*` and `ticket.logo` get `superadmin`.
`PATCH /settings` with any such key from a lower role → `403 forbidden`, nothing saved. Asset
kinds used only by such settings (`logo`, `logoMono`, `background`, `font`, `ticketLogo`) need
superadmin to upload or delete; `icon` and `voicePack` stay bank_admin+. A client profile
import by a bank admin that would change the look is refused with 403 (dry run included).
README §6 role table updated.

**Mock**: `settingEditRole`, `assetEditRole` in `contracts.mjs`, derived from the registry; checks
in `PATCH /settings`, `POST/DELETE /assets`, `importProfile`. **Tests**: refusals for bank admin
on brand/theme/ticket.logo and the five asset kinds, bank admin still sets `kiosk.*` and
`ticket.headerText` and uploads icons; profile import refused for bank admin, allowed for super
and for a bank admin re-importing an unchanged look.

## CR-7. Agent names on the live view

**Gap**: FR-010 asks the live view to show each counter's agent, for every role that opens
it (viewer and up). `Counter` carries only `agentUserId`, and the one way to turn it into a
name, `GET /users`, is for bank admins and above. Branch managers and viewers can only see
that an agent is signed in. Found while building US2.

**Change** (`openapi.yaml`, `models.schema.json`): a read-only list of the agents of a branch,
with only what the live view needs.

```yaml
/agents:
  get:
    tags: [users]
    summary: Agents of a branch, by name (viewer+, branches they can access)
    parameters: [{ $ref: '#/components/parameters/branchId' }]
    responses:
      '200': { content: { application/json: { schema:
        { type: object, required: [items],
          properties: { items: { type: array, items: { $ref: './models.schema.json#/$defs/AgentRef' } } } } } } }
      '403': { $ref: '#/components/responses/Forbidden' }   # agent role, or branch not accessible
```

```jsonc
"AgentRef": {
  "type": "object",
  "required": ["id", "displayName", "counterId"],
  "properties": {
    "id": { "$ref": "#/$defs/Id" },
    "displayName": { "type": "string" },
    "counterId": { "$ref": "#/$defs/NullableId", "description": "Counter assigned to this agent, if any" }
  },
  "additionalProperties": false
}
```

- Lists active users with role `agent` who have access to `branchId`. Nothing else of the user
  (no username, role, last sign-in): the list says who sits where, nothing more.
- Roles: `viewer`, `branch_manager`, `bank_admin`, `superadmin`, for branches they can access
  (same check as `GET /tickets`). `agent` → `403`. README §6 role table: `viewer` "read live
  state, **agents' names** and stats of their branches".
- No new WebSocket event. As for displays ("Not changed" below), the dashboard reads the list
  after each snapshot, and again when a `counter.updated` names an `agentUserId` it does not
  know. A renamed agent shows the new name after the next snapshot.

**Why not elsewhere**:
- *`agentName` on `Counter`*: `Counter` is in every snapshot, including TVs and kiosks, which
  do not sign in. README §6 promises that devices on the LAN get no personal data.
- *`Snapshot.agents` for dashboard clients only* (like `displays`): a new agent or a rename
  would still need a REST read or a new event to show without reconnecting.
- *Open `GET /users` to managers and viewers*: it returns usernames, roles and last sign-in,
  more than the live view needs, and the list is for managing users (bank admins).
- Per-agent **figures** stay bank-admin-only (stats, exports); this shows only names.

**Mock**: `GET /agents` in `http.mjs` (store users filtered by role, `active` and
`branchIds`), `branchFor()` access check, `agent` refused. **Tests**: viewer and manager of
Centrale get its five agents with `counterId`; manager2 asking for Centrale → `403`; agent →
`403`; a deactivated agent is not listed; the body validates against the schema.

**Dashboard**: the branch store reads `GET /agents` after each snapshot, and once more per
unknown `agentUserId` from `counter.updated`; the live page shows the name for every role,
and "agent signed in" only for an id missing from the list.

**To agree with the backend side**: the endpoint name and the decision that viewers see
agents' names.

## Not changed (checked)

- **Today's tickets** are not in the snapshot; the dashboard reads `GET /tickets` once per
  snapshot (research R4). Adding them to every snapshot would load TVs and kiosks for nothing.
- **Asset "where used"** is computed by the dashboard from settings and services (research
  R16), with the CR-2 shape; no new endpoint.
- **New displays while the page is open**: the first `display.status` for an unknown id makes
  the dashboard re-read `GET /displays`; no new event.
- **Voice sample** is built in the browser from the pack zip (research R14).
