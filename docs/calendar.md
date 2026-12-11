# Calendar

Class times, deadlines, lecture recordings, your own notes, dated tasks and
events from your other calendars on one grid. Canvas rows are fetched during
a sync; the page only reads the database, so it works offline.

## Where

| Piece | Location |
| --- | --- |
| Canvas calendar fetch + Tauri command | `app/src-tauri/src/sources/calendar/` |
| Calendar link (`.ics`) fetch, parse, recurrence expansion + Tauri commands | `app/src-tauri/src/sources/ics/`, `app/keyd/core/src/link.rs`, `app/src/lib/planning/calendar/links.ts` |
| `calendar_events` (migration 19), `local_events` (22), `projects.event_id` (33), `external_calendars`, `external_events`, `calendar_exports` and `local_events.updated_at` (78), `external_calendars.export_slot` (79) | `app/src-tauri/src/db/migrations.rs` |
| Headless writes (CLI) | `app/src-tauri/src/db/store/calendar.rs`, `app/src-tauri/src/db/store/external_calendars.rs` |
| Frontend reads + writes | `app/src/lib/db/calendar.ts` (reads only), `app/src/lib/db/localEvents.ts`, `app/src/lib/db/externalCalendars.ts` |
| The app's transactional writers: a subject's Canvas rows (`calendar_sync_events`), imported events (`external_events_replace`) and export mappings (`calendar_exports_write`) | `app/src-tauri/src/sources/calendar/command.rs` |
| macOS Calendar bridge over EventKit (`mac_calendar_*`, macOS only) and its change notice (`notice.rs`) | `app/src-tauri/src/sources/mac_calendar/` |
| When calendars sync: `syncCalendars`, its queue, state and automatic triggers | `app/src/lib/planning/calendar/sync/`, `app/src/stores/planning/calendarSyncStore.ts`, `app/src/hooks/backend/useCalendarAutoSync.ts` |
| Mac Calendar sync planner, EventKit colour mapping and Settings UI | `app/src/lib/planning/calendar/macCalendar.ts`, `macColor.ts`, `app/src/components/settings/calendars/` (`MacCalendarDenied.tsx`, `CalendarGroupMenu.tsx`) |
| Export into Oculus's three calendars: EventKit writes (`mac_calendar_*_export`, `mac_calendar_export_*`), the slots (`slots.ts`), the split (`split.ts`), the merge, the run and its triggers, the Settings rows | `app/src-tauri/src/sources/mac_calendar/export/`, `app/src/lib/planning/calendar/export/`, `app/src/lib/db/calendarExports.ts`, `app/src/components/settings/calendars/` (`OculusCalendars.tsx`, `ExportRowMenu.tsx`) |
| Settings → Calendars: the sync row, the two lists and their shared columns, the rows' menus, the link dialogs and the slots its sources fill | `app/src/pages/settings/integrations/CalendarsPage.tsx`, `app/src/components/settings/calendars/` (`CalendarsSection.tsx`, `SyncRow.tsx`, `OculusCalendars.tsx`, `ImportedCalendars.tsx`, `CalendarGroup.tsx`, `CalendarRow.tsx`, `RowLabel.tsx`, `columns.ts`, `CalendarRowMenu.tsx`, `sources.tsx`, `AddLinkDialog.tsx`, `ChangeLinkDialog.tsx`) |
| The subject, Personal or calendar mark before an event's subject line | `app/src/components/calendar/EventSubjectIcon.tsx` |
| Accepted chat proposals and reversible local-event writes | `app/src-tauri/src/db/proposals/` |
| Event model, `loadCalendar`, colours (`useCalendarColors`, `calTone`, `instantFill`), date maths, day layout | `app/src/lib/planning/calendar/` |
| Theme-aware calendar tints (`cal-tone`) | `app/src/styles/calendar.css` |
| The task layer's read | `getAllOpenTasks` in `app/src/lib/planning/projects/reads.ts` |
| New/edit event dialog | `app/src/components/calendar/EventDialog.tsx`, `app/src/stores/planning/eventEditorStore.ts` |
| Pinning a project to an event | `app/src/components/projects/page/EventLink.tsx` |
| Page + views (week, day, month, agenda, card, folded list, mark, row) | `app/src/pages/tools/CalendarPage.tsx`, `app/src/components/calendar/` |
| The hour grid Week and Day share, and its parts | `app/src/components/calendar/week/` (`TimeGrid.tsx`) |
| Day's side column and its lists | `app/src/components/calendar/day/`, `app/src/lib/planning/calendar/day.ts` |
| Toolbar: period, Filter, Display | `app/src/components/calendar/toolbar/` |
| Views and their navigation, the stored Display object, the subject filter rule | `app/src/lib/planning/calendar/views.ts`, `display.ts`, `subjectFilter.ts` |
| Minute clock for "now" | `app/src/hooks/ui/useNow.ts` |
| Pure term teaching weeks, date assignment and recording status | `app/src/lib/weeks/` |
| Subject week loader and refresh | `app/src/hooks/data/useSubjectWeeks.ts` |
| Lectures tab's week groups and rows | `app/src/lib/lectures/weeks.ts`, `app/src/pages/subject/content/LecturesPage.tsx` |
| Canvas rows beside a sync, the other calendars after it (`CALENDAR_UPDATED_EVENT`) | `app/src/lib/pipeline/alongside.ts`, called from `app/src/lib/pipeline/syncRunner.ts` and `app/src/hooks/backend/useScrapeEvents.ts` |

## Six layers, four owners

| Layer | Source | Why it exists |
| --- | --- | --- |
| `class` | Canvas `calendar_events?type=event` | The published timetable, when staff publish one |
| `due` | Canvas `calendar_events?type=assignment` | Deadlines, including quizzes (a quiz has an assignment shell) |
| `lecture` | The `lectures` table synced from Echo360 | The fallback timetable for a subject Canvas is silent about |
| `note` | `local_events` | Rows the user writes in Oculus |
| `task` | `project_tasks`, read live | A dated, unfinished task, on a board or unfiled ([projects.md](./projects.md)) |
| `external` | `external_events` of calendars shown (`role = 'import'`) | The student's other calendars (shifts, a timetable link), so work is planned around them ([below](#imported-calendars-are-read-only-and-replaced-per-calendar)) |

- **Canvas rows are neither editable nor deletable** — a sync writes them
  straight back. **Notes are both**, because nothing else will clean them up.
  **Tasks are neither** here: the calendar only reads `project_tasks`, so the
  card links to the task's project, and an unfiled task links nowhere.
  **Imported events are neither**: the card names their calendar and says
  to change them there.
