# Feature Specification: Admin Dashboard

**Feature Branch**: `rania018/admin`

**Created**: 2026-12-08

**Status**: Draft

**Input**: User description: "Admin dashboard (SvelteKit SPA, admin part; the guichet/counter UI is a separate feature by a coworker). Web admin for one bank's installation (one server per bank; it may host one or many branches). Built strictly against contracts/ and developed against the mock server. Static build served by nginx, works fully offline, UI in French and English (and Arabic with RTL), roles from the contract decide what each user sees and can do. Scope: sign in and navigation; live view of a branch; bank setup; settings; client branding; customer texts editor; kiosk screens and ticket template; voice packs; TV displays, ads and playlists; statistics; audit log; client profile export/import."

## User Scenarios & Testing *(mandatory)*

The users are bank staff: the **bank admin**, who sets up the bank; the
**branch manager**, who runs one or more branches day to day; the **viewer**, who only
looks; and the **vendor** (superadmin), who installs the system for a new bank and alone
sets the bank's look (logos, fonts, name, palette, printed ticket logo). Agents
work in the separate counter (guichet) application and do not use this dashboard.

Every story below works against the bank's server only. There is no internet.

### User Story 1 - Staff sign in and see only what their role allows (Priority: P1)

A branch manager opens the dashboard in a browser on the branch network, signs in with
their username and password, and lands on their branch. The menu shows only the sections
their role can use. If they manage several branches, a branch selector lists exactly
those branches. They sign out when done.

**Why this priority**: Nothing else in the dashboard can be used or tested without
signing in, and role checks protect every other story.

**Independent Test**: Against the mock server, sign in as each seeded user (viewer,
branch manager, bank admin, superadmin, agent) and check the menu, the branch selector and
the sign-out, with nothing else built.

**Acceptance Scenarios**:

1. **Given** a valid username and password, **When** the user signs in, **Then** they see
   the dashboard home for their first accessible branch within 2 seconds.
2. **Given** a wrong password, **When** the user signs in, **Then** they see a clear
   message and stay on the sign-in page; the message does not say which field was wrong.
3. **Given** a branch manager of one branch, **When** they open the branch selector,
   **Then** only that branch is listed; a bank admin with access to all branches sees all.
4. **Given** a viewer, **When** they open the dashboard, **Then** no action that changes
   data is shown anywhere.
5. **Given** an agent account, **When** it signs in, **Then** it is told this dashboard is
   not for agents and is pointed to the counter application.
6. **Given** a signed-in user whose session ends (sign-out elsewhere, server restart),
   **When** they do anything, **Then** they return to the sign-in page and, after signing
   in again, come back to the page they were on.
7. **Given** any page, **When** the user switches the interface language between French,
   English and Arabic, **Then** the whole interface changes language, and Arabic is laid
   out right to left.

---

### User Story 2 - A manager watches a branch live and handles problems (Priority: P1)

The branch manager keeps the live view open during the day. It shows, per service, how
many customers are waiting and the estimated wait; each counter with its status (open,
paused, closed), its agent and the ticket it is serving; and the list of today's tickets.
Everything updates by itself as tickets are issued and called. When something goes wrong
(a customer leaves, a service has to stop) the manager cancels a ticket or empties a
service's queue.

**Why this priority**: This is the daily reason a manager opens the dashboard, and it
proves that live updates work, which several later stories reuse.

**Independent Test**: With the mock server's simulator running, open the live view and
check that the waiting counts, counters and ticket list follow the simulator within
2 seconds without reloading; cancel a ticket and reset a queue and check the effect.

**Acceptance Scenarios**:

1. **Given** the live view is open, **When** a ticket is issued at the kiosk, **Then** the
   service's waiting count goes up and the ticket appears in today's list within 2 seconds,
   with no page reload.
2. **Given** the live view is open, **When** an agent calls, starts or finishes a ticket,
   **Then** the counter row and the ticket's status update within 2 seconds.
3. **Given** a waiting, called or missed ticket, **When** the manager cancels it and
   confirms, **Then** it shows as cancelled and leaves the queue.
4. **Given** a service with waiting tickets, **When** the manager resets that service's
   queue and confirms, **Then** every waiting ticket of that service in this branch is
   cancelled and the dashboard shows how many were cancelled.
