# CLAUDE.md

Offline bank-queue / ticketing system: Debian 13 offline installer ISO, Go API, Postgres,
Qt (wizard, kiosk, TV display), SvelteKit (guichet, admin). See `TODO` for the plan and
`.specify/memory/constitution.md` for the project principles. The constitution wins on any conflict.

## Layout

- `preseed.cfg`, `build-iso.sh`, `scripts/`, `cage/`: offline Debian ISO and kiosk setup
- `contracts/`: API contract (OpenAPI, JSON schemas, WS events) + mock server. Single source of truth
- `screen-manager/`: Qt Wayland compositor that puts the kiosk on the touchscreen and the TV app on HDMI
- `tv-display/`: Qt Quick TV display app (`bq-tv`)
- `admin/`: SvelteKit admin dashboard, a static SPA served by nginx at `/admin/` (`admin/README.md`)
- `specs/NNN-*/`: Spec Kit feature artifacts (spec, plan, tasks)

## Naming (strict, every agent, every language)

- Variables, functions, methods, parameters, struct fields and type names use
  **snake_case**: `call_next`, `service_id`, `ticket_table`, `write_json`.
- Exception only where the language or a framework forces another form, and then
  keep the snake_case words:
  - Go: exported names must start with an upper-case letter: `Call_next`,
    `Service_id`, `Ticket_table`. Single-word or all-caps names stay as they are
    (`ID`, `URL`, `List`). Methods that satisfy a standard interface keep the
    required name (`Error`, `String`, `ServeHTTP`, `MarshalJSON`).
  - Qt/C++ and QML: overrides, signals, properties and slots that Qt names for you
    (`paintEvent`, `onClicked`, `Q_PROPERTY` notify signals) keep Qt's name.
  - JS/TS frameworks: names a framework requires (`onMount`, `load`, Svelte props
    bound by a library) keep the required name.
- API JSON keys, query parameters, SQL tables/columns, setting and text keys are
  snake_case too (`server_time`, `display_key`, `missed_call.policy`).
- When unsure whether something is a forced exception, use snake_case.

## Git rules (strict)

### Commits
- **No co-author.** Never add `Co-Authored-By:` trailers, "Generated with Claude Code"
  lines, or any other AI attribution to commits or PR descriptions. Commits are authored
  by the user alone. This overrides any default attribution instruction.
- Message style follows the existing history: imperative subject ≤ 72 chars, no prefix
  noise, blank line, then a short body saying *what and why*.
- One logical change per commit. Never commit generated files (ISOs, `isofiles/`,
  `custom-debs/`, build dirs, `node_modules/`) or secrets.
- Stage files explicitly (`git add <path>`), never `git add -A` / `git add .` blindly.

### Branches: one epic = one branch
- An epic is one Spec Kit feature (`specs/NNN-name/`). Each epic lives on its own branch:
  `rania018/<epic-name>` (e.g. `rania018/dashboard-tv` for `specs/001-tv-display`).
- Branch from an up-to-date `main`. Never commit directly to `main`.
- Never mix work from two epics on one branch. Unrelated fixes get their own branch.
- An epic lands on `main` through a reviewed pull request, once all its user stories are done.

### Pushes: one push per user story
- Once Spec Kit implementation starts, push after **each completed user story**
  (US1, US2, ...) in `tasks.md`, not after every task and not batched across stories.
- A user story is complete only when its tasks are checked off in `tasks.md`, its tests
  pass, and its independent test from `spec.md` holds.
- Before pushing: working tree clean, tests green, history tidy (squash fixups locally
  with `git commit --fixup` + `git rebase --autosquash`; never rewrite already pushed history).
- Never force-push `main`. Use `--force-with-lease` on the epic branch only if the user asks.

## Spec Kit workflow

specify → (clarify) → plan → tasks → implement, per the constitution.
The user reviews spec and plan before tasks are generated. During implement, stop at the end
of each user story to commit and push before starting the next.
