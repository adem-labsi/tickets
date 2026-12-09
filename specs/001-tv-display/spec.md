# Feature Specification: TV Display ("Monitor Preview")

**Feature Branch**: `rania018/dashboard-tv`

**Created**: 2026-12-08

**Status**: Draft

**Input**: User description: "TV display ("Monitor Preview") for the bank branch hall: a full-screen app shown on the HDMI TV, started by the screen manager. It connects without auth to the branch server as a display, auto-registers, builds its state from the snapshot and applies events. It shows current/recent calls in the configured layout with ar/fr/en text, colors, ticker and server-corrected clock. Each call is announced one at a time, never overlapping, with the called ticket highlighted. Ads from the assigned playlist are cached locally, verified, played only from cache, cycled by weight and schedule using server time. Handles display commands and playlist changes. When the server is lost it keeps the last state, shows an offline indicator and reconnects with backoff 1 s → 30 s. Must be testable against the mock server and without a screen."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Customers see which ticket is called to which counter (Priority: P1)

A customer waiting in the branch hall holding ticket A045 looks at the TV. When an agent
calls A045, the TV shows "A045 → counter 3" prominently and highlights it for a few seconds;
afterwards it stays in the list of recent calls. The screen also shows, per service, how many
people are waiting.

**Why this priority**: This is the reason the TV exists. Without it customers cannot know
when it is their turn. It is a viable product on its own (calls-only layout, no sound, no ads).

**Independent Test**: Start the mock server and the display with the calls-only layout;
call tickets from the mock (or its simulator) and verify that each call appears within one
second with the right ticket number and counter number, and that the recent-calls list matches
the server.

**Acceptance Scenarios**:

1. **Given** the display is connected and showing the branch state, **When** an agent calls
   ticket A045 at counter 3, **Then** "A045" and counter "3" appear as the highlighted
   current call within 1 second, and stay highlighted for the configured highlight duration.
2. **Given** recent-calls mode is "last call per service", **When** tickets from several
   services are called, **Then** the screen shows one row per service with that service's
   latest call.
3. **Given** recent-calls mode is "last N calls", **When** more than N tickets are called,
   **Then** the screen shows exactly the N newest calls, newest first.
4. **Given** a ticket is recalled, **When** the recall event arrives, **Then** the ticket is
   highlighted again as the current call.
5. **Given** the display starts for the first time with a key the server does not know,
   **When** it connects, **Then** the server registers it and the display shows the branch's
   calls without any manual step on the TV.
6. **Given** the business day is closed, **When** the day-close event arrives, **Then** the
   recent-calls list and highlight are cleared.

---

### User Story 2 - Calls are announced by sound, one at a time (Priority: P2)

Customers who are not looking at the screen hear a chime and a voice saying the ticket number
(and the counter number, if enabled) in the configured languages and order, e.g. Arabic then
French. When several agents call at the same moment, the announcements play one after the
other and never overlap; while an announcement plays, ad sound is lowered.

**Why this priority**: Many customers do not watch the screen continuously; sound makes the
call noticeable. It depends on Story 1 (the call must be shown).

**Independent Test**: Run the mock's burst script (several calls within a second) and verify
from the display's log and audio output that every call is announced exactly once, in arrival
order, with no overlap, and that the highlighted ticket on screen follows the announcement.

**Acceptance Scenarios**:

1. **Given** announcement mode is "voice" with languages [ar, fr] and repeat 1, **When**
   ticket A045 is called at counter 3, **Then** a chime plays, then the call is spoken in
   Arabic, then in French, once.
2. **Given** 5 calls arrive within 1 second, **When** they are announced, **Then** all 5 are
   played in arrival order, none overlapping, and each one's ticket is highlighted while it is
   announced.
3. **Given** mode is "chime", **When** a ticket is called, **Then** only the chime plays.
   **Given** mode is "none", **Then** nothing plays.
4. **Given** "announce counter number" is off, **When** a ticket is called, **Then** the
   voice says only the ticket number.
5. **Given** an ad video with sound is playing, **When** an announcement starts, **Then** ad
   volume drops to the configured duck percentage and returns to normal after the announcement.

---