5. **Given** the connection to the server drops, **When** the manager looks at the live
   view, **Then** it clearly says the data is not live, keeps the last known values, and
   becomes live again by itself when the server is back.
6. **Given** today's ticket list, **When** the manager searches by ticket number or filters
   by service or status, **Then** only matching tickets are shown.

---

### User Story 3 - The bank admin sets up branches, services, counters and users (Priority: P1)

Before a bank opens, the bank admin creates its branches, the services customers can
choose (code letter, name in Arabic, French and English, colour, icon, order, active or
not), the priority categories, the counters of each branch with the services they serve,
and the staff accounts with their role, branches and counter.

**Why this priority**: Without branches, services, counters and users nothing can run.
Every other admin task depends on this data.

**Independent Test**: Starting from the mock's seed data, create a branch, a service, a
priority category, a counter and an agent account, then check that the new service
appears in the kiosk's snapshot and the new agent can sign in to the counter application.

**Acceptance Scenarios**:

1. **Given** the services page, **When** the admin creates a service with code "E" and its
   three names, **Then** it appears in the list in its sort position, and the kiosk
   receives it.
2. **Given** a service code already in use, **When** the admin tries to reuse it, **Then**
   the form says the code is taken and nothing is saved.
3. **Given** a service with waiting tickets, **When** the admin tries to delete it,
   **Then** the dashboard explains it cannot be deleted now and offers to deactivate it.
4. **Given** the services list, **When** the admin drags services into a new order,
   **Then** that order is saved and used on the kiosk.
5. **Given** a counter that is open, **When** the admin tries to delete it, **Then** the
   dashboard explains it must be closed first.
6. **Given** the users page, **When** a bank admin creates a user, **Then** they can choose
   any role except bank admin and superadmin; only a superadmin can grant those two.
7. **Given** an agent account, **When** the admin assigns it a counter, **Then** only
   counters of the agent's branches can be chosen.
8. **Given** the admin edits their own account, **When** they try to delete it, **Then**
   it is refused.

---

### User Story 4 - Settings are changed without technical help (Priority: P2)

The bank admin changes how the bank works (missed-call policy, numbering, priority rules,
opening hours, holidays, day close, retention) from forms that list every setting with
its label, description and allowed values. They can set a value for the whole bank, for
one branch, or for one service, see where the current value comes from, and put a value
back to what the level above says.

**Why this priority**: Banks differ in their rules; this story lets each bank run its own
way without a developer. Branding stories (5–8) build on the same forms.

**Independent Test**: Against the mock, change a setting at bank level, override it for
one branch, check the effective value shown for both branches, then reset the branch
override.

**Acceptance Scenarios**:

1. **Given** the settings page, **When** the admin opens a group (e.g. missed calls),
   **Then** every setting of that group is shown with its label, help text, current value
   and the level it comes from (default, bank, branch or service).
2. **Given** a branch override, **When** the admin chooses "use the bank's value",
   **Then** the override is removed and the bank's value is shown as effective.
3. **Given** an invalid combination (e.g. a time range whose end is before its start),
   **When** the admin saves, **Then** nothing is saved and each wrong field is pointed out.
4. **Given** a setting that only applies when another one has a given value, **When** that
   other value is different, **Then** the dependent setting is hidden.
5. **Given** a setting that is kept only for older devices (deprecated), **When** the
   admin browses settings, **Then** it is never shown.
6. **Given** a viewer or branch manager, **When** they open settings, **Then** they can
   read values but not change them.

---

### User Story 5 - The bank's look is set once, and every screen follows (Priority: P2)

When a new bank is installed, the vendor (superadmin) uploads the bank's
logo, a light version of it for dark screens, an optional background picture and the
bank's fonts (one for Latin text, one for Arabic). They enter the bank's name in three
languages and pick the colours of the bank's palette. A preview shows how the TV screen,
the kiosk and a printed ticket will look. The dashboard warns when text would be hard to
read on its background. All uploaded files are kept in a library that shows where each
file is used. The look is the vendor's: bank admins see the branding page and its previews
read-only and cannot replace the files the look uses (contract `editRole`, CR-6).

**Why this priority**: This is what makes one product serve many banks without code
changes (Constitution Principle VI). It is the most visible part of a new installation.

**Independent Test**: Against the mock, signed in as `super`, upload a logo and a font, set
the name and two colours, check the preview; signed in as `admin`, check the same page is
read-only, then connect the TV display app to the mock and check it
receives the new values within 2 seconds.

