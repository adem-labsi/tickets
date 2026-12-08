<!--
Sync Impact Report
- Version change: 1.1.0 → 2.0.0
- Principles redefined: III. "REST Changes State, WebSocket Reports It" becomes
  "REST Changes State, /events Says What Changed" (Server-Sent Events naming the changed
  table, then GET /live), to match the Go API.
- Principle I: ws-events.schema.json → events.schema.json. Principle II: the clock comes
  from /live and /health serverTime (no pong).
- Product Constraints: SPA users authenticate with a Bearer token, not the bq_session cookie.
- Removed sections: none
- Templates: plan/spec/tasks templates read this file at runtime; no edits required.
- Follow-up: specs/001 and specs/002 design docs updated to the new model.
- Earlier: 1.0.0 → 1.1.0 added VI. Client-Agnostic and the one-client constraint.
-->
# Bank Queue Constitution

## Core Principles

### I. Contract-First

- `contracts/` (`models.schema.json`, `openapi.yaml`, `events.schema.json`, `settings.json`,
  `strings.json`) is the single source of truth for every interface between the Go backend
  and its clients (admin/guichet SPA, Qt TV display, Qt kiosk).
- Clients and backend MUST conform to the contract. A client MUST NOT depend on behaviour
  that the contract does not describe.
- A change to any contract file MUST be agreed by both sides before code relies on it, and
  MUST update the mock server and its tests in the same change.
- The mock server's contract tests (`contracts/mock-server/test/`) are the conformance suite
  for the backend.

Rationale: several people build the clients and the backend in parallel; the contract is
what lets them work without waiting on each other.

### II. Offline-First and Resilient

- Deployed systems have no internet and no NTP. The server clock is the only time
  reference; clients MUST correct their clock from `serverTime` in `GET /live` and `GET /health`.
- When the server is unreachable, a client MUST keep showing its last known state, MUST
  show that it is offline, and MUST reconnect with exponential backoff from 1 s to 30 s.
- Media (ads) MUST play from a local, hash-verified cache so playback survives server loss.
- Updates and installs MUST work fully offline.

Rationale: bank branches lose connectivity and are never on the internet; a blank screen in
a branch hall is worse than slightly stale data.

### III. REST Changes State, /events Says What Changed

- State changes go through REST only. `GET /events` (Server-Sent Events) only names the
  table that changed; it carries no data and clients send nothing over it.
- On connect, on reconnect and after each event, clients read `GET /live` (or the REST
  resource the event names) and take the answer as their whole state. There is no event
  replay and no partial patching.
- Clients MUST NOT poll on a timer to stay current; they read only when an event or a
  reconnect asks them to.

Rationale: one simple, uniform sync model avoids the drift and race bugs of mixed
polling/push designs.

### IV. Testable Without Hardware

- Every component MUST be runnable and testable on a developer machine: against the mock
  server, and for Qt apps on the `offscreen` platform.
- Protocol and state logic (snapshot/event application, reconnect, queues, schedules, cache)
  MUST have automated tests. UI-only behaviour MAY be verified manually or by screenshot.
- Hardware-only concerns (touch mapping, HDMI audio) MUST be listed as explicit manual
  checks in the component README.

Rationale: target hardware is scarce and remote; most bugs must be caught before it.

### V. Simplicity and Minimal Footprint

- Runtime dependencies MUST come from Debian 13 (trixie) packages that the ISO ships
  (Qt 6.8, LGPL). Adding a runtime package requires adding it to `build-iso.sh`.
- Web clients are static builds served by nginx; no server-side Node at runtime.
- Build only what a spec requires (YAGNI). Any added complexity MUST be justified in the
  plan's Complexity Tracking section.

Rationale: the system ships as an offline ISO onto unknown hardware; every dependency is a
download, a licence and an upgrade risk.

### VI. Client-Agnostic

- The same build serves every client (bank). Code MUST NOT contain client-specific values:
  names, logos, colours, fonts, user-facing texts, sounds or layout choices.
- Every such value is data, set from the admin: a setting (`settings.json`), a text override
  (`strings.json`), or an uploaded asset. Each has a neutral default in `contracts/`.
- Apps MUST take colours, fonts, texts and images from the effective settings, texts and
  assets, never from literals. Layout templates are built into the apps once and chosen per
  client through a setting.
- Assets (logos, fonts, voice packs) follow the media rule of Principle II: they play from a
  local, hash-verified cache.
- A client's whole configuration MUST be exportable and importable as one bundle, so a new
  installation is configured without touching code.

Rationale: the product is sold to several banks; a per-client code change is a fork to
maintain, test and ship forever.

## Product Constraints

- UI languages are Arabic, French and English; Arabic text MUST render right-to-left.
- Printed tickets MUST NEVER be in Arabic (FR/EN only).
- Tickets carry no personal data.
- Devices (TV display, kiosk) are unauthenticated on the branch LAN; users of the SPA
  authenticate with a Bearer token from `POST /auth/login` and roles from the contract.
- Admin actions MUST be recorded in the audit log.
- One installation serves exactly one client (bank); the `global` settings scope is that
  client. There is no multi-tenant server.
- Both deployments MUST work: one server per branch, and one central server for many
  branches (`branchId` scoping).
- One monorepo holds every component.

## Development Workflow

- Each feature goes through Spec Kit: specify → (clarify) → plan → tasks → implement.
- The owner reviews the spec and the plan before tasks are generated and code is written.
- Each component keeps a README that covers build, test without hardware, and manual
  hardware checks.
- Work happens on a branch, and lands through a reviewed pull request.

## Governance

This constitution takes precedence over other practices in the repository. Plans MUST include
a Constitution Check against the principles above; violations MUST be justified in Complexity
Tracking or the design changed.

Amendments are made by pull request that updates this file and its version:
MAJOR for removing or redefining a principle, MINOR for adding a principle or section or
materially expanding guidance, PATCH for wording and clarifications.

Reviews of pull requests MUST check compliance with the Core Principles.

**Version**: 2.0.0 | **Ratified**: 2026-12-08 | **Last Amended**: 2026-12-08