### User Story 3 - Advertising plays beside the calls, even when the server is down (Priority: P3)

The branch manager assigns a playlist of images and videos to the TV in the dashboard. The TV
downloads the files, checks they are intact, and plays them in the ad area of the layout
(left, right, top or full screen). Items play more or less often according to their weight
and only within their schedule (dates, weekdays, hours). If the server goes down, ads keep
playing from what was already downloaded. When the playlist changes, new files are downloaded
in the background and the new playlist starts after the current item ends.

**Why this priority**: Ads are a commercial feature for the bank but not needed for the queue
to work.

**Independent Test**: Upload ads to the mock, assign a playlist with different weights and
schedules, and verify the play order over a cycle; stop the mock and verify playback
continues; change the playlist and verify the switch happens at the end of the current item.

**Acceptance Scenarios**:

1. **Given** a playlist with item X (weight 3) and item Y (weight 1), **When** one cycle
   plays, **Then** X plays 3 times and Y once, and the X plays are not all consecutive.
2. **Given** an item scheduled for weekdays 08:00–12:00 by server time, **When** the server
   time is 13:00, **Then** the item is skipped.
3. **Given** a downloaded file whose content does not match its published hash, **When** the
   download completes, **Then** it is discarded and never played, and the download is retried
   later.
4. **Given** ads are cached and the server stops, **When** the current ad ends, **Then** the
   next ad plays from the cache without interruption.
5. **Given** a playlist change, **When** the new files are downloaded, **Then** the new
   playlist starts after the current item finishes; items whose files are not yet downloaded
   are skipped until they are.
6. **Given** the layout is "calls only", **Then** no ads are shown or played.
7. **Given** a call is highlighted while the layout is "ads full screen", **Then** the call is
   shown over the ad for the highlight duration.

---

### User Story 4 - Appearance follows the bank's settings (Priority: P3)

The admin chooses, globally, per branch, or for this specific TV: the layout, ad share of the
screen, languages and whether they are shown side by side or alternate, Arabic or Western
digits, the primary and accent colours, a scrolling ticker text, the clock, the waiting count
and estimated wait. The TV applies changes live, without a restart.

**Why this priority**: Needed for branding and for different screens in one branch (hall vs.
floor), but defaults already give a usable screen.

**Independent Test**: Change each display setting (and a per-display override) in the mock and
verify the TV updates within 2 seconds and matches the expected look (screenshot comparison).

**Acceptance Scenarios**:

1. **Given** the branch layout is "ads left" and this TV has an override "calls only", **Then**
   this TV shows calls only while other TVs show ads left.
2. **Given** languages [ar, fr] in side-by-side mode, **Then** every label appears in both
   languages, Arabic right-to-left. In alternate mode, the labels switch language every
   configured interval.
3. **Given** digits "eastern", **Then** numbers inside Arabic text use Eastern Arabic digits;
   ticket numbers keep their printed form so they match the paper ticket.
4. **Given** the ticker text is empty for all languages, **Then** no ticker band is shown.
5. **Given** the TV's own clock is 2 hours off from the server, **Then** the on-screen clock
   shows the server time (within 2 seconds).

---

### User Story 5 - The TV survives network loss and is manageable remotely (Priority: P2)

If the network or server drops, the TV keeps showing the last known calls and ads and shows a
small "offline" indicator; it reconnects by itself and catches up. From the dashboard, the
manager can ask a TV to identify itself, reload, restart, or clear its ad cache.

**Why this priority**: A blank or frozen TV in the hall is very visible to customers; remote
commands avoid a technician visit.

**Independent Test**: Stop and restart the mock while the display runs, and send each command
from the mock; verify indicator, reconnect timing and command effects.

**Acceptance Scenarios**:

1. **Given** the TV is connected, **When** the server stops, **Then** within 5 seconds an
   offline indicator appears and the last calls and ads remain on screen.
2. **Given** the server is down, **Then** the TV retries after 1 s, 2 s, 4 s … never waiting
   more than 30 s between tries; **When** the server returns, **Then** the TV reconnects, the
   indicator disappears, and the screen matches the server's current state.
3. **Given** the TV is restarted while the server is down, **Then** it shows the last known
   state and plays cached ads, with the offline indicator.