**Acceptance Scenarios**:

1. **Given** the branding page, **When** the admin uploads a logo file, **Then** it appears
   in the preview and in the library; a file of the wrong type (e.g. a font as a logo) is
   refused with an explanation.
2. **Given** the colour palette, **When** the admin changes the primary colour, **Then** the
   TV, kiosk and ticket previews update immediately, before saving.
3. **Given** a text colour on a background colour with too little contrast to be read
   comfortably, **When** the admin picks it, **Then** a warning names the two colours and
   the screens affected; the admin can still save.
4. **Given** the library, **When** the admin looks at a file, **Then** they see every place
   it is used (which setting at which level, which service icon).
5. **Given** a file still in use, **When** the admin tries to delete it, **Then** it is
   refused and the places using it are listed; once unused, it can be deleted.
6. **Given** saved branding, **When** a TV or kiosk is connected, **Then** it receives the
   change within 2 seconds, without a restart.
7. **Given** a branch with a different background picture or colours, **When** the admin
   sets them at branch level, **Then** only that branch's screens change.
8. **Given** a bank admin, **When** they open the branding page, **Then** they see the
   values and previews with no way to change them, and the library offers them only
   service icons and voice packs to upload or delete.

---

### User Story 6 - Every text customers see can be reworded (Priority: P2)

The bank wants its own wording: "Your turn" instead of "Now calling", its own welcome
message, a different label on the ticket. The admin sees every text that customers read
on the TV, the kiosk and the ticket, with the default wording in each language next to
the bank's own wording, and can change any language of any text, for the whole bank or
one branch.

**Why this priority**: Wording is the second thing every bank asks to change, after the
logo and colours.

**Independent Test**: Against the mock, change the French wording of one TV text at bank
level and its Arabic wording for one branch; check the effective texts of both branches
and the update received by a connected TV.

**Acceptance Scenarios**:

1. **Given** the texts page, **When** the admin opens it, **Then** each text shows where it
   appears (TV, kiosk, ticket), the default in each language, the current wording and the
   level it comes from.
2. **Given** a text with a limit of 32 characters, **When** the admin types more, **Then**
   the field shows the count and saving is refused for that field.
3. **Given** a text containing a placeholder such as {count}, **When** the admin removes or
   misspells it, **Then** saving is refused and the expected placeholders are shown.
4. **Given** an Arabic field, **When** the admin types in it, **Then** it is written and
   shown right to left.
5. **Given** a printed-ticket text, **When** the admin edits it, **Then** no Arabic field is
   offered.
6. **Given** a changed text, **When** the admin resets it, **Then** the wording of the level
   above (or the default) applies again.
7. **Given** many texts, **When** the admin searches or filters by screen, **Then** only
   matching texts are listed, and changed texts can be shown on their own.

---

### User Story 7 - The kiosk screens and the printed ticket match the bank (Priority: P2)

The admin chooses the kiosk layout (button grid, list, or large buttons for few
services), which languages the kiosk offers and in what order, the welcome message and
welcome screen, and the waiting information on service buttons. For the ticket, they
choose the paper width, the printed logo, which blocks are printed and in what order,
and what the QR code holds. A preview shows the kiosk screen and the ticket at its real
paper width.

**Why this priority**: Kiosk and ticket are what customers touch and take home; banks
expect their own layout and logo there.

**Independent Test**: Against the mock, switch the kiosk layout and ticket blocks and
check the previews and the effective settings a kiosk receives.

**Acceptance Scenarios**:

1. **Given** the kiosk page, **When** the admin picks "large buttons", **Then** the
   preview shows that layout with the bank's real services, icons and colours.
2. **Given** the kiosk languages, **When** the admin removes all but one, **Then** the
   preview shows no language choice.
3. **Given** the ticket page, **When** the admin reorders blocks or removes one, **Then** the
   ticket preview follows, drawn at the chosen paper width (58 or 80 mm).
4. **Given** the ticket preview, **When** it is shown, **Then** it never contains Arabic,
   whatever the kiosk languages are.
5. **Given** a QR content with an unknown variable, **When** the admin saves, **Then** it is
   refused and the allowed variables are listed.
6. **Given** a bank admin on the ticket page, **When** they look at the printed logo,
   **Then** it is shown read-only (only the vendor changes it); every other ticket field
   stays editable.