- `EventDialog` writes notes with `source = 'manual'`; accepted chat cards
  write `source = 'agent'`; a note added in the Oculus calendar comes back
  with `source = 'calendar'` ([export](#oculus-in-the-macs-calendar)). An
  edit leaves `source` alone.
- The dialog is mounted once in `app/src/layouts/AppLayout.tsx` and raised
  through `eventEditorStore`, because its two openers — the page's toolbar and
  `EventPopover`, which Home's Today panel also renders — share no subtree.
  Its date picker loads the first time a `DateTimeField` popover opens. Each
  opening has its own session, so a pending save refreshes calendars when it
  finishes but only closes its own form.

## Canvas rows are replaced per subject during a sync

- The app fetches through `runtime::blocking::run`, keeping synchronous Canvas HTTP
  off the async runtime.
- Not a scrape phase: nothing is written under `courses/`, and nothing the
  scrape writes is read. As a run starts, the frontend calls
  `calendar_sync_events` per subject (`syncCalendar`), two subjects at a time
  beside the scrape (`app/src/lib/pipeline/alongside.ts`), gated by the
  `calendar` sync option, and raises `CALENDAR_UPDATED_EVENT` as each
  subject lands ([sync.md](./sync.md#modules-drive-the-scrape-and-every-body-feeds-one-link-crawl)).
  The command fetches the course and stores it through
  `db::store::replace_calendar_events`; the CLI calls
  `sources::calendar::fetch` then the same function after its scrape, and
  always runs.
- `replace_calendar_events` deletes the subject's rows and re-inserts them in
  one transaction, so a moved or cancelled class disappears and a reader never
  sees the subject half written. That is safe only because the fetch is always a
  whole course's calendar (`all_events=true`) — never add a date window.
- Canvas materialises repeating classes server-side; no recurrence rule is
  stored or interpreted.
- A sectioned class comes back as a parent with `child_events`. Children
  replace the parent, filtered to the user's own sections
  (`include[]=sections` returns the caller's); when none match, every child is
  kept. The query asks for the course and its sections, then dedupes by id,
  because Canvas nests section occurrences inconsistently.
- A subject with any `class` rows suppresses its `lecture` layer, or a class
  and its recording draw twice. Many subjects (most at UniMelb) publish
  nothing, so the recordings are the timetable.

## Imported calendars are read-only and replaced per calendar

`external_calendars` holds each connected calendar: its `source` (`link` for
a pasted `.ics` address, `mac` for one of the Mac's calendars, keyed by
`external_id`), name, account, colour (a tag palette key), `role` and
whether the agent sees it (`agent_visible`, off by default).
`role = 'import'` draws its events, `off` lists it in Settings and nothing
more, and `export` is a calendar Oculus writes into (`export_slot`,
`export_layers`, `calendar_exports`; [below](#oculus-in-the-macs-calendar)). Every note writer sets `local_events.updated_at` on
insert, on each edit and when Undo puts a note back; NULL is an older row
never edited.

- **Two writers, one transaction.** `store::replace_external_events` deletes
  a calendar's events and inserts the new ones in one transaction, then
  stamps `synced_at` and clears `last_error`. The CLI calls it directly; the
  frontend's `replaceExternalEvents` reaches it through the
  `external_events_replace` command, because the SQL plugin pools its
  connections and cannot hold a transaction. Ids must carry the calendar's
  `ext_<id>_` prefix; a repeated id keeps its first row. Events equal to the
  stored ones on a row with no error write nothing, not even `synced_at`, and
  the call says so (`false`); a link or Mac refresh raises
  `CALENDAR_UPDATED_EVENT` only when a row changed, and writes an error only
  when the row doesn't already show it. `setExternalCalendarError` records a
  failed refresh and keeps the old events.
- **Times follow `calendar_events`**: UTC `Z` instants; an all-day event
  starts at the instant its local day begins, as Canvas sends one, with an
  exclusive end or none.
- **The cascades need `foreign_keys`**, which a connection may lack, so
  `deleteExternalCalendar` removes the calendar's events and export rows
  before the calendar.
- **`loadCalendar` reads them last** (`getImportedEvents`, calendars with
  `role = 'import'`) as `kind: "external"`, `subjectId = EXTERNAL_SUBJECT`,
  with `calendarId`, `calendarName` and `calendarColor`. They are never
  part of `timetabled`, so they suppress no recordings; a timetable link that
  repeats Canvas is hidden with its own Display chip. `subjectCode` carries
  the calendar's name, which their subject line shows after a dot in the
  calendar's colour (`EventSubjectIcon`), never under Personal.
- **Drawn quieter than classes.** A timed one is a block packed with classes
  by `layoutDay`: a dashed outline in its calendar's colour over
  `--tone-fill-ext`, a regular-weight muted title, and its calendar's name
  after the time. An all-day one is a dashed chip in the strip. Its
  `EventMark` is Phosphor's `CalendarBlank`. Month, Upcoming, Home's
  Today panel and Day's side column list them too.
- **The agent's read.** `oculus calendar` with no subject and no `--due`
  adds the events of calendars with `role = 'import' AND agent_visible = 1`,
  kind `external`, naming the calendar where the subject goes (`calendar`
  in `--json`). A calendar the student keeps from the agent never appears.
- **Settings → Calendars** (`CalendarsSection`) is one column with no
  scroller of its own: the title and Add calendar (once
  `ADD_CALENDAR_ITEMS` offers an item), the "Sync automatically" row
  ([When calendars sync](#when-calendars-sync)), "Oculus in your calendar"
  on macOS ([below](#oculus-in-the-macs-calendar)), then "Your calendars in
  Oculus" once a calendar is connected: a title line carrying the **Show**
  and **Agent sees it** column labels, then a group per source with a
  calendar (Mac Calendar, then Calendar link), each under its mark and
  name. A row is its colour dot, its name over its account (or its event
  count, "28 events"), a Show switch (`role` `import` or `off`), an Agent
  sees it switch (`agent_visible`; drawn off and disabled while Show is
  off, keeping its stored value for when Show is back) and a ⋯ popover to
  rename, recolour, Refresh now (while shown), replace a link's address
  ("Change address…") or remove it (links only; Mac Calendar disconnects as
  a group from the group's ⋯). A row that is off has its name muted, and an
  error takes the account line's place. Both lists share one grid
  (`SWITCH_COLUMNS` in `columns.ts`): the name column truncates and the
  switch columns keep their width, so the switches line up down the page
  (an Oculus calendar's switch sits under Show). In a section under 26rem
  (a split pane, page zoom; `@container` on the section) the switch columns
  close in to the switch's width, the rows' indent shrinks, the column label
  reads "Agent", and Sync now and Add calendar keep only their icons (their
  names stay for assistive tech), so nothing wraps or overflows down to the
  narrowest pane. The page says nothing else: no subtitle, group descriptions,
  direction, synced time or footer. Remove deletes the row, its events and
  a link's stored address without asking, since the source still has them.
  Every write raises `CALENDAR_UPDATED_EVENT`, which the page reloads on
  too; a failed write is said in a line under the lists. Sources plug in
  through `sources.tsx`: a row's Refresh now appears once its source has a
  `refresh`, `onRemove` runs before a row goes, and `onDisconnect` adds the
  group's ⋯.

## Calendar links (`.ics`)

A pasted calendar address (Google's secret iCal address, Outlook's published
`.ics`, a university timetable feed) is treated as a credential
([auth.md](./auth.md#calendar-links-live-in-keyd-under-calendarlinkid)): it is
stored in keyd under `calendar.link.<id>` (or the keychain fallback
`com.tchan.oculus.calendar` when keyd is absent), never in SQLite, logs or
errors.

- **Parse and expand** (`app/src-tauri/src/sources/ics/`): pure Rust using
  `icalendar::parser` for RFC 5545 parsing and `rrule` with `chrono-tz` for
  recurrence expansion. Only `VEVENT`s are read (`STATUS:CANCELLED` skipped).
  `DTSTART` pairs with `DTEND` or `DURATION`; `VALUE=DATE` rows store local
  midnight UTC with an exclusive end; `TZID` resolves through IANA names,
  embedded `VTIMEZONE` rules, or common Windows names, and floating times are
  local. An `UNTIL` is read in the frame its rule expands in
  (`normalize_rrule_until`): a `Z` one is a real instant even when the rule
  expands in wall-clock time (an embedded `VTIMEZONE` or floating start), and
  a floating or date one is wall clock in the start's zone. `RRULE`, `RDATE`, `EXDATE` and `RECURRENCE-ID` overrides (moved or
  cancelled) are applied over a window of **180 days back to 400 days ahead**,
  capped at **5,000 occurrences** per calendar (hitting the cap keeps those
  5,000 rows and sets a notice on the calendar row). Each occurrence id is
  `ext_<calendar_id>_<16-char sha256 hex of UID + start_at>`, stable across
  refreshes; an event with no `UID` stands in its title and `DTSTART`, so
  reordering the feed keeps its ids. RFC 5545 text escapes (`\,`, `\;`, `\n`, `\\`) are unescaped, an
  empty `SUMMARY` becomes `"(No title)"`, and `LOCATION`, `DESCRIPTION` and
  `URL` are kept.
- **Add and change address**: **Add calendar → Calendar link…**
  (`AddLinkDialog`) fetches and parses the pasted address once
  (`calendar_link_probe`) before creating a row or saving the secret, filling
  an empty Name from `X-WR-CALNAME` (or `"Calendar link"`). An unreadable
  address shows inline (`Oculus couldn't read that calendar: …`) without
  creating a row. After saving, the address is never shown again; **Change
  address…** (`ChangeLinkDialog`) validates a new address before replacing the
  stored secret and events.
- **Refresh**: link calendars refresh on adding, on changing address, from a
  row's Refresh now in Settings, with every calendar sync that covers links
  ([When calendars sync](#when-calendars-sync)), and during the CLI's
  `oculus run` calendar step (`bin/oculus/commands/run/scrape.rs`). A failed
  refresh records `last_error` and keeps the previous events.
- **Off.** A link's Show switch in Settings sets `role = 'off'`: its events
  are kept but drawn nowhere (`getImportedEvents`), not listed in Display,
  never given to the agent, and every refresh skips it
  (`refreshLinkCalendars`, and `store::link_calendars` for `oculus run`,
  both read `role = 'import'` only). Its stored address stays, so Change
  address… and Remove work as on a shown link, and switching it back on
  refreshes it at once.

## The Mac's Calendar

On macOS, `app/src-tauri/src/sources/mac_calendar/` reads every account added in
System Settings → Internet Accounts (iCloud, Google, Exchange, On My Mac)
through `objc2-event-kit`. The module compiles out on other platforms, and
neither the Mac Calendar group, "Oculus in your calendar" nor the Mac
Calendar Add calendar item renders on Windows.

- **Permission and entitlements.** `app/src-tauri/Info.plist` supplies
  `NSCalendarsFullAccessUsageDescription` and `NSCalendarsUsageDescription`;
  `app/src-tauri/Entitlements.plist` grants
  `com.apple.security.personal-information.calendars` to the hardened release
  bundle. `mac_calendar_status` reads `authorizationStatusForEntityType` without
  prompting or creating a store; `mac_calendar_connect` requests full access
  through `requestFullAccessToEventsWithCompletion:` (macOS 14+) with a
  `requestAccessToEntityType:completion:` fallback before 14
  (`requestMacCalendarAccess`; `connectMacCalendar` asks through it, then
  lists the calendars). Denied, restricted or write-only access renders
  "Oculus in your calendar" as "Oculus can't read your calendars" and an
  "Open Privacy settings" button (`MacCalendarDenied`) opening
  `x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars`
  through the opener (allowed in `app/src-tauri/capabilities/default.json`).
  Returning to the window re-checks the status without prompting.
- **One lazy store, off the main thread.** `store::with_store` keeps one
  process-wide `EKEventStore` behind a mutex, created lazily on first use,
  accessed through `runtime::blocking::run` inside an autorelease pool.
- **The change notice.** The first time the store is used with full access,
  `with_store` adds an observer on `EKEventStoreChangedNotification`
  (`notice.rs`), kept for the store's life, so it never makes a store or asks
  for access, and connecting gets one on the reset after access is granted.
  The observer listens to any object (nil), so `reset()` after a failed
  batch, which keeps the same store, changes nothing. It runs on whichever
  thread posts the notice and only emits `mac-calendar-changed` to the
  window (bound in `setup`; the CLI never binds, so it goes nowhere there).
- **Listing and colour mapping.** `mac_calendar_list` returns each calendar's
  identifier, title, source title and type, formatted account label, `CGColor`
  converted to sRGB `#rrggbb`, and `allowsContentModifications`. Connecting
  inserts every visible calendar as `role = 'off'` with its colour mapped to the
  nearest `TAG_COLORS` entry in OKLab (`nearestTagColor`); switching a row's
  Show on fetches its events immediately. Any calendar owned by a `role = 'export'`
  row is skipped, so none of Oculus's own three calendars is ever imported back
  or removed by a refresh.
- **Window, spans and stable ids.** `mac_calendar_events` reads 180 days back
  and 400 days ahead in 180-day EventKit predicates, lets EventKit expand
  repeats, converts EventKit's inclusive all-day ends (`23:59:59` local) to
  exclusive next local midnight UTC, deduplicates occurrences crossing span
  boundaries, and hashes `calendarItemExternalIdentifier` + occurrence start
  into `ext_<calendar_id>_<24-hex>`. An identifier EventKit can't resolve
  comes back in `missing` (`MacCalendarEvents`), and `planMacImport` gives
  that row `Calendar can't find "<name>"` and keeps its events.
- **Refresh and disconnect.** Every calendar sync that covers the Mac
  ([When calendars sync](#when-calendars-sync)) calls `refreshMacCalendars`, which re-lists
  calendars (new ones arrive as Off, vanished ones are removed with their
  events, unless the list comes back empty) and re-imports every `import` row through `replaceExternalEvents`.
  It lists only while Mac Calendar is connected for import, meaning an Import or
  Off row exists (`isMacImportConnected`); export rows alone are not a
  connection, and the Add calendar menu offers Mac Calendar until there is one.
  Disconnect in the group's ⋯ removes all Mac rows but the export rows, and their cached events; macOS
  access stays granted until revoked in System Settings → Privacy & Security →
  Calendars. The unbundled `oculus` CLI never touches EventKit and reads the
  last import from SQLite.

## Oculus in the Mac's Calendar

Export writes Oculus's own events into three calendars that Oculus makes, so
they reach the student's phone, each with its own colour, show/hide tick and
alerts in Calendar:

| Slot (`export_slot`) | Calendar | Colour | Layers it may carry | Direction |
| --- | --- | --- | --- | --- |
| `own` | Oculus | indigo | `note`, `task` | Notes both ways, tasks one way |
| `classes` | Oculus Classes | teal | `class`, `lecture` (recordings off at first) | One way |
| `deadlines` | Oculus Deadlines | rose | `due` | One way |

A layer belongs to exactly one calendar (`SLOT_LAYERS` in `slots.ts`), so a
note never has two two-way copies: `parseExportLayers(raw, slot)` drops any
layer outside the row's slot, and `setMacExportLayers` stores only the
slot's layers the student chose plus, on Oculus, any layer from before the
split that hasn't moved yet (it reads and writes under `exclusiveMacRows`,
so it never writes back a layer the split or a turn-off cut meanwhile). An edit made to a one-way event in Calendar is overwritten. Each
calendar is an `external_calendars` row with `role = 'export'`, its slot
(unique: one row per slot), its identifier as `external_id`, its tag colour
and its `export_layers`; the slot's title and colour come from Rust's
`ExportSlot`, which also paints the `EKCalendar`. Nothing here asks for
Calendar access: every `mac_calendar_*export*` command needs full access
already and fails without it.

- **Turning them on.** Settings → Calendars lists all three under "Oculus
  in your calendar" (`OculusCalendars`), whatever is on: a colour dot, the
  name, a switch and a ⋯. One that is off keeps its row, its name muted,
  its switch off and its ⋯ disabled. Its switch calls
  `enableMacExport(slot)`, which makes that calendar (with no slot and no
  Oculus calendar yet, it makes all three). While macOS has not yet asked for
  Calendar access the switch asks first (`requestMacCalendarAccess`, the
  request Add calendar → Mac Calendar makes) and goes on only once it is
  granted; with access denied, restricted or write-only the section shows
  `MacCalendarDenied` in place of the three rows. A switch is disabled while
  its action runs and then shows what is true; a failure shows in the
  page's error line. Each `EKCalendar` goes in the iCloud account when there is one,
  else On My Mac, else the default or any writable account
  (`pick_export_source`), and is made with its row under `exclusiveMacRows`
  (`makeSlotCalendar`). One that can't be made leaves the others made, and
  its error is raised after they run. A row starts with its slot's default
  layers (Oculus: Notes and Tasks; Oculus Classes: Classes; Oculus
  Deadlines: Deadlines), unless the Oculus row still holds that slot's
  layers from before the split: then it starts with those, and they leave
  the Oculus row in the same step.
- **Turning one off.** `disableMacExport(calendar)` (`turnOffRow`) never
  deletes an event Oculus did not write, and changes nothing else in Oculus
  or in the other two. It waits out a run in flight and starts none until it
  is done (`runQueue`'s `whilePaused`); a run asked for meanwhile, or still
  owed when it began (a note's 2 s debounce keeps going), starts right
  after, so the other two end as a run leaves them. Under `exclusiveMacRows` it
  re-reads the row by id (the list's identifier can be stale; a row already
  gone is left alone). With full access, Oculus first syncs one last time
  (`finalSync`): it adopts lost copies and pulls, so an event the student
  added in Calendar becomes a note with a mapping, but makes or adopts no
  calendar and pushes nothing; a pull that fails or pauses only means more
  stays in Calendar. Then the row and its `calendar_exports` rows go, so no
  run can make the calendar again, and `mac_calendar_delete_export` gets the
  row's mapped identifiers. It reads every event in the calendar 50 years
  either side of now (EventKit caps a predicate at four years, so it asks in
  1,400-day spans) plus each mapped event by id, and removes the calendar
  only if every one is mapped, matched inside that calendar by item
  identifier then UID (`plan_turn_off`). Otherwise it removes only Oculus's
  events, in one commit, and the calendar stays with what the student added
  (a student can add events to any of the three on their phone). It resolves
  with `ExportTurnOff`: `removed` (the calendar left Calendar), `kept`
  (Oculus's events left, the calendar stays with the student's) or
  `unreachable` (no full access, or Calendar refused, so it is all still
  there). Turning off Oculus Classes or Oculus Deadlines also cuts that
  slot's layers from an Oculus row that still holds them from before the
  split, or the next split would make it again. The row's switch
  turns it off, and a toast says which of the three happened. Each row's ⋯
  (`ExportRowMenu`) holds a checkbox per layer its slot carries (Oculus:
  Notes, Tasks; Oculus Classes: Classes, Recordings; none for Oculus
  Deadlines) and Refresh now. A row has no second line but its `last_error`:
  the paused notes (`NOTES_PAUSED_MESSAGE`) as an amber warning, anything
  else as an error.
- **An install from before the three calendars** has one Oculus row whose
  layers may include classes, recordings and deadlines; one that stored none
  (or unreadable ones) meant the four defaults, which migration 79 writes
  out (`["class","due","note","task"]`) before it sets the slot. The next run splits
  it first (`splitLegacyLayers`, under `exclusiveMacRows`): for each slot
  whose layers the Oculus row holds, it makes that calendar with exactly
  those layers if no row holds the slot, then cuts them from the Oculus row.
  A layer the student had unticked makes no calendar. A calendar that can't
  be made leaves its layers on the Oculus row, which keeps sending them and
  says why, and the next run tries again; a run sends a layer from Oculus
  only while its slot has no row (`effectiveLayers`), so a quit between
  making a row and cutting Oculus's layers never sends it twice. The split
  touches no note and no mapping: the old copies leave Oculus's set, so its
  push deletes them, and the new calendar's push creates them.
- **What goes out** (`desiredEvents`): `loadCalendar`'s events in a row's
  layers from 30 days back to 400 ahead, never an `external` one. The title
  leads with the subject's `displayCode` ("MULT20015 · Tutorial") unless it
  already does; personal events keep their own. Start, end, all-day,
  location, notes as the description and the Canvas URL go with it. A timed
  instant (a deadline, note or task) lasts 15 minutes, cut at 23:59:59,
  because Calendar draws a zero-length event as a sliver that can't be read
  or dragged. An all-day end is exclusive here and inclusive (23:59:59) in
  EventKit; `export_write_bounds` and `normalize_event_times` convert.
- **One run syncs every export row** (`runExport`): Oculus Classes and
  Oculus Deadlines first, Oculus last. Each row syncs on its own, with its
  mappings, its identifier and its own EventKit commit; a row that fails
  records its error on that row, the others still run, and the first error
  is raised at the end. Oculus's sync is pull, then push; the others only
  push, and an event the student adds to them is left alone. A sync reads
  the calendar's window plus every mapped event by id, so a note moved past
  the window is still found. Each `calendar_exports` row maps an Oculus id
  (`local_<n>`, a Canvas id, `lecture_<id>`, `task_<id>`) to the event's
  `calendarItemIdentifier` and `calendarItemExternalIdentifier`
  (tab-separated in `external_id`), the fingerprint of what was last written
  and the event's `lastModifiedDate`.
  - Events are matched by `calendarItemIdentifier`, which a CalDAV sync can
    change, then by `calendarItemExternalIdentifier`, the server's UID, then
    by fingerprint (`adoptByFingerprint`: an event saved before its mapping
    was written, or one whose identifiers both changed). Only then is one
    gone. The UID fallback is confined to the row's own calendar, since
    copies of an event in other calendars, Oculus's other two included, can
    share it.
  - **Pull (Oculus only, notes only, and only when the Notes layer goes
    out).** Changed in Calendar and not in Oculus → the note takes the
    change (the code prefix stripped). Changed on both sides → the later of
    `lastModifiedDate` and `local_events.updated_at` wins; a tie, or no
    Calendar time, keeps Oculus's. "Changed" means the fingerprint moved
    from the stored one, not a timestamp, so a CalDAV sync that only touches
    `lastModifiedDate` changes nothing. Gone from Calendar → the note is
    deleted. An unmatched event in the Oculus calendar becomes a note with
    `source = 'calendar'` ("Added in Calendar" on its card). Pulled notes are
    written through `localEvents.ts`, so `updated_at` is set and the
    calendar reloads, without scheduling another run. A pulled update or
    delete is a compare-and-set against the note as the run read it
    (`updateLocalEventIfUnchanged`, `deleteLocalEventIfUnchanged`): a note
    edited in Oculus during the run keeps that edit, and the push sends it.
  - **Push.** Desired events are diffed against the row's `calendar_exports`
    by fingerprint: new ones are created, one whose fingerprint moved or
    whose event no longer matches it (an edit made in Calendar) is written
    again, one whose event is gone is created again, and one that left the
    set is deleted. A note's fingerprint leaves out location and URL, and a
    note's update keeps whatever the student put there.
- **Guards.**
  - Without full access a run reads and writes nothing; every export row
    says "Oculus can't write to your calendars".
  - If a row's identifier finds no calendar, the run first looks for its
    calendar under a new identifier (a full CalDAV resync, or an account
    switched off and on, changes it): `mac_calendar_find_export` picks a
    writable calendar titled exactly as the slot's, the one holding most
    mapped events first (`pick_adoptable`, so Oculus never adopts Oculus
    Classes), never one another export row holds. A row with mapped events
    adopts only a calendar holding at least one of them, so an old copy left
    in Calendar by a turn-off without access is never taken for the current
    one; a row with none adopts by title alone. The run adopts it with
    its mappings, removing an Off row the import listed for it. Only when
    there is none (the student deleted it) does it make the calendar again,
    drop that row's mappings and push everything; no note is deleted, and
    the row says "Oculus made its calendar again: it was gone from Calendar"
    until the next run. It first re-reads its own row by id and makes
    nothing if that calendar was turned off meanwhile. Finding or making the
    calendar and saving its identifier on the row run under
    `exclusiveMacRows`, as do the import's listing steps, so a refresh never
    adds the new calendar as an Off row with the export row's identifier.
  - If more than half of Oculus's mapped notes, and at least two, are
    missing at once, nothing is deleted and no event becomes a note; edits
    still come back, missing notes are not pushed again, and the Oculus row
    says "Oculus paused syncing notes: many disappeared from Calendar"
    (`last_error`) until a run finds them or it is turned off and on. One
    note deleted on its own is deleted.
  - A pull deletes only mapped notes, never one created before export or
    whose push failed, and only one still going out (in the window, with
    the Notes layer on) whose event was saved: a mapping left behind for a
    note whose event the push removed never deletes the note.
  - Calendar commits before Oculus saves the mappings, so a push first
    writes each create as a planned mapping (no identifiers, the fingerprint
    it is written with) and takes the plans back if the batch fails. After a
    quit between the commit and the mappings, the next run adopts the event
    by that fingerprint even if the item changed since. An unmatched event
    in Oculus that reads exactly as any one-way event in the window, in any
    layer and whichever calendars are on (`oneWayFingerprints`: a class or
    deadline copy left behind by the split, or a recording's with Recordings
    off), is never made a note and never deleted. Each step's mapping writes
    (adoptions, the pull's, the push's upserts and drops) land in one
    transaction (`calendar_exports_write`).
  - Every read, lookup and write is confined to the row's own calendar
    identifier, in TypeScript (`ownEvents`) and in Rust (`pick_owned_item`).
  - A failed batch resets the `EKEventStore`, so nothing staged is committed
    later, and records the error on its row.
  - A row's sync that finds nothing to change makes no EventKit commit (a
    batch is applied only when it holds a write) and, unless its row's
    message changes, raises no `CALENDAR_UPDATED_EVENT` (`trackWrites`).
- **When.** With every calendar sync that covers the Mac
  ([When calendars sync](#when-calendars-sync)), from a row's Refresh now,
  on turning a calendar on, on changing its layers, and 2 s after the last write
  to `local_events` in the app (`LOCAL_EVENT_WRITTEN_EVENT`, raised by
  `localEvents.ts` and by an accepted or undone chat proposal, debounced in
  `AppLayout`; it is the app's own edit, so it runs whatever "Sync
  automatically" says). Export runs never overlap (`runQueue`): a call during one
  queues one more after it, which runs even if that one fails.

## When calendars sync

`syncCalendars(scope)` (`app/src/lib/planning/calendar/sync/`) syncs every
calendar that isn't Canvas's: `links` refreshes calendar links
(`refreshLinkCalendars`), `mac` the Mac's imported calendars
(`refreshMacCalendars`) and then the export (`syncMacExport`), `all` both.
Canvas's own rows are fetched per subject before it, by the course sync and
by the calendar page's Refresh, whose icon spins while it fetches or while
any calendar sync runs (`useCalendarSyncStore`'s `syncing`); a press then
starts nothing.

- **Callers.** After each course sync, once every subject's Canvas rows
  have landed (`afterScrape`, under the `calendar` sync option: `all`), the calendar page's Refresh (`all`), the
  Sync now in Settings → Calendars (`all`), and Settings finding Calendar
  access turned on when the window comes back (`mac`). These run whatever the switch says.
- **On their own** while Oculus is open and "Sync automatically" is on
  (`startAutoSync`, mounted once by `useCalendarAutoSync` in `AppLayout`
  after the store has read `settings`):
  - everything (`all`) once at launch, after the first page has painted;
  - the Mac's calendars (`mac`) 3 s after Calendar's last change notice
    (`mac-calendar-changed`, see [the change notice](#the-macs-calendar)),
    with notice-driven runs at least 30 s apart; a notice inside the gap
    runs when it ends. The run the export's own commit sets off finds
    nothing to change and commits nothing, so the notices stop there, and a
    refresh that finds the stored events writes nothing. If they don't stop
    (an event whose fields EventKit or the server hands back differently
    from how they were written never matches its fingerprint, or a batch
    that fails each time resets the store and raises a notice), a breaker
    holds: when a notice-driven run wrote to Calendar (a batch applied or a
    calendar made) or its export failed, the gap doubles (30 s, 60 s, 2 min
    … up to an hour), and one that did neither puts it back to 30 s. The
    trigger learns this from `macExportActivity`, a count of the export's
    Calendar writes and failed runs read before and after the run (a manual
    run queued in between counts too). Manual syncs and the other triggers
    keep their own timing;
  - calendar links (`links`) every hour, and when the window comes back
    with the last link refresh over an hour old, since a sleeping Mac skips
    timers.

  Each trigger reads the switch when it fires: turning it off lets a run in
  flight finish and starts nothing new. Nothing runs while Oculus is closed,
  and the CLI syncs links only in `oculus run`.
- **One at a time.** Runs never overlap (`scopeQueue`): calls during a run
  queue one more after it, covering every scope they asked for (`links` and
  `mac` make `all`), and each resolves with the failures of the run that
  covered it. A step that fails is named (`Mac Calendar: …`) and the next
  still runs; it has already recorded its error on its calendar's row and
  kept the old events.
- **State.** `useCalendarSyncStore` (`app/src/stores/planning/calendarSyncStore.ts`)
  holds whether a run is in flight or queued, when the last one finished
  (saved as `calendar.lastSyncedAt` in `settings` and read at launch), its
  first failure, and when calendar links last refreshed this session. The
  "Sync automatically" switch is `calendar.autoSync` (on unless `off`;
  `getCalendarAutoSync`, `setCalendarAutoSync`): `autoSyncCalendars` starts
  nothing while it is off, and drops a run of its own queued when it goes off.
- **In Settings.** The row under Settings → Calendars' title (`SyncRow`) is
  "Sync automatically" over "Syncing…" while a run is in flight or queued,
  else "Synced 2 min ago" from the store's last finish (relative, on the
  minute clock `useNow`; nothing before the first sync), then Sync now
  (disabled while one runs; a failure shows in the page's error line) and
  the switch. Neither says more, on or off.

## Teaching weeks are shared across a term

`subjectWeeks` derives a subject's strip from subjects with the same
`term_name`. Only timed, valid Canvas `class` rows count; deadlines and
all-day rows cannot establish a timetable. Each subject prefers rows whose
titles contain the word lecture or lectures, falling back to all its classes
when none are named lectures. A week is teaching when at least
`ceil(timetabled subjects × TEACHING_WEEK_THRESHOLD)` distinct subjects have
one of these classes. The threshold is 0.5; a two-subject term needs one.
Repeated classes for one subject never increase its vote.

Week 1 is the term's first qualifying week. Teaching weeks number 1…N;
non-qualifying weeks between them are unnumbered Breaks. A missing class for
one subject does not by itself make a break. A lone late class below the
threshold cannot extend the term. A subject ends at its own last preferred
class week that qualifies as teaching, followed by exactly +1, +2 and +3.
A subject with no qualifying class inherits the term's span, including future
weeks even when it only has recordings so far.

Only a term with no usable classes falls back to the subject's recordings:
every week from its first to last valid recording is numbered, including
gaps, then +1…+3. Without dated recordings, or when a term has classes but no
week reaches the threshold, the strip is empty and its current index is -1.
The Lectures tab keeps recordings visible even without a strip and lists
invalid dates under Undated.

Week boundaries are local civil Mondays with exclusive next-Monday ends.
Keys encode the civil Monday in UTC, so DST does not change their spacing.
`weekOf` returns a week key, folding dates before week 1 into week 1 and
dates after +3 into +3; an empty strip or invalid date returns null. The
current week uses the same clamping. Neither late recordings nor other
activity grows the strip.

`recordingStatus` compares a recording with all its subject's timed classes,
independently of the title preference used for week numbering. A match is a
class on the same local day starting within 30 minutes either side of the
recording, inclusive. A subject with no usable classes has unknown
status. Otherwise an unmatched recording is untimetabled: the Lectures tab
greys its row but keeps playback and actions available. Grey means outside
the student's timetable, not a break; another stream or a holiday capture
can be grey inside a numbered week.

`useSubjectWeeks` loads subjects, calendar rows and recordings, exposes only
the subject's term, and refreshes on calendar updates and lecture changes.
It uses the minute clock for the current index and discards stale reads after
a subject change or unmount. The Lectures tab groups through this model;
its download and progress events also reload the rows.

## What Oculus owns lives outside the Canvas table

- `local_events` is never touched by a sync and is merged by `loadCalendar`
  *after* Canvas and lectures, so a local `class` cannot suppress recordings.
  Its `subject_id` is nullable (`ON DELETE SET NULL`); subject-less rows file
  under a "Personal" key (`NO_SUBJECT`) that draws in neutral grey
  (`PERSONAL_COLOR`), matching Personal projects.
- Chat cards address these rows as `local_<id>`, the same ids printed by
  `oculus calendar` and `oculus project events`. Rust refuses other event ids
  for changes or deletes. A date-only start is all day; only `class` events
  accept an end. Apply and Undo share the proposal transaction and stale-row
  checks described in [projects.md](./projects.md#two-writers-enforce-the-same-rules).
- Tasks are read live through `getAllOpenTasks` (undated and finished dropped
  in SQL, project joined LEFT so unfiled tasks survive), never copied into
  `local_events`: a copy would outlive the task being re-dated, finished or
  deleted. The page refreshes on `PROJECTS_UPDATED_EVENT` as well as
  `CALENDAR_UPDATED_EVENT`.
- `projects.event_id` holds a `CalEvent.id` (a Canvas id, or `local_<n>`) and
  is resolved live against `loadCalendar()`. A pin that fails to resolve
  says so and offers to clear itself. `task` events are excluded from the
  picker, since pinning a project to its own task is a loop.

## Deadlines, notes and tasks are instants

`isInstant` and `isSelfImposed` in `app/src/lib/planning/calendar/model.ts` are the one
model: a deadline, note or task is a point in time, and a note or task is one
*you* set, drawn in a quieter register. `app/src/components/calendar/EventMark.tsx`
is the shared vocabulary — filled flag for a Canvas deadline, filled pin for a
note, outline checkbox for a task, a calendar page for an imported event, dot
for anything else with duration — so a task's date never reads as a
submission cutoff.

## One card, one popover

`EventCard` (`app/src/components/calendar/EventCard.tsx`) is what an event
says and offers; `EventPopover` holds it behind a chip. A folded list
(`FoldedList`) never stacks a second popover: a row swaps the list for that
row's card, with a back row naming what the list holds, through the same
`PageGlide` the chat settings menu uses: the popover eases to the card's size
and the card slides in (the list slides back the other way, focus on the row
left). Every action closes the holding popover first.

A Canvas deadline's card offers **Open assignment**: the subject's synced
assignment or quiz page in Oculus (`findAssignmentFile` in
`app/src/lib/planning/calendar/assignmentFile.ts` matches the document whose
Open in Canvas link is the event's URL, else its title, since a quiz's entry
links to its assignment shell). With no synced page yet, it opens the Canvas
page in the app. Other links on a card open in the app too; ⌘-click opens a
tab of its own. They open beside the page, except on Home, whose Today panel
passes `opens="here"` (`EventPopover` hands it to the card): there a synced
page opens in Home's own tab and a web page (Open in Canvas, Open link, Open
assignment with no synced page, a link in the description) as a new tab in
front, so nothing opens beside Home. Calendar never passes it.

## The hour grid fits its hours and hides nothing

Week and Day draw the same grid, `TimeGrid` (`app/src/components/calendar/week/TimeGrid.tsx`), with seven columns or one; with `hourRange` in `app/src/lib/planning/calendar/query.ts` and `layoutDay` in `app/src/lib/planning/calendar/layout.ts`:

- `hourRange` covers the timed events in view plus an hour either side, a
  floor of 8am–6pm, and when today is on screen the current hour. An event past
  midnight counts as ending at 24:00.
- The split is exhaustive: a timed event is inside `hourRange` by
  construction; an instant or all-day event sits on the grid when the hours
  reach it (`isInstantOnGrid`) and in the strip above it when they do not —
  never both. Instants are kept out of `hourRange`, or one 11:59pm cutoff pins
  every week to midnight.
- `layoutDay` computes every block and instant rectangle before render, so
  `ClassBlock` and `InstantChip` do no positioning after packing. Timed blocks
  pack by their drawn rectangle with a minimum height of one 15-minute slot
  (`minBlockPx`), widened into free lanes on their right; a block past the
  grid's foot is shortened rather than moved, and only a block shorter than one
  slot (such as a zero-length 23:59 row) is lifted inside the foot.
- Instants at the same clock minute fold into one marker ordered loudest first
  (`due` before `task` before `note`) with `+N` opening `FoldedList`. Close
  instants stack downward and clamp inside the foot so chips never cover each
  other. An instant landing on any block moves to a rail at the column's right
  edge as its mark alone (reserving text padding only when it meets the
  rightmost block's text band); an instant in free time keeps its full-width
  chip.
- Each day in the strip above the grid folds into one line with `+N` opening
  `FoldedList`. The strip is headed `"All day"` when only all-day items sit in
  it, otherwise by its loudest layer (`"Due"`, `"Tasks"` or `"Notes"`).
- Fitted hours stretch above `HOUR_PX` (`46px`) to fill the card's height using
  layout pixels (`clientHeight` / `offsetHeight`), so page zoom cannot skew
  positions; the first hour line skips its label so it never clips under the
  sticky header. Display's "Show all 24 hours" opens the whole day at
  `HOUR_PX` (`TimeGrid`'s `fullDay`).
- Below `MIN_GRID_PX` the week scrolls sideways. One scroller carries both
  axes with headers, strip and hour gutter sticky inside it, because `sticky`
  resolves against the nearest scrollport.
- Week's day numbers open that day in Day (`onOpenDay`), as Month's do.
- `layoutDay` results are cached until the events, days, displayed hours or
  hour height change; minute ticks only update time styling. Month overflow
  lists share the grid clock.
- Past hours carry a wash mixed from `muted-foreground`, finished events turn
  `chart-other` (`isPast`, keeping all-day events active through their day), and
  today gets a time line — all from `useNow` at the active hour height.

## Day is one column of the grid and a column that says the day

`DayView` (`app/src/components/calendar/DayView.tsx`) is `TimeGrid` with one
day, capped at 900px including the hour gutter, and `DaySide` beside it. The
previous and next arrows step one day; the period is the full date.

- **No day-name row**: the toolbar and the side column name the day. The
  strip above the grid stays for all-day items and instants outside the hours.
- **Blocks show their `SubjectIcon`** (`ClassBlock`'s `showIcon`), and rail
  chips show time and title (`InstantChip`'s `wide`). Because such a chip
  would cover the right third of a class, a day with any rail chip gives the
  rail its own lane (`DAY_RAIL`, `min(34%, 240px)`) and narrows the blocks to
  its left; Week keeps the mark-only rail over the blocks.
- **The side column** (`DaySide`, `app/src/components/calendar/day/`) takes a
  plain `day`, the events as filtered on screen, colours and `now`, so the
  planner can place or share it. `dayLists` (`day.ts`) sorts what it shows: the
  count ("2 classes · 2 deadlines · 1 task · 1 note", timed classes only, since
  an all-day class is a notice in the strip); **Up next**, today only, the
  day's next timed class to start after now, with when and where, or "No more
  classes today"; **Due**, the day's deadlines and tasks, all day first then by
  time; **Notes**; **Other calendars**, the day's imported events, which are
  never a class or Up next; and **After this day**, the next `AFTER_COUNT` (four)
  deadlines and tasks from the next midnight. An event belongs to the day it
  starts, so a class running past midnight is never "next" the day after.
  Each row (`DaySideRow`) opens the same `EventPopover` as its chip.
- **Width**: the column is 340px until the grid has its 900px, then grows to
  440px; a wider pane leaves the rest empty on the right. Under 760px of pane
  (a container query on `.cal-day-pane`, `styles/calendar.css`) it moves under
  the grid, folded to its header with a caret, and unfolds to at most half the
  height. Its lists scroll only when they overflow, beside or under the
  grid's scroller, never inside it.

## Month and Upcoming agree with Week

- In `app/src/components/calendar/MonthView.tsx`, instant chips share Week's
  `instantFill` (`--tone-fill-strong` for deadlines, `--tone-fill-quiet` for
  notes and tasks) and `--tone-bar` left bar, while spans stay flat. Same-minute
  non-all-day instants fold via `foldMonthDay` (`layout.ts`) loudest first with
  `+N` opening `FoldedList`; overflowing cells measure their chip capacity from
  the grid height and open the same `FoldedList` from `+N more`.
  A cell's number opens that day in Day (`onOpenDay`).
- Upcoming (`app/src/components/calendar/AgendaView.tsx`) and Home's Today
  panel (`app/src/components/home/TodayCard.tsx`) filter through `isUpcoming`
  / `upcomingEvents` (`query.ts`): every event starting today or later, plus any
  event that started earlier and has not yet ended (such as one running across
  midnight or a multi-day all-day event). One still running is listed under
  Today (`upcomingDay`). Each row is `EventRow`, which takes `now` as a prop
  so the list runs one timer.

## One toolbar: Filter for subjects, Display for the rest

The page is `PageHeader` with the title, then one `PageToolbar`
([ui.md](./ui.md#a-list-pages-toolbar-holds-filter-and-display)): Today, previous,
next and the period (`CalendarPeriod`; Upcoming has no periods, so only
"From today"), then the view pills, Filter, Display, Refresh and New event.
It is one row from 56rem of pane (`stack="wide"`) and two below it. Neither
menu has a key, because the calendar has no list keys.

- **Views** are `CAL_VIEWS` with their step, period and day range in
  `VIEW_NAV` (`views.ts`); the record's type makes a new view name all three.
- **Filter holds Subject only**: a multi-select `PropertyMenu` that opens
  straight on the subjects (one field would be a click that chooses
  nothing), each row `SubjectIcon` + `displayCode` with its count in the
  period on screen, this term's first, then Personal, then past terms folded
  under "Past subjects". Only subjects with an event, or already picked, are
  listed. Applied, it is a `SentenceChip` under the toolbar, "Subject is any
  of …" (the operator flips to "is none of"), with × and Clear.
- **What shows by default** (`subjectShown`): with nothing picked, this
  term's subjects and Personal; past terms' subjects stay hidden until
  picked. "Is any of" shows exactly the picked; "is none of" takes them out
  of that default. A subject the subjects table does not know shows.
- **Display holds the view, the layers and 24 hours**: the five layers are
  toggle chips with the marks the grid draws them with (Recordings a play
  glyph); under them, once a calendar is shown, a "Calendars" group
  with one chip per imported calendar in its colour; and "Show all 24 hours"
  shows on Week and Day. Reset puts these back and leaves the subject filter
  alone.
- **The subject filter ignores imported events** (`eventSubjectShown`): they
  have no subject, so only their calendar's chip hides them, and they are
  never counted or listed in Filter.
- **Layers filter after `loadCalendar`**, so switching Classes off never
  brings a timetabled subject's recordings back.
- **What persists**: the view, the hidden layers, the hidden calendars
  (`hiddenCalendars`, by id), 24 hours and the subject filter, one JSON object in `localStorage` (`oculus-calendar-display-v1`),
  read field by field (`readCalDisplay`): an unknown field is dropped and a
  missing or spoiled one takes its default. The anchor date does not persist.

## Subject colours and tints come from one resolver

Every calendar view resolves subject colours through
`useCalendarColors` (`app/src/lib/planning/calendar/colour.ts`), backed by the
shared subject colour resolver in `app/src/lib/ui/subjectColors.ts`
([ui.md](./ui.md#one-colour-two-fonts-and-a-floating-card)): a student's icon
pick wins, otherwise each term's subjects take distinct automatic colours from
`AUTO_PALETTE`, and Personal (`NO_SUBJECT`) takes neutral grey. Hiding a
subject reads the same resolver and cannot recolour another.

Tints are derived in one place: `calTone` puts the resolved hex into `--tone`
on `.cal-tone` (`app/src/styles/calendar.css`). `--tone-bar` (left bars and
`EventMark`s) keeps the hue and chroma at a fixed OKLCH lightness per light or
dark; `--tone-fill` (class blocks), `--tone-fill-strong` (deadlines) and
`--tone-fill-quiet` (notes and tasks) mix that bar into the theme's
`--color-card`, so on any theme they stay apart from the card and in that
order. Week and Month both pick the instant
fill through `instantFill`. Setting `data-gone` switches all four to the muted
`chart-other` wash. An imported event has no subject: `eventColor` gives it
its calendar's tag colour instead (`calendarTone`, `var(--color-tag-<key>)`,
slate for a key outside the palette), and `--tone-fill-ext` is its fill. Filter's rows and chip, `EventPopover`, `EventRow` and
`FoldedList` (which Month's "+N more" opens) show `SubjectIcon` (`User` for
Personal); Week blocks stay text-only, Day blocks show the icon.

## Dates follow the system locale; weeks and clocks do not

Every date and time is formatted in `displayLocale`
(`app/src/lib/format/locale.ts`): the system locale, so word order and month
and day names are the student's, unless a test pins one with
`pinDisplayLocale` so its expected strings hold anywhere. Two things are the
same for everyone: the calendar is Gregorian (`-u-ca-gregory`; a Thai region,
en-TH or th-TH, would otherwise print "October 2569 BE"), and the clock is
12-hour (`-u-hc-h12`). Formats name their fields rather than using
`dateStyle`/`timeStyle`, whose patterns can add an era or pad the hour. Weeks
start on Monday whatever the locale: `WEEK_START` in
`app/src/lib/planning/calendar/dates.ts`, which `startOfWeek`, `monthGrid` and
the month view's day names follow.

## Gotchas

- Never add a date window to the Canvas fetch — the write deletes the subject's rows, so a window would erase everything outside it.
- Never make `projects.event_id` a foreign key — the sync's delete-and-reinsert would cascade every pin to NULL even though the ids come back identical.
- Never copy tasks into `local_events` — nothing cleans that table up.
- `EventRow` and `DaySideRow` take `now` as a prop; a row calling `useNow()` puts a timer behind every line of Agenda and Day's side column; Home's Today rows take the page's `now` the same way.
- `MonthView` measures its chip capacity from the grid height; a constant clips the last chip with no "+N more".
- The toolbar stacks rather than clipping under the page's `overflow-hidden` (`stack="wide"`, below 56rem of pane).
- A wash mixed from `surface` is invisible — it is within a few percent of the background.
- Times are stored as each source gives them (Canvas UTC ISO, Echo360 zone-less wall clock, task `due_at` in either ISO or SQLite format); read task times with `sqliteUtcToMs` in `app/src/lib/format/format.ts`, and never normalise on the way in.