4. **Given** the "identify" command, **Then** the TV shows its name, location and key over the
   screen for 10 seconds.
5. **Given** "reload", **Then** the TV reconnects and rebuilds its state; "restartApp" makes
   it exit so it is restarted; "clearCache" deletes the cached ads and downloads them again.

---

### Edge Cases

- An event arrives with an id less than or equal to one already applied: it is ignored.
- An event refers to an unknown service or counter: the display asks the server for a fresh
  state instead of guessing.
- A burst of calls larger than can be announced in time: announcements are never dropped, but a
  call older than 2 minutes still waiting in the announcement queue is shown but not spoken.
- A ticket is called again (recall) while its earlier announcement is still queued: both are
  announced, in order.
- The server sends a new full state at any time: it replaces the screen's state without
  replaying announcements for calls already in it.
- No playlist is assigned or every item is out of schedule: the ad area shows the branch
  name/logo placeholder in the primary colour.
- Disk is full or a download fails part-way: the download resumes later from where it stopped;
  playback is not affected.
- The TV is unplugged and plugged again: the screen manager handles it; the app keeps running.
- An unsupported file type in a playlist: the item is skipped and logged.
- The display is connected to a server hosting many branches but no branch is configured: it
  shows a clear "branch not configured" message with its key instead of a blank screen.

## Clarifications

### Session 2026-12-08

- Q: How are offline voice announcements produced? → A: Pre-recorded clips per language,
  played in sequence; final recordings supplied later, placeholders for development.

## Requirements *(mandatory)*

### Functional Requirements

**Connection and state**

- **FR-001**: The display MUST connect to the branch server as an unauthenticated display
  client, identifying itself with a stable key derived from the machine identity and the
  output it is shown on, plus its name and app version.
- **FR-002**: The display MUST take the server's full state on every connection as its
  complete state and then apply only events newer than that state; older or duplicate
  events MUST be ignored.
- **FR-003**: The display MUST never change server state; it only receives.
- **FR-004**: When the connection is lost, the display MUST keep its last state on screen,
  show an offline indicator within 5 seconds, and retry with exponential backoff from 1 s
  doubling up to 30 s.
- **FR-005**: The display MUST detect a silent connection (no traffic for 45 s) and treat it
  as lost.
- **FR-006**: The display MUST save its last state and playlist to local storage so that
  after a restart without server it shows them (with the offline indicator).

**Calls**

- **FR-007**: The display MUST show the current call (ticket number and counter number)
  highlighted for `display.callHighlightSec`.
- **FR-008**: The display MUST show recent calls either as the last call of each service or
  as the last N calls, per `display.recentCallsMode` / `display.recentCallsCount`.
- **FR-009**: When enabled, the display MUST show for each service its waiting count and/or
  estimated wait.
- **FR-010**: On day close the display MUST clear recent calls and the highlight.

**Announcements**

- **FR-011**: Each call and recall event MUST be added to a first-in-first-out announcement
  queue and played one at a time, never overlapping.
- **FR-012**: An announcement MUST follow `announcement.mode` (none / chime / voice), the
  ordered `announcement.languages`, `announcement.repeat`, `announcement.speakCounter` and
  `announcement.volume`.
- **FR-013**: While an announcement plays, ad audio MUST be at `announcement.duckAdsPercent`
  of its normal volume.
- **FR-014**: The highlighted call on screen MUST be the one being announced while the queue
  is not empty.
- **FR-015**: Voice announcements MUST be produced offline by playing, in sequence,
  pre-recorded clips shipped with the app for each language (chime, "ticket", each letter,
  numbers, "counter"). The clip set MUST be replaceable without changing the app, so final
  recordings can be dropped in; placeholder clips are acceptable for development. A missing
  clip MUST NOT block the queue: that part is skipped and logged.

**Layout and appearance**

- **FR-016**: The display MUST support the layouts ads-left, ads-right, ads-top,
  ads-fullscreen and calls-only, with the ad share of the screen from
  `display.adRatioPercent`.
- **FR-017**: Effective settings MUST be: this display's overrides, then the values the server
  sends for the branch. Setting changes MUST apply live within 2 seconds.
