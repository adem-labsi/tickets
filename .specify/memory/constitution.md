<!--
Sync Impact Report
- Version change: (template, unversioned) → 1.0.0
- Principles defined (all new):
  I. Contract-First
  II. Offline-First and Resilient
  III. REST Changes State, WebSocket Reports It
  IV. Testable Without Hardware
  V. Simplicity and Minimal Footprint
- Added sections: Product Constraints; Development Workflow; Governance
- Removed sections: none
- Templates: plan/spec/tasks templates read this file at runtime; no edits required.
- Deferred TODOs: none
-->
# Bank Queue Constitution

## Core Principles

### I. Contract-First

- `contracts/` (`models.schema.json`, `openapi.yaml`, `ws-events.schema.json`, `settings.json`)
  is the single source of truth for every interface between the Go backend and its clients
  (admin/guichet SPA, Qt TV display, Qt kiosk).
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
  reference; clients MUST correct their clock from `snapshot.serverTime` / `pong.serverTime`.
- When the server is unreachable, a client MUST keep showing its last known state, MUST
  show that it is offline, and MUST reconnect with exponential backoff from 1 s to 30 s.
- Media (ads) MUST play from a local, hash-verified cache so playback survives server loss.
- Updates and installs MUST work fully offline.

Rationale: bank branches lose connectivity and are never on the internet; a blank screen in
a branch hall is worse than slightly stale data.

### III. REST Changes State, WebSocket Reports It

- State changes go through REST only. Over the WebSocket, clients send only `resync` and
  `ping`.
- On connect, clients take the `snapshot` as their whole state, then apply events. Events
  with `id <= lastEventId` MUST be dropped. A new snapshot replaces the state entirely.
- Every reconnect starts from a fresh snapshot; there is no replay logic. Clients MUST NOT
  poll REST to stay current.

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

## Product Constraints

- UI languages are Arabic, French and English; Arabic text MUST render right-to-left.
- Printed tickets MUST NEVER be in Arabic (FR/EN only).
- Tickets carry no personal data.
- Devices (TV display, kiosk) are unauthenticated on the branch LAN; users of the SPA
  authenticate with the `bq_session` cookie and roles from the contract.
- Admin actions MUST be recorded in the audit log.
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

**Version**: 1.0.0 | **Ratified**: 2026-12-08 | **Last Amended**: 2026-12-08