---

### User Story 8 - The TV screens and their advertising are managed remotely (Priority: P2)

The branch manager sees every TV of the branch with its name, location and whether it is
online now. They rename a TV, assign it a playlist, give it its own layout (e.g. calls
only on the first floor), and send it commands (identify, reload, restart, clear cache).
They upload advertising images and videos, and build playlists where each ad has a
weight (how often it plays) and an optional schedule (dates, weekdays, hours).

**Why this priority**: TVs and ads already work on the TV side; without this story they
can only be managed with technical tools.

**Independent Test**: With the TV display app (or the mock's display) connected, rename
it, switch its playlist and send "identify"; check the TV reacts and the online status
follows when it disconnects.

**Acceptance Scenarios**:

1. **Given** the displays page, **When** a TV goes offline, **Then** its status changes to
   offline within 30 seconds, with the time it was last seen.
2. **Given** an online TV, **When** the manager sends "identify", **Then** the TV shows its
   name and location; for an offline TV the command is not offered.
3. **Given** a new TV that connected for the first time, **When** the manager opens the
   displays page, **Then** it is listed as new so it can be named.
4. **Given** a playlist, **When** the manager adds an ad with weight 3 and a weekday-morning
   schedule, **Then** the playlist shows it, and TVs using the playlist receive it.
5. **Given** an image ad, **When** it is added to a playlist without a duration, **Then** it
   is refused with an explanation.
6. **Given** an ad used in a playlist, or a playlist assigned to a TV, **When** the manager
   deletes it, **Then** it is refused and the reason is shown.
7. **Given** a TV-specific layout, **When** the manager sets it, **Then** only that TV
   changes; the branch's other TVs keep the branch layout.

---

### User Story 9 - The bank's own voice announces the calls (Priority: P3)

The bank provides recordings of its announcer for Arabic, French and English. The admin
uploads one voice pack per language, sees at once if a recording is missing, and listens
to a sample announcement (e.g. "Ticket A 45, counter 3") before activating it.

**Why this priority**: Valuable for the bank's image, but the TV already ships with
default voices, so it can come after the visual branding.

**Independent Test**: Against the mock, upload a valid and an invalid French voice pack;
check the errors for the invalid one, the sample for the valid one, and that activating
it reaches a connected TV.

**Acceptance Scenarios**:

1. **Given** a voice pack missing some recordings, **When** the admin uploads it, **Then**
   it is refused and every missing recording is listed by name.
2. **Given** a French pack, **When** the admin tries to use it for Arabic, **Then** it is
   refused.
3. **Given** a valid pack, **When** the admin plays the sample, **Then** they hear the
   sample announcement built from that pack's recordings, in the browser.
4. **Given** an active custom pack, **When** the admin removes it, **Then** the voice
   shipped with the TV applies again.

---

### User Story 10 - Managers and the bank measure the service (Priority: P3)

Managers look at how their branches performed over a period: tickets issued, served,
missed and cancelled, average and longest wait, average service time. They see these
figures over time, compare branches, services, counters and hours of the day, and export
the tickets of the period to a spreadsheet. Figures per agent are visible to bank
admins only.

**Why this priority**: Important for management, but the system serves customers without
it.

**Independent Test**: Against the mock's generated history, choose a period and check
the key figures, a chart over time, one breakdown and the export file.

**Acceptance Scenarios**:

1. **Given** a period and a branch, **When** the manager opens statistics, **Then** they see
   the key figures for that period within 3 seconds.
2. **Given** no branch chosen, **When** a bank admin opens statistics, **Then** the figures
   cover all branches and can be broken down by branch.
3. **Given** a branch manager, **When** they look for per-agent figures, **Then** that
   breakdown is not offered, and exports have no agent column.
4. **Given** a period, **When** the user exports, **Then** they get a spreadsheet file
   (Excel by default, CSV on request) named after the period.
5. **Given** a period with no tickets, **When** statistics are shown, **Then** the page says
   there is no data instead of showing zeros as if they were real figures.

---

### User Story 11 - Every admin action can be traced (Priority: P3)

A bank admin or branch manager checks who changed what and when: settings, services,
users, displays, queue resets, branding, imports. Each entry shows the user, the time,
the action and what changed.

**Why this priority**: Required by the constitution and by banks, but read rarely.

**Independent Test**: Against the mock, change a setting and reset a queue, then find
both actions in the audit log with the right user and the before/after values.

**Acceptance Scenarios**:

1. **Given** the audit page, **When** it opens, **Then** the newest actions are first, and
   older ones load on demand.
2. **Given** filters for period, user and action, **When** the user applies them, **Then**
   only matching entries are shown.
3. **Given** an entry, **When** the user opens it, **Then** they see the values before and
   after the change side by side.
4. **Given** a branch manager, **When** they open the audit log, **Then** they see only
   entries of their branches.

---

### User Story 12 - A bank's configuration moves to another installation in one file (Priority: P3)

The vendor prepares a new bank's branding, texts, services and voice once, on a test
installation, and exports it as one file. On the bank's real server, still offline, they
import that file: the dashboard first lists every change the import would make, and
applies it only after confirmation. The same file can restore a bank's configuration
after a reinstall.

**Why this priority**: Saves hours per installation and avoids typing errors, but every
part of it can also be done by hand with stories 3–9.

**Independent Test**: Against the mock, export the configuration, reset the mock, import
the file with the preview, confirm, and compare the settings, texts, services and files
with the originals.

**Acceptance Scenarios**:

1. **Given** a configured bank, **When** the admin exports, **Then** they get one file named
   with the date.
2. **Given** a configuration file, **When** the admin imports it, **Then** they first see
   the list of changes grouped by kind (settings, texts, services, files) with what is
   added, changed, removed or already present, and nothing has changed yet.
3. **Given** the list of changes, **When** the admin confirms, **Then** the changes are
   applied and connected screens update within 2 seconds.
4. **Given** a file with problems (damaged, from an incompatible version, wrong values),
   **When** the admin imports it, **Then** nothing is applied and every problem is listed.
5. **Given** the same file imported twice, **When** the second preview is shown, **Then**
   it reports that nothing would change.
6. **Given** a file that changes the bank's look, **When** a bank admin imports it, **Then**
   it is refused, with a message that only the vendor can change the look, and nothing is
   applied; a superadmin can import it.

---

### Edge Cases

- Two admins edit the same setting at the same time: the last save wins; the other admin's
  form updates to the saved value when the change is announced, so they do not keep
  working on stale values.
- A user's role or branch access is changed while they are signed in: their next action is
  checked against the new rights; a forbidden action shows a clear message.
- A branch is removed from a manager's access while they view it: the dashboard moves them
  to another accessible branch, or to a "no branch" page.
- The server hosts a single branch: no branch selector is shown.
- Large uploads (ads up to 500 MB, branding files up to 20 MB): progress is shown, the
  upload can be cancelled, and a failed upload leaves nothing half-saved.
- The browser is offline or the server is restarting: forms keep what was typed, and saving
  says the server is unreachable instead of losing the input.
- A setting or text is changed by another admin while a form is open with unsaved edits:
  the user is told the value changed and chooses to keep their edit or take the new value.
- The server clock and the browser clock differ (no NTP): times shown come from the server.
- An Arabic service or branch name is shown inside a French or English page: it is still
  rendered right to left within its line.
- A kiosk language list without the ticket's languages: the ticket preview still uses
  French or English only.
- The interface is used on a small laptop screen (1280×720): every page is usable without
  horizontal scrolling.

## Requirements *(mandatory)*

### Functional Requirements

**Access and navigation**

- **FR-001**: The dashboard MUST require signing in with username and password, and MUST
  sign the user out on request.
- **FR-002**: The dashboard MUST show and allow only what the signed-in user's role permits,
  following the role table of the API contract (viewer, branch manager, bank admin,
  superadmin); agents MUST be refused and sent to the counter application.
- **FR-003**: The branch selector MUST list only the branches the user can access, and MUST
  be hidden when the server hosts one branch.
- **FR-004**: The interface MUST be available in French, English and Arabic, chosen by the
  user and remembered on that browser; Arabic MUST be laid out right to left. The default
  language MUST come from the bank's setting.
- **FR-005**: Every action that deletes, cancels or resets MUST ask for confirmation, naming
  what will be affected.
- **FR-006**: Every error returned by the server MUST be shown as a message in the user's
  language, based on the error's code, never as raw technical text.

**Live data**

- **FR-007**: Live pages (live view, displays) MUST take the server's full state when they
  open and follow the server's announcements afterwards, without polling and without page
  reloads.
- **FR-008**: When the live connection is lost, the dashboard MUST say so, keep the last
  known data visible, and reconnect by itself, starting again from the server's full state.
- **FR-009**: Times shown MUST come from the server's clock.

**Branch operations**

- **FR-010**: The live view MUST show per service the waiting count, estimated wait and last
  call; per counter its status, agent and current ticket; and today's tickets, searchable by
  number and filterable by service and status.
- **FR-011**: Branch managers and above MUST be able to cancel a waiting, called or missed
  ticket, and to reset one service's waiting queue in one branch.

**Bank setup**

- **FR-012**: Bank admins MUST be able to create and edit branches (code, names, time zone,
  active).
- **FR-013**: Bank admins MUST be able to create, edit, reorder, deactivate and delete
  services (code of 1–2 capital letters, names in three languages, colour, icon from the
  library, active); deleting a service with waiting tickets MUST be refused with an offer to
  deactivate it.
- **FR-014**: Bank admins MUST be able to manage priority categories (names, weight, active).
- **FR-015**: Bank admins MUST be able to manage the counters of a branch (number, name,
  services served, active); deleting an open counter MUST be refused.
- **FR-016**: Bank admins MUST be able to create, edit, deactivate and delete users (name,
  username, role, password, branches, counter); only a superadmin MAY grant the bank admin
  or superadmin roles; nobody MAY delete their own account.

**Settings**

- **FR-017**: The settings forms MUST be built from the server's list of setting
  definitions, so a setting added to the contract appears without changing the dashboard.
- **FR-018**: For each setting the dashboard MUST show the effective value, the level it
  comes from, and let allowed users set it or clear it at bank, branch or service level, as
  the definition allows.
- **FR-019**: Settings marked as deprecated MUST never be shown; settings whose condition is
  not met MUST be hidden.
- **FR-020**: Saving MUST be all-or-nothing per form, and every invalid field MUST be pointed
  out.

**Branding (Constitution Principle VI)**

- **FR-021**: Bank admins MUST be able to list and preview branding files and to upload
  and delete service icons and voice packs; only superadmins MAY upload or delete logos,
  light logo, ticket logo, background pictures and fonts. The library MUST show where each
  file is used, and deleting a used file MUST be refused with that list.
- **FR-022**: Superadmins MUST be able to set the bank's name (three languages), logos,
  background, fonts and every colour of the palette, at the levels the settings allow.
  Every setting whose definition has `editRole` above the user's role MUST be shown
  read-only (bank admins see the bank's look but cannot change it).
- **FR-023**: The dashboard MUST show previews of the TV screen, the kiosk screen and the
  printed ticket that follow unsaved changes, using the bank's real services, logos,
  colours, fonts and texts.
- **FR-024**: The dashboard MUST warn when a text colour and its background colour have a
  contrast below the WCAG AA level for normal text (4.5:1), naming the pair and the screens
  affected, without blocking the save.
- **FR-025**: Branding changes MUST reach connected screens through the server without any
  action on the screens.

**Customer texts**

- **FR-026**: The texts editor MUST list every customer-facing text of the server's text
  catalog, with where it appears, its default per language, its current wording and the
  level it comes from; it MUST support search, filter by screen, and "changed only".
- **FR-027**: Allowed users MUST be able to set or reset each language of a text at bank or
  branch level; the editor MUST enforce the length limit and the placeholders of each text
  as the user types, and MUST NOT offer Arabic for printed-ticket texts.
- **FR-028**: Arabic input fields MUST be right to left.

**Kiosk and ticket**

- **FR-029**: Bank admins MUST be able to set the kiosk layout, languages and order, default
  language, welcome message and screen, idle timeout and waiting information, with a kiosk
  preview.
- **FR-030**: Bank admins MUST be able to set the ticket's paper width, block order, QR
  content and header/footer texts (the printed logo is the superadmin's, FR-022), with a preview at the real paper width that
  never shows Arabic.

**Voice**

- **FR-031**: Bank admins MUST be able to upload a voice pack per language, see every
  validation problem listed, play a sample announcement built from the pack, and choose or
  remove the active pack per language.

**Displays and ads**

- **FR-032**: Branch managers and above MUST see their branches' TVs with live online status
  and last-seen time, and be able to rename them, set their location, assign a playlist, set
  per-TV layout overrides, remove them, and send commands to online TVs.
- **FR-033**: Branch managers and above MUST be able to upload image and video ads (with
  upload progress and cancel), delete unused ads, and create, edit and delete playlists with
  per-item duration, weight and schedule.

**Statistics, audit, profile**

- **FR-034**: Users MUST be able to see key figures, a chart of one figure over time, and
  breakdowns by branch, service, counter, agent or hour for a chosen period and branch (or
  all their branches); agent breakdowns and agent columns MUST be shown to bank admins and
  above only.
- **FR-035**: Users MUST be able to export the tickets of a period as Excel or CSV.
- **FR-036**: Branch managers and above MUST be able to browse the audit log, newest first,
  filtered by period, user and action, with before/after values for each entry.
- **FR-037**: Bank admins MUST be able to export the bank configuration as one file and
  import such a file, with a preview of all changes before applying and a full list of
  problems when it cannot be applied.

**Quality**

- **FR-038**: The dashboard MUST work with no internet access: every file it needs is served
  by the bank's server.
- **FR-039**: The dashboard MUST use only the operations and messages described in the API
  contract, and MUST be runnable and testable against the mock server on a developer
  machine.

### Key Entities

- **User session**: the signed-in user, role, accessible branches, selected branch,
  interface language.
- **Branch, service, priority category, counter, user**: the bank's structure, as defined
  in the API contract.
- **Setting definition / setting value**: what can be configured (from the server's list)
  and the values set at bank, branch or service level, with the effective value.
- **Branding file (asset)**: a logo, icon, background, font or voice pack, with its kind,
  language (voice only) and the places it is used.
- **Customer text**: a text from the catalog, its defaults, overrides per level and
  language, length limit and placeholders.
- **Display, ad, playlist**: TV screens, advertising files and their play rules.
- **Statistics period**: date range, branch scope and breakdown.
- **Audit entry**: who did what, when, before and after.
- **Client profile**: the exported bank configuration and the list of changes an import
  would make.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A change on the floor (ticket issued, called, cancelled) appears in the live
  view within 2 seconds, with no reload, over a full simulated day.
- **SC-002**: After a server restart, an open dashboard shows live data again within
  35 seconds without any user action.
- **SC-003**: A new bank's look (name, logo, light logo, fonts, palette) can be set by a bank
  admin in under 15 minutes, starting from the files, with no developer involved.
- **SC-004**: Importing a prepared configuration file brings a fresh installation to the same
  settings, texts, services and files as the source, verified by a field-by-field
  comparison, in under 5 minutes.
- **SC-005**: Every customer-facing text can be found and changed in under 1 minute using
  search.
- **SC-006**: A branding, text or display change reaches connected screens within 2 seconds
  of saving.
- **SC-007**: For each role, 100% of the actions the role table forbids are absent from the
  interface, and are refused by the server if attempted.
- **SC-008**: Every page is usable in French, English and Arabic with no untranslated text,
  and Arabic pages are fully right to left.
- **SC-009**: Every acceptance scenario above can be run on a developer machine against the
  mock server, without the real backend or hardware.

## Assumptions

- One installation serves one bank (Constitution, Product Constraints); the "bank" level of
  settings is that bank. The server may host one or many branches.
- The API contract on branch `rania018/client-config-contract` (assets, branding settings,
  text catalog, client profile) is the base; any gap found while building this dashboard is
  fixed in the contract first, not worked around.
- The counter (guichet) application is a separate feature built by a coworker; this feature
  shares only the sign-in with it. Agents do not use the dashboard.
- Staff use a recent desktop browser on the branch or head-office network; phones are out of
  scope. Screens are at least 1280×720.
- The previews in the branding, kiosk and ticket pages are faithful approximations drawn by
  the dashboard, not the real TV or kiosk applications; the real screens are checked on the
  devices.
- Sign-in sessions work as the API contract describes; there is no password reset by e-mail,
  since there is no internet: a bank admin resets passwords for their staff.
- The dashboard's own interface texts (menus, labels, messages for staff) are translated in
  the dashboard itself; they are not part of the customer text catalog and are not
  customisable per bank.
- Sample voice announcements are played in the browser from the uploaded pack's recordings
  in the same order the TV uses.
- Statistics, exports and the audit log rely on the server's calculations; the dashboard
  only presents them.
