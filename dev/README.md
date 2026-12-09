# Developer tools

Not part of the ISO (`build-iso.sh` copies `scripts/`, not this folder).

| Tool | What it does |
|---|---|
| `check-all.sh` | Every automated test: Go API, admin dashboard, TV app |
| `go-api.sh` | jiro's Go API + PostgreSQL in Docker, on `:8080` |
| `go-api-check.py` | How far a running API is from `contracts/openapi.yaml` (reads only) |

## 1. Test everything since US3

### Automated

```bash
dev/check-all.sh                         # go + admin + tv, prints a summary at the end
dev/check-all.sh admin                   # one part
E2E='us0[3-9] us1' dev/check-all.sh admin   # only the e2e specs of US3 to US12
```

It covers everything on `rania018/admin` since US3. The Go API alignment is included: the
Bearer token, `/events` + `/live` and the root paths. Last full run (2026-12-08): mock 53
tests, admin type check + 375 unit + 74 e2e, build within budget, TV 8 unit + 28
integration checks. A red step gives its log above the summary.

The Node mock server was removed on 2026-12-09: the e2e tests and the hand checks below run
against the Go API (`dev/go-api.sh up`). Steps that name the mock's seed users or its
`_mock/*` controls need the matching data created on the Go API first.

### By hand

Each story's "Independent Test" from `specs/002-admin-dashboard/spec.md`.

```bash
dev/go-api.sh up                                       # terminal 1: Go API on :8080
cd admin && npm run dev                                # terminal 2: http://localhost:5173/admin/
tv-display/build/bq-tv --server http://localhost:8080 --branch br_central \
    --key dev-display-hall --config tv-display/tv.conf # terminal 3 (optional): a TV
```

Users: `super`, `admin`, `manager`, `manager2`, `viewer`, `agent1`, password `demo`.
`curl -XPOST localhost:8080/_mock/reset` goes back to the seed data.

| Story | Signed in as | Check |
|---|---|---|
| US3 setup | `admin` | Create a branch, a service, a priority category, a counter and an agent. The service shows on the live view. The new agent can sign in. |
| US4 settings | `admin` | Change a setting for the bank and override it for Centrale. Each branch shows its own effective value. Resetting the override returns to the bank value. |
| US5 look | `super`, then `admin` | Upload a logo and a font, set the name and two colours, and check the preview. As `admin` the page is read-only. The TV follows within 2 s. |
| US6 texts | `admin` | Change a French TV text for the bank and its Arabic text for one branch. The TV shows the new wording. |
| US7 kiosk & ticket | `admin` | Switch the kiosk layout and the ticket blocks. The previews follow. |
| US8 displays & ads | `manager` | With the TV running: rename it, change its playlist, send "identify" (the TV shows its name). Stop the TV: it goes offline in the list within a few seconds. |
| US9 voice | `admin` | Upload a bad voice pack (errors listed) and a good one (sample plays). Activate it; the TV uses it. |
| US10 stats | `manager` | Choose a period: key figures, chart, a breakdown, CSV/Excel export. |
| US11 audit | `admin` | Change a setting and reset a queue. Both appear in the audit log with user and before/after values. |
| US12 profile | `super` | Export, `_mock/reset`, import with the preview, confirm. Settings, texts, services and files are back. |
| Live updates | any | Open the live view in two tabs. A burst (`curl -XPOST localhost:8080/_mock/burst -H 'content-type: application/json' -d '{"count":20,"withinSec":5,"branchId":"br_central"}'`) shows in both. `curl -XPOST localhost:8080/_mock/drop-streams` shows "reconnecting", then back to normal. The TV announces each call once. |
| Login | any | Signing out removes the token. A token older than 12 h, or deleted from `localStorage` (`bq.admin.token`), sends you back to the sign-in page. |

## 2. The whole workflow with jiro's Go API


```bash
git fetch origin                      # jiro's latest, when GitHub works again
dev/go-api.sh up                      # builds golang/ of origin/jiro-claude, admin / admin1234
dev/go-api.sh up some-other-ref       # or any branch / commit with a golang/ folder
dev/go-api-check.py                   # which contract routes and behaviours it serves
cd admin && npm run dev               # the dashboard, now talking to Go
tv-display/build/bq-tv --server http://localhost:8080 --config tv-display/tv.conf
dev/go-api.sh logs | down | reset     # follow its log / stop / stop and wipe the database
```

Where it stands on 2026-12-08 (`origin/jiro-claude` at 350a416):

- `go-api-check.py`: **14 of 78** routes and **1 of 9** behaviours (only login).
  Run against the mock, it gives 78/78 and 9/9.
- Dashboard: sign-in succeeds, then the page says "Not found." because `GET /branches` is
  missing.
- TV: `/events?monitor=…` connects, but `GET /live` returns 404, so the TV stays on "offline"
  and retries.

The full list, and the decisions still open, are in
[`contracts/go-api-mismatches.md`](../contracts/go-api-mismatches.md). Each time jiro adds
endpoints, run `dev/go-api.sh up` again and then `dev/go-api-check.py`. When the checker
reports everything, the hand checks of section 1 can be run against Go in place of the mock.
The `_mock/*` controls stay mock-only, so use the counter actions to make calls.

## 3. Sending the work to jiro

jiro needs the contract (`contracts/`), the mismatch list and this checker.

**When GitHub login works:** push `rania018/admin` and open a pull request to `main`. jiro
can also fetch the branch.

**Without GitHub:** a git bundle is one file holding the commits he doesn't have yet. Send
it by mail, USB or chat:

```bash
git bundle create ~/bq-admin.bundle rania018/admin ^origin/jiro-claude
git bundle verify ~/bq-admin.bundle
# jiro, in his clone:
git fetch /path/to/bq-admin.bundle rania018/admin:rania018/admin
git switch rania018/admin             # or: git diff origin/jiro-claude...rania018/admin -- contracts
```
