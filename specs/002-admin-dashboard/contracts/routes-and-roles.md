# Routes and roles

The dashboard is served at `/admin/`. Every page below is a client route of the SPA. The
selected branch travels as `?branch=<id>` on branch-scoped pages. Roles come from the
contract (README §6); the server enforces them too, and the dashboard hides what a role
cannot do (SC-007).

Legend: **R** = page visible, read only. **W** = page visible with its actions.
— = not in the menu; opening the URL shows "not allowed".

## Pages

| Route | Story | viewer | branch_manager | bank_admin | superadmin | Contract operations |
|---|---|---|---|---|---|---|
| `/login` | US1 | public | public | public | public | `POST /auth/login`, `GET /health` |
| `/agent` | US1 | — | — | — | — | (agents only: link to `/guichet/`, sign out) |
| `/no-branch` | US1 | R | R | R | R | `GET /branches` |
| `/live` (home) | US2 | R | W | W | W | WS `client=dashboard`, `GET /tickets`, `POST /tickets/{id}/cancel`, `POST /services/{id}/reset` |
| `/setup/branches` | US3 | — | — | W | W | `GET/POST /branches`, `PATCH /branches/{id}` |
| `/setup/services` | US3 | — | — | W | W | `GET/POST /services`, `PATCH/DELETE /services/{id}` |
| `/setup/priorities` | US3 | — | — | W | W | `GET/POST /priority-categories`, `PATCH/DELETE …/{id}` |
| `/setup/counters` | US3 | — | — | W | W | `GET/POST /counters`, `PATCH/DELETE /counters/{id}` |
| `/setup/users` | US3 | — | — | W | W | `GET/POST /users`, `PATCH/DELETE /users/{id}` |
| `/settings/[group]` | US4 | R | R | W | W | `GET /settings/schema`, `GET/PATCH /settings` |
| `/branding` | US5 | — | — | R | W | settings `brand.*`, `theme.*` (`editRole: superadmin`); `GET /assets`, `GET /texts` (preview) |
| `/branding/library` | US5 | — | — | W¹ | W | `GET/POST /assets`, `DELETE /assets/{id}`, `GET /settings` (references) |
| `/texts` | US6 | R | R | W | W | `GET /texts/catalog`, `GET/PATCH /texts` |
| `/kiosk` | US7 | — | — | W | W | settings `kiosk.*`; `GET /services`, `GET /assets` |
| `/ticket` | US7 | — | — | W² | W | settings `ticket.*` |
| `/displays` | US8 | — | W | W | W | `/live` `displays` (read again on `displays`), `GET /displays`, `PATCH/DELETE /displays/{id}`, `POST /displays/{id}/command` |
| `/ads` | US8 | — | W | W | W | `GET/POST /ads`, `DELETE /ads/{id}` |
| `/playlists` | US8 | — | W | W | W | `GET/POST /playlists`, `PATCH/DELETE /playlists/{id}` |
| `/voice` | US9 | — | — | W | W | `POST /assets` (voicePack), settings `announcement.voicePack.*` |
| `/stats` | US10 | R | R | R | R | `GET /stats/summary`, `/timeseries`, `/breakdown`, `/export` |
| `/audit` | US11 | — | R | R | R | `GET /audit` |
| `/profile` | US12 | — | — | W | W | `GET /client-profile/export`, `POST /client-profile/import` |

Viewers and branch managers see `/settings` and `/texts` read-only (US4 AS6). The branding,
kiosk, ticket and voice pages are configuration editors, so they are shown to bank admins and
above only.

The bank's look belongs to the vendor (CR-6). Each setting definition carries `editRole`
(absent = `bank_admin`); `brand.*`, `theme.*` and `ticket.logo` are `superadmin`. Any form
shows a field read-only when `editRole` is above the user's role, so:

- ¹ bank admins upload and delete only `icon` and `voicePack` assets; `logo`, `logoMono`,
  `background`, `font` and `ticketLogo` are superadmin-only (the kinds only those settings use).
- ² on `/ticket`, the printed logo (`ticket.logo`) is read-only for bank admins; every other
  ticket field is editable.

## Actions inside pages

| Action | viewer | branch_manager | bank_admin | superadmin |
|---|---|---|---|---|
| Cancel a ticket, reset a service queue | — | ✓ | ✓ | ✓ |
| Create/edit/delete branches, services, priorities, counters, users | — | — | ✓ | ✓ |
| Grant `bank_admin` or `superadmin` | — | — | — | ✓ |
| Delete own account | — | — | — | — |
| Change settings, texts, kiosk, ticket (except printed logo), voice | — | — | ✓ | ✓ |
| Change the bank's look: logos, fonts, background, name, palette, printed logo (`editRole: superadmin`) | — | — | — | ✓ |
| Upload/delete service icons and voice packs | — | — | ✓ | ✓ |
| Manage displays, send commands, ads, playlists | — | ✓ | ✓ | ✓ |
| Statistics by agent; agent column in exports | — | — | ✓ | ✓ |
| Export / import client profile | — | — | ✓³ | ✓ |

³ A bank admin's import that would change the look is refused (`403 forbidden`, dry run
included); one that leaves the look as it is goes through.

`agent` has no page except `/agent` (US1 AS5).

## Navigation rules

- After sign-in: `returnTo` if set and allowed, else `/live` for the first accessible branch.
- 401 on any call or on socket reconnect → `/login?next=<path>`.
- 403 → message, session refresh; if the page is no longer allowed → `/live`.
- Branch removed from the user's access → next accessible branch, or `/no-branch`.
- One branch on the server → no branch selector anywhere.
