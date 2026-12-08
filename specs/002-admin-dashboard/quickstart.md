# Quickstart: validate the admin dashboard

How to run the dashboard against the mock and check each user story's independent test.
Contract details: [contracts/](contracts/); state rules: [data-model.md](data-model.md).

## Prerequisites

- Node ≥ 22, npm.
- The contract changes CR-1..CR-6 merged into `contracts/` (the mock tests cover them).
- For e2e: `npx playwright install chromium` once (downloads a browser; dev machine only).
- Optional: `tv-display` built (`tv-display/build/bq-tv`) to watch branding reach a real TV app.

## Run

```bash
# terminal 1: mock server (simulator on, x10 speed)
cd contracts/mock-server && npm install && npm start

# terminal 2: dashboard
cd admin && npm install && npm run dev     # generates types, opens http://localhost:5173/admin/
```

Seeded logins (password `demo`): `super`, `admin`, `manager` (Centrale), `manager2` (Est),
`viewer` (Centrale), `agent1`.

Useful mock controls (mock only, not part of the contract):

```bash
curl -XPOST localhost:8080/api/v1/_mock/reset
curl -XPOST localhost:8080/api/v1/_mock/sim -H 'content-type: application/json' -d '{"running":false}'
curl -XPOST localhost:8080/api/v1/_mock/burst -H 'content-type: application/json' -d '{"count":20,"withinSec":5,"branchId":"br_central"}'
```

## Automated checks

```bash
cd admin
npm run check        # svelte-check: types against the generated contract types
npm test             # Vitest unit tests (sync reducer, socket backoff, permissions, i18n parity, …)
npm run test:e2e     # Playwright: starts the mock and the dev server, one spec per story
npm run build        # static output in admin/build/
```

Expected: all green; `npm run build` produces `build/index.html` and no request in the built
files points outside the server (a unit test greps `build/` for `http://` / `https://`).

## Story checks (manual walk-through = the e2e specs)

| Story | Steps | Expected |
|---|---|---|
| US1 Sign in | Sign in as `viewer`, `manager`, `admin`, `super`, `agent1`; wrong password once; switch FR/EN/AR; restart the mock while signed in, then click anything | Menus match [routes-and-roles.md](contracts/routes-and-roles.md); viewer sees no change actions; agent sees the `/guichet/` page; wrong password message names no field; Arabic is RTL; after restart → sign-in, then back to the same page |
| US2 Live view | `manager`, `/live`, simulator running; issue a ticket with `curl -XPOST localhost:8080/api/v1/tickets -d '{"branchId":"br_central","serviceId":"svc_cash"}' -H 'content-type: application/json'`; cancel one ticket; reset service A; stop the mock 10 s, start it again | Waiting count and list update < 2 s; cancelled ticket leaves the queue; reset shows the number cancelled; "not live" badge while down, live again ≤ 35 s, data kept meanwhile |
| US3 Setup | `admin`: create branch, service `E` (three names), priority category, counter with service E, agent user on that counter; reuse code `A`; delete service A with waiting tickets; delete open counter 1; drag services | New service in the kiosk snapshot (`npm run tail -- kiosk`); new agent signs in to the counter API; `duplicate_code` shown on the code field; deactivate offered; "close it first"; order saved |
| US4 Settings | `admin`: set `missedCall.graceMinutes` at bank level, override for Centrale, compare Centrale and Est, reset the override; enter an invalid hours range; open as `manager` | Source labels (default/bank/branch/service) correct; invalid fields pointed out, nothing saved; deprecated `display.primaryColor` never shown; manager read-only |
| US5 Branding | `super`: upload a PNG logo and a TTF font, try a font as logo, set name and primary colour, pick a low-contrast text colour, look at the library, try to delete the used logo; run `npm run tail -- display`; then open the page as `admin` | Previews follow unsaved edits; as `admin` the page is read-only and the library offers only icons and voice packs; font as logo refused (`unsupported_media`); contrast warning names the pair and screens, save allowed; library lists usages; delete refused with list; display receives `settings.changed` / `assets.changed` < 2 s |
| US6 Texts | `admin`: change a TV text (FR) at bank level, its AR for Centrale; type past `maxLength`; remove `{count}`; open a `ticket.*` text; filter "changed only" | Counter shown, save refused for the field; placeholders listed; no Arabic field for ticket texts; Arabic input RTL; effective texts per branch correct; TV tail shows `texts.changed` |
| US7 Kiosk & ticket | `admin`: kiosk template "large buttons", keep one language; reorder/remove ticket blocks, 58 vs 80 mm; QR `{foo}`; look at the printed logo | Kiosk preview with real services and no language choice; ticket preview follows at the chosen width, never Arabic; QR refused with allowed variables; printed logo read-only |
| US8 Displays & ads | `manager`: connect a display (`npm run tail -- display` or `bq-tv`) with a new key; name it; send identify; stop it; upload an image ad, add it with weight 3 and a weekday-morning schedule; add an image without duration; delete a used ad / assigned playlist; set `callsOnly` for one display | New display flagged new; identify reaches it; offline within 30 s with last seen; refusals with reasons; only that display gets the layout |
| US9 Voice | `admin`: upload an FR pack missing clips, an FR pack as AR, a valid FR pack; play the sample; activate; remove | Missing clips listed by name; language mismatch refused; sample plays in the browser; active pack reaches the display tail; removing returns to the built-in voice |
| US10 Stats | `manager` then `admin`: last 7 days, Centrale then all branches; breakdown by service, hour, agent; export xlsx and csv; a period on a Friday (no history) | Figures < 3 s; agent breakdown and column for admin only; files named after the period; "no data" on the empty period |
| US11 Audit | `admin`: change a setting, reset a queue; open audit; filter by user and action; open an entry; as `manager2` | Both entries newest first with before/after; "load older" pages; manager2 sees only Est entries |
| US12 Profile | `super`: `POST /_mock/profile/bankA`; export; `POST /_mock/reset`; as `admin`, try the import (refused: it changes the look); as `super`, import with preview; confirm; import the same file again; import a damaged zip | Preview grouped by kind, nothing applied yet; after confirm, settings/texts/services/files equal the source; second preview "nothing would change"; damaged file lists problems, nothing applied |

## Manual-only checks (not automated)

- Every page at 1280×720 in FR and AR: no horizontal scroll, no untranslated text.
- An Arabic service name inside a French page stays RTL in its line.
- Upload a 400 MB MP4 ad: progress shown, cancel works, nothing left on the server.
- Change the browser clock by an hour: times shown still match the server.