- **FR-018**: The display MUST show labels in the configured languages, side by side or
  alternating at the configured interval; Arabic MUST render right-to-left, with Eastern or
  Western digits per `display.digits`.
- **FR-019**: The display MUST apply primary and accent colours, show the ticker when it has
  text, and show the clock when enabled.
- **FR-020**: The on-screen clock and ad schedules MUST use server-corrected time, updated from
  every full state and heartbeat reply.

**Ads**

- **FR-021**: The display MUST download every ad of its assigned playlist to a local cache
  identified by the file's published hash, verify the hash, and discard mismatches.
- **FR-022**: Downloads MUST resume interrupted transfers and avoid re-downloading unchanged
  files.
- **FR-023**: Ads MUST play only from the local cache.
- **FR-024**: Each playlist cycle MUST play every in-schedule item `weight` times, spreading
  repeats of the same item through the cycle.
- **FR-025**: An item MUST play only when server-corrected time is within its date range,
  weekdays and time window.
- **FR-026**: Images MUST be shown for their configured duration; videos for their full length
  unless a duration is set.
- **FR-027**: On playlist change, the display MUST download missing files in the background and
  switch at the end of the current item; cached files no longer used by the playlist MUST be
  removed after the switch.

**Remote commands**

- **FR-028**: The display MUST execute `identify` (show name, location and key for 10 s),
  `reload` (reconnect and rebuild state), `restartApp` (exit so it is restarted) and
  `clearCache` (delete and re-download ads).

**Operation**

- **FR-029**: The display MUST read its server address and optional branch from a local
  configuration file; the branch may be omitted when the server hosts one branch.
- **FR-030**: The display MUST log connection changes, received event types, announcements,
  downloads and errors to the system journal.
- **FR-031**: The display MUST be runnable and testable on a developer machine against the
  mock server, including without a physical screen.

### Key Entities

- **Display state**: the branch, its services, counters, queue summaries, recent calls,
  effective settings, this display's record (name, location, key, overrides) and the id of the
  last applied event.
- **Call**: ticket number, service, counter number, time called, whether it is a recall.
- **Announcement**: a call waiting to be (or being) announced, in arrival order.
- **Playlist**: ordered items, each an ad with a duration, a weight (1–10) and an optional
  schedule (date range, weekdays, time window).
- **Ad / cached file**: an image or video identified by its hash, with size and type; present,
  downloading, or invalid in the local cache.
- **Clock offset**: the difference between server time and local time, used for the clock
  and schedules.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A call made by an agent appears on the TV within 1 second on the branch LAN.
- **SC-002**: In a burst of 10 calls within 2 seconds, 100% are announced, in order, with no
  overlapping audio.
- **SC-003**: After a server outage of any length, the TV shows the server's current state
  within 31 seconds of the server being reachable again, without anyone touching the TV.
- **SC-004**: With the server down, ads play continuously for at least 24 hours from the
  cache, with no blank ad area.
- **SC-005**: Over 100 playlist cycles, each item's play count matches its weight exactly, and
  no item plays outside its schedule.
- **SC-006**: A settings change made in the dashboard is visible on the TV within 2 seconds.
- **SC-007**: The app runs for 7 days of continuous simulated traffic without restart and
  without memory growth beyond 10%.
- **SC-008**: Every acceptance scenario above can be run on a developer machine without a TV.

## Assumptions

- The app is started, placed on the HDMI output, and restarted on crash by the existing
  screen manager; it simply opens one full-screen window.
- One TV app instance shows one branch. Multi-branch servers require the branch in the
  local configuration.
- The configuration file is written by the installer/wizard; this feature only reads it.
- Ad files are at most a few hundred MB each; local disk has room for the assigned playlist.
- Ticket numbers are always shown as printed (Latin letters and Western digits) so they match
  the paper ticket; the digit setting affects other numbers in Arabic text.
- Sound goes to the HDMI output via the system's default audio sink (configured outside this
  app).
- Management of displays, playlists and settings is done in the admin dashboard
  (separate feature); the TV has no input.
- The contract in `contracts/` is used as is; any gap found is raised as a contract change, not
  worked around in the app.
