# Projects

A project is a piece of work — usually an assignment — scoped to one subject
or none, broken into tasks with one level of subtask. It opens on an
**Overview**, reads its tasks as a board, table or timeline, and gives each
task a page. `/tasks` is every task at once, including those filed under no
project. Nothing here is scraped: every row is the student's own planning or a
plan the student accepted from a chat proposal, so nothing upstream can
repair a bad row.

## Where

| Piece | Location |
| --- | --- |
| Tables: `projects`, `project_tasks` (27), tags + `event_id` (33), nullable `project_id` (37), `task_tags` + `task_tag_links` + `task_files` (47), shared tag triggers (48) | `app/src-tauri/src/db/migrations.rs`, `UNFILED_TASKS_SQL` in `app/src-tauri/src/db/projects/migration37.rs` |
| Frontend reads and writes (direct SQL) | `app/src/lib/planning/projects/` (`reads.ts`, `taskWrites.ts`, `projectWrites.ts`, `columns.ts`, `rows.ts`, `events.ts`, `tags.ts`, `taskFiles.ts`, `touch.ts`) |
| Shared Rust writes (CLI and accepted chat proposals) | `app/src-tauri/src/db/projects/` (`tasks/`, `tags.rs`, `tasks/links.rs`, `project_writes.rs`, `columns.rs`, `rows.rs`) |
| Proposal transactions, live comparisons and guarded Undo | `app/src-tauri/src/db/proposals/`, `app/src-tauri/src/proposals/` |
| `oculus project` / `oculus task` / `oculus tag` | `app/src-tauri/src/bin/oculus/commands/planning/`, `app/src-tauri/src/bin/oculus/args/planning.rs` |
| Linkable calendar ids for the CLI | `app/src-tauri/src/db/projects/events.rs` (`project events` and pin validation; mirrors the non-task layers in `loadCalendar`) |
| Writes and the task detail's open project | `app/src/stores/planning/projectsStore.ts` |
| Index, one project, one task, every task | `app/src/pages/work/ProjectsIndexPage.tsx`, `app/src/pages/work/ProjectPage.tsx`, `app/src/pages/work/TaskPage.tsx`, `app/src/pages/work/TasksPage.tsx` |
| Shared detail title and markdown field | `app/src/components/projects/detail/DetailTitle.tsx`, `app/src/components/projects/detail/DetailBody.tsx` |
| A task page's parts | `app/src/components/projects/task/` (header, properties, status menu, tags, related files, footer), `app/src/pages/work/task/` (title, body, subtasks, mutations, data) |
| Project appearance and picker | `app/src/components/projects/icons/`, `app/src/stores/planning/projectIconStore.ts` |
| Project index table, rows, bands, Display and search tree | `app/src/components/projects/lists/ProjectsIndexTable.tsx`, `app/src/components/projects/lists/ProjectIndexRow.tsx`, `app/src/components/projects/lists/ProjectCells.tsx`, `app/src/components/projects/lists/ProjectTableHeaders.tsx`, `app/src/components/projects/lists/ProjectsDisplayMenu.tsx`, `app/src/components/projects/lists/projectColumns.ts`, `app/src/components/projects/lists/projectGroups.ts`, `app/src/components/projects/lists/projectsDisplay.ts`, `app/src/components/projects/lists/projectTableData.ts`, `app/src/components/projects/lists/projectFilters.ts` |
| Subject Tasks link and scoped redirects | `app/src/components/subjects/nav/tabs.ts`, `app/src/pages/work/SubjectTasksRedirect.tsx`, `app/src/components/projects/tasks/useTaskFilterState.ts` |
| Task and project toolbar: search, Filter, Display, the chips row | `app/src/components/projects/tasks/TaskToolbar.tsx` (a `PageToolbar`, [ui.md](./ui.md#a-list-pages-toolbar-holds-filter-and-display)), `app/src/components/projects/tasks/TaskSearch.tsx` |
| The chat dock: pill, floating panel, thread switcher, page and context builders, its pane, store and box, and the marks on the rows its cards change | `app/src/components/projects/dock/` (`PageChatDock.tsx`, `DockPill.tsx`, `DockPanel.tsx`, `DockThreadMenu.tsx`, `useDockPane.ts`, `useDockPage.ts`, `pendingChange.ts`, `usePendingChange.ts`, `PendingMark.tsx`), `app/src/stores/planning/dockStore.ts`, `app/src/lib/planning/dockBox.ts`, `app/src/lib/planning/dockContext.ts`, the ⌘J item in `app/src-tauri/src/shell/menu.rs` |
| The section's nav column and its fold | `app/src/layouts/TasksLayout.tsx`, `app/src/components/projects/nav/TasksNav.tsx`, `app/src/components/projects/nav/TagsGroup.tsx`, `app/src/components/projects/nav/panel.ts` |
| The page header row; the rail item | `app/src/components/projects/page/SectionHeader.tsx`, `app/src/components/sidebar/Sidebar.tsx` |
| Overview, its property buttons, pinned calendar event | `app/src/components/projects/page/ProjectOverview.tsx`, `app/src/components/projects/page/ProjectProperties.tsx` (`ProjectStatusPicker.tsx`, `ProjectDateButton.tsx`), `app/src/components/projects/fields/SubjectPicker.tsx`, `app/src/components/projects/fields/TagEditor.tsx`, `app/src/components/projects/page/EventLink.tsx` |
| Task tags: registry hook, chips, picker, palette | `app/src/hooks/data/useTaskTags.ts`, `app/src/components/projects/tags/`, `--color-tag-*` in `app/src/styles/colors.css` |
| Shared task views and the project scope | `app/src/components/projects/tasks/TasksView.tsx`, `app/src/components/projects/page/ProjectTasks.tsx`, `app/src/components/projects/board/TaskCard.tsx`, `app/src/components/projects/timeline/ProjectTimeline.tsx`, `app/src/components/projects/tasks/taskTree.ts` |
| The universal view: hook, URL scope and search, filters, sort, groups, shared rules | `app/src/hooks/data/useTaskList.ts`, `app/src/components/projects/tasks/` (`taskViews.ts`, `filterRules.ts`, `filterCounts.ts`, `filterFields.ts`, `filterItems.tsx`, `TaskFilters.tsx`, `useToolbarMenus.ts`, `taskSort.ts`, `taskGroups.ts`, `universalTasks.ts`) |
| Shared task rows, bands, headers, mutations and the Display menu | `app/src/components/projects/lists/` (`TasksTable.tsx`, `TaskRow.tsx`, `TaskCells.tsx`, `listFocus.ts`, `openTask.ts`, `TaskGroupMark.tsx`, `TaskTableHeaders.tsx`, `tasksColumns.ts`; selection: `selection.ts`, `bulkEdit.ts`, `SelectionBar.tsx`, `BulkPickers.tsx`, `TaskRowMenu.tsx`, `DeleteTasksDialog.tsx`), the band `app/src/components/ui/table/TableGroup.tsx`, the grid's width break in `app/src/styles/projects.css`, `app/src/components/projects/tasks/useTaskActions.ts`, `app/src/components/projects/display/`, `app/src/components/projects/board/TasksBoard.tsx` |
| Card drag and board chrome | `app/src/hooks/gestures/useCardDrag.ts` (on `app/src/hooks/gestures/usePointerDrag.ts`), `app/src/components/projects/board/BoardParts.tsx` |
| Subject chips, subtask expansion, status and progress marks | `app/src/components/projects/tasks/TaskMarks.tsx` |
| A card's title | `app/src/components/projects/board/CardTitle.tsx` |
| Filing a task; creating one | `app/src/components/projects/nav/ProjectPicker.tsx`, `app/src/components/projects/nav/NewTaskButton.tsx` |
| Rename / archive / delete | `app/src/components/projects/lists/ProjectMenu.tsx`, `app/src/components/projects/lists/useProjectActions.ts` |
| Routes and the breadcrumb trail | `app/src/components/projects/nav/projectHref.ts`, `app/src/components/projects/nav/taskHref.ts`, `app/src/components/projects/nav/projectBreadcrumbs.tsx`, `app/src/components/projects/nav/taskBreadcrumbs.tsx`, `app/src/components/ui/Breadcrumb.tsx` |
| Date and time picking | `app/src/components/projects/fields/DatePicker.tsx` (a task's and a project's Due and Start), `app/src/components/ui/picker/datePicks.ts` (typed dates, quick picks), `app/src/components/projects/fields/DateTimePanel.tsx` (the calendar and time), `app/src/components/projects/fields/DateTimeField.tsx` (dialogs, proposals) |
| Overlap packing, shared with the calendar | `app/src/lib/planning/lanes.ts` |
| The agent's instructions | `app/src-tauri/templates/AGENTS.template.md`, `app/src-tauri/templates/HARNESS.template.md` |

## The schema assumes the student owns every row

- **`subject_id` is nullable and clears rather than cascades** (NULL is
  "Personal"): dropping a course must not take the student's planning with
  it. Project → tasks and task → subtask *do* cascade.
- **A board's columns are JSON on the project.** They are renamed per project,
  so the app reasons only about a column's `kind` (`backlog` | `active` |
  `done` | `canceled`), never its name or id.
- **`position` is `REAL`**, so a drop writes one row at the midpoint of its
  neighbours; both writers renumber the column to whole numbers when the gap
  underflows.
- **`source` is `'manual'` or `'agent'`**; everything the CLI writes is `agent`.
- **A project's tags are JSON on the project** (`NOT NULL DEFAULT '[]'`),
  normalised on the way in by both writers (`normaliseTags` / `normalise_tags`:
  trim, collapse whitespace, dedupe case-insensitively, cap 24), so "used
  before?" is a case-insensitive name lookup in the shared tag registry.
- **Projects and tasks share a tag registry**: `task_tags` (name unique ignoring
  case, a palette *key* for colour — never a hex value, so the palette can be
  retuned) and `task_tag_links` (cascades from both sides). Renaming,
  recolouring or deleting a tag is one row and reaches every task, which a name
  copied into each task cannot do. Projects retain JSON names for CLI compatibility;
  `app/src-tauri/src/db/projects/shared_tags.sql` seeds existing names and registers
  project tags on every insert/update, for both writers. Registry rename/delete
  triggers update matching project names case-insensitively. The palette (`slate`, `indigo`, `green`,
  `amber`, `rose`, `purple`, `teal`, `orange`) is validated by both writers;
  the tag tokens are in `colors.css` and are not theme-derived. Migration 47
  seeds Assignment, Exam, Reading, Study and Admin.
  - **Creating by name is idempotent**: a name matching a tag ignoring case
    returns that tag. The CLI makes unknown names on the fly (`slate`); a
    picker's "Create" never fails on a tag typed twice.
  - **A tag set is replaced, not patched**: new links go in before the rest come
    out, so a failure never leaves fewer tags (the TS side has no transaction).
    Every read returns `tag_ids` through one column expression and one mapper
    (`TASK_TAG_IDS_SQL`, `toTask`), in registry order. With no explicit task links,
    reads resolve the project's current tags instead, including for subtasks.
    Explicit task tags replace inheritance; clearing them resumes it. Refiling
    an untagged task follows the destination project, and unfiled tasks inherit
    nothing. The Rust `TASK_SELECT` applies the same rule, so CLI reads, search,
    grouping, tag navigation and both tables agree.
- **A task's related files are `task_files`**, keyed by `files.id`. That id
  survives a re-sync (the upsert keeps it), so the cascade FK is safe, unlike
  `event_id`. The CLI names a file by `relative_path` and refuses a path that
  matches no file, or several subjects' files.
- **Tag and file link writes bump the task's and its project's `updated_at`**
  (`touchTask` / `touch_task`); the Tasks table's Updated column reads it.
- **`project_tasks.project_id` is nullable**: NULL is a task filed under no
  project — not an "Inbox" project the user could rename or delete.
  `column_id` stays NOT NULL and holds a **default board** id; every reader
  and writer reaches a board through `boardOf` / `board_of`, which returns the
  project's columns or the defaults.
- **`event_id` is a pointer, not a foreign key.** It holds a `CalEvent.id` as
  `app/src/lib/planning/calendar/` mints it, so one column addresses three tables. A
  sync deletes and re-inserts a subject's `calendar_events` with the same ids,
  so an `ON DELETE SET NULL` would clear every pin on each sync. `EventLink`
  resolves it live, offers to clear a pin that stops resolving, and keeps
  `task` events out of the picker (pinning a project to its own task is a
  loop).

**The migration-37 rebuild points `parent_id` at the new table.** SQLite cannot
ALTER a NOT NULL away, so the table is rebuilt. With foreign keys on, `DROP
TABLE` deletes every row first, so a `parent_id` still referencing the old
`project_tasks` would cascade-empty the copy just made; `defer_foreign_keys`
defers the check, not the action. The SQL is `UNFILED_TASKS_SQL` rather than
inline in the migration so its test runs the exact string the app runs.

## Two writers enforce the same rules

The board writes over `getDb()` in `app/src/lib/planning/projects/`; headless,
`app/src-tauri/src/db/projects/` writes the same rows with the same rules. Change
a table and both move with the migration. Neither creates the database.

Rust writers expose connection-taking `_on` variants. CLI commands wrap one
call in a fresh transaction; `proposal_apply` owns one transaction for the
whole card, including its durable status and `agent_changes` journal. A new
project and all its tasks therefore commit together. The apply path validates
the payload again and compares each changed field with the agent's `from`
value before writing.

Undo checks every affected row and relation against the journal's `after`
snapshot before restoring any of them. Task snapshots include subtasks and
tag/file links; project and tag snapshots also guard dependent memberships.
An external edit, added subtask or new use of an implicitly created tag refuses
Undo instead of discarding the student's work. Cheat sheet cards are the
exception, described in [revision.md](./revision.md#cheat-entries-are-database-rows):
their Undo removes edited entries too and reopens the card. Journal rows survive chat
rewind and deletion; those actions remove only the proposal cards.

- **`moveTask` / `move_task` is the only writer of `column_id`, `position` and
  `done_at`** — one fact in three columns. `done_at` is derived from the
  destination column's `kind`, including on create. `updateTask` cannot touch
  them. A second writer would let `done_at` disagree with the column, and the
  calendar, which filters on `done_at`, would keep drawing a finished task.
- **A column id is checked against the task's board** and an unknown one is
  refused with the ids the board has: a task in a column no view renders is
  invisible, and `--column` is free text an agent typed.
- **Subtasks are one level deep, enforced in code** in both directions
  (`assertCanParent` / `assert_can_parent`): views draw a task and its
  children, so a grandchild would never be drawn.
- **A breakdown is one transaction.** `oculus task add -p <ID> --batch -`
  takes a JSON array whose items may name a parent by task id or by the `key`
  of an earlier item (never stored). One rejected item rolls back the batch;
  the single-task path is the same function (`create_tasks`).
- **`refileTask` / `refile_task` is the only writer of `project_id` after
  create** — see [the universal view](#the-universal-view).

## Every write refreshes through one window event

Each write in `app/src/lib/planning/projects/` fires `PROJECTS_UPDATED_EVENT`, and
components showing project data reload on it. The store's write wrappers
deliberately do not re-read: a second refresh path doubled a drag's reads and
could land out of order. Several writes in a row (the Tasks list's bar) run
inside `batchProjectsUpdates` (`events.ts`), which holds the event until the
last write and then fires it once.

Accepted proposals broadcast their committed row over the harness bus and
refresh the same planning views. For CLI tool writes,
`app/src/hooks/backend/useBackendEvents.ts` watches the harness stream and fires the
same event when a tool call whose **command text** contains `oculus project` /
`oculus task` finishes. It matches text rather than the tool's kind because
`is_oculus_cli` in `app/src-tauri/src/harness/event/classify.rs` only checks the first
words, and `cd … && oculus task add` classifies as plain Bash. A false
positive costs one re-read; a false negative is a silently wrong board.

## `position` is the only order a query applies

`getTasks` returns a project's parents and subtasks in one query ordered by
`position` alone — a `column_id` in the ORDER BY would sort the columns
alphabetically, which is not the board's order. The board's order is the
project's `columns` array. `taskTree.ts` shapes every view and promotes a row
whose parent is missing rather than dropping it.

## Pages and routes carry what a tab title needs

- **A task is a page**, at `/projects/:projectId/tasks/:taskId` — nested
  because a status is a column on *that* board — or `/tasks/:taskId` when
  unfiled. `taskHref` picks the route; `TaskPage.tsx` serves both, with
  `boardOf`'s default board and `useTaskList` rows for an unfiled task.
- **The task page is a header, its properties and four blocks.** The header holds
  the nav fold toggle (only inside `TasksLayout`; `useTasksPanel()` is null in
  the side panel) and the shared breadcrumb; the page has no row under it, so
  its `…` menu with Delete floats over the body's top right corner
  (`PaneCornerAction`, [ui.md](./ui.md#one-colour-two-fonts-and-a-floating-card)). A subtask
  shows `… › parent task › subtask`. Root tasks show `… › project › task` or
  `Tasks › task` while unfiled. The breadcrumb popover lists hidden ancestors
  in path order. When the header cannot fit both labels, the current task keeps
  the space and its parent joins the popover. Above the title, when this pane
  has history to step back to (`usePaneBack`), a back button names the previous
  page (`useTabInfo`) and steps back (`navigate(-1)`). Below: the description,
  the subtasks, **Related files** and a created/updated footer. There is no
  comment box.
- **The properties are one `TaskProperties` in two layouts**
  (`app/src/components/projects/task/`), each a `PropertyButton` opening its
  picker ([ui.md](./ui.md#a-property-is-picked-from-a-propertymenu)): Status
  (`TaskStatusMenu`, the board's columns, through `moveTask`), Project
  (`ProjectPicker`; read-only on a subtask, since `refileTask` refuses one),
  Subject (read-only: a task has none of its own, so it is the project's
  `TaskSubject`, a dash while unfiled), Due and Start (`TaskDatePill` on
  `DatePicker`), Estimate (whole minutes in a popover; 0 clears), then the
  tags as removable chips and a dashed `+` (`TagPicker`, writing
  `updateTask({ tagIds })`). Once the pane is 44rem wide they are a 252px
  right column with a hairline, labelled rows under a `Properties` heading
  and the tags under their own; below that, a wrapping row of compact buttons
  above the description, with no Subject while unfiled and a labelled "Add
  tag" while there are none. `TaskPage` renders both and a container query on
  its pane (`@container/task-page`) shows one, so the side panel and a split
  get the row whatever the window's width. Empty values read "Set due", "Set
  start", "Set estimate", "No project" in muted text. In the column a picker
  opens aligned to its row's right edge, so it reaches past the hairline as
  little as it can and the subtasks' dates stay readable.
- **Subtasks are rows** (`Subtasks.tsx`), on a parent only (subtasks are one
  level deep): a bordered list of 36px rows, each a status glyph opening that
  subtask's Status picker (so it can be In progress, not only done), its
  title linking to its page, the agent mark and its due date's `DatePicker`
  (shown on hover while unset), then Add subtask (`InlineAdd`: Enter adds and
  stays open, blur adds and closes, Esc discards; `createTask` files it in
  the parent's project and column). The heading carries the progress ring and
  `done/total`. With no subtasks only the add row shows.
- **Related files open through `openLibraryPath`**, the opener every citation
  takes, so a PDF or note lands in the side panel and a binary in the system
  viewer; ⌘-click opens a tab. A chip is a container with two sibling buttons
  (open, `ChipRemove`), never nested ([ui.md](./ui.md#gotchas)). The attach picker is
  `searchAttachableFiles`, ranked like the Search tab's titles, with recents on an empty query.
- **Names ride in the query** (`?n=`, via `projectHref` / `taskHref`), because
  `tabInfo` titles a tab from the path alone. Renaming re-navigates to the new
  href so the tab re-titles.
- **Task descriptions and project About share `DetailBody`**, through `NoteField`
  (`app/src/components/documents/NoteField.tsx`; see
  [editor.md](./editor.md#notefield-is-the-note-editor-as-a-form-field)):
  always Live mode, so the preview is the read view, with the note's maths
  tools, tables and shortcuts, and its formatting toolbar above the text
  while it is edited. `@` searches the project's subject, or the whole
  library for a task without one. A picture pasted, dropped or picked is
  written to `.oculus/agents/attachments/` on arrival (`writeAttachment`) and linked
  as `![name](agents/attachments/…)`. Blur, ⌘↵ or leaving the page writes
  through `updateTask` (body) or `updateProject` (brief); `taskBodyEdit`
  makes unchanged text write nothing and empty text write `null`. The page keys the body by task (`body-<id>`, the
  related files being `files-<id>`), so switching tasks saves to the task left;
  the two keys differ because siblings sharing one are not unmounted, and each
  task left would keep its body on the page. A write from elsewhere (an accepted chat proposal)
  replaces the text while the field is at rest; while it is edited, the
  user's text stands.
- **Due and Start are picked from `DatePicker`**, a `PropertyMenu`
  ([ui.md](./ui.md#a-property-is-picked-from-a-propertymenu)) used by the task
  page's Due and Start, each subtask row's due, the table's Due cell, the selection bar and the project page; it takes `trigger`, `anchor`,
  `open` and a `footer` in place of its typing hint, and the same stored value as `DateTimeField`. Typing reads an English
  date against now (`parseDate` in `datePicks.ts`): today, tomorrow/tmr, a
  weekday ("fri", "this thu", "next mon"), a day and month either way round
  with an optional year ("12 dec", "dec 12", "12/12" day first), "in 3 days",
  "2 weeks", "in 1 month", "next week", "end of week", "end of month", each
  with an optional time ("5pm", "5:30 pm", "17:00", "noon", "midnight" as
  23:59). A bare weekday is the next one after today; "next fri" is next
  week's; a bare time is today or, once passed, tomorrow; a day and month is
  its next occurrence. The function's comment lists every such choice. The
  typed row leads with its date as the hint (or says it can't read the text,
  and Enter then picks nothing); below it the quick picks Today, Tomorrow, End
  of this week (Sunday), Next week (Monday), then Pick a date…, which swaps
  the list for `DateTimePanel`'s calendar and time in the same popover (its
  weeks start on Monday, the calendar's `WEEK_START`), and
  Remove when a date is set. Without a typed time a date takes 23:59 for a
  due date and 9:00 for a start (`DEFAULT_TIME`). A due date must come after
  the start and a start before the due date: a pick that doesn't is disabled
  with the reason, and the calendar says why it refused. Due is `⇧D`; the
  task page and the cell read through `dueLabel`, red past due and amber within a
  week until the task is done.
- **Other dates go through `DateTimeField`** (the event dialog, proposals),
  never a native input
  ([ui.md](./ui.md#gotchas)). A `Date` built from local parts is
  the instant meant and `toISOString()` is the only zone conversion. Picking a
  day keeps the set time, else defaults to 23:59 for a due date and the
  morning for a start. `variant="pill"` draws it as a property pill (a
  project proposal card's dates). `quietEndOfDay` leaves the default 23:59
  out of its label (`isEndOfDay`, as `dueLabel` does); proposal cards pass it.
- **The project page starts with the shared breadcrumb header**, followed
  by `Overview | Tasks` with the project's `…` menu at that row's end. Overview shares the task page's editable title,
  then a row of property buttons (`PropertyButton`, each opening its picker),
  calendar link, About editor and upcoming tasks. Board / Table / Timeline sit
  below the tabs when Tasks is selected. The board and table use the same
  `TasksView` as `/tasks`, with search, filters, sorting and the Display menu.
  Project and Subject start hidden; Tags stays shown. Project Display choices
  are separate from the global page (`oculus-project-tasks-display-v2`), and users
  can show either identity field through Properties. Custom columns keep their
  own names and ids in filtering, sorting, grouping and dragging; new tasks
  are added in the board column, below the table, or from a band's `+`. `isView` in
  `ProjectPage.tsx` sends an unknown stored `oculus-project-view` to the
  board. Overview's property row:
  - **Status** (`ProjectStatusPicker`, `projectStatusItems`) shows the derived
    status (`projectStatus`: Active, Complete or Archived, with
    `ProjectStatusGlyph`, counting subtasks as the Projects list does) and
    sets the stored one, Active or Archived, through `useProjectActions` as
    the `…` menu does, without leaving the page. Complete is never stored: on
    a Complete project the Active row says "Every task is done".
  - **Subject** (`SubjectPicker`, `subjectItems`): Personal, this term's
    subjects, then past terms' folded; a row is the subject's icon and name
    with its code as the hint, and matches code and name. It writes
    `updateProject({ subjectId })`. `NewProjectButton`'s In row opens the same
    picker.
  - **Due** and **Start** (`ProjectDateButton`) are `DatePicker`s with the
    pair rule against each other, read through `dueLabel`; Due takes its
    urgency colour, and both stay muted on a Complete or Archived project.
  - **Progress** (top-level tasks done), then **Tags**: one button drawing
    the project's tag chips (`TagEditor`), opening `TagPicker` over the shared
    registry; picks map back to the names the project stores.
- **`TasksLayout` wraps every route in the section** with a resizable, foldable
  `SideNav` column (`TasksNav`; width and fold under `oculus-tasks-nav-width`,
  ⌘⌥B). Its rows navigate rather than swap state, so both pages keep history,
  ⌘-click and tab restore. The rail has one item, **Tasks**, opening `/tasks`
  and lit on `/projects*` too. `SectionHeader` uses the same `PageHeader`
  and `PaneTrail` as Chat and Studio, with the list's count as the title's
  muted `meta`. Their nav columns share `SideNavHeading`; New task is a nav
  row, and while the column is folded away it sits at the end of the Tasks
  page's `TaskToolbar`, as New project does on Projects.
- **`projectParents`** starts at Projects and links the subject to
  `/tasks?subject=<id>` (Personal uses `subject=personal`). Projects, tasks and subject file paths use `Breadcrumb` /
  `BreadcrumbItems`; hidden ancestors open in a popover. Segments are
  buttons with `data-tab-href` (`app/src/lib/shell/newTabClicks.ts`) so
  ⌘-click opens a tab.
- **Task and project lists share `TaskToolbar`.** Search comes first, then
  the controls at the row's end: `Filter (n)` and `Display` (Projects adds
  Expand all before them). Below 52rem of available pane width, search takes
  its own full-width row and the controls sit below in a horizontal strip
  with scroll fades. The toolbar's `end` (a New button) sits after the strip,
  outside its scroll. Applied filters are a second row of sentence chips
  (`chips`), absent while nothing is applied. The toolbar stays outside the
  table's horizontal scroller.
- **The index is one `GridTable`** with Name, Status, Progress, Due, Tags
  and Updated (`projectColumns.ts`); Name, Due and Updated sort from their
  headers. Projects open their task rows in place and parents their
  subtasks; a task row is the Tasks page's `TaskRow`, whose Name cell spans
  Name, Status and Progress so its Due, Tags and Updated sit under the
  project's. A task's glyph sits under its project's icon and its subtasks
  hang off it on the tree connector; its progress ring folds them.
  Expanded projects persist under `oculus-projects-expanded`.
  - **Status is derived** (`projectStatus` in `projectGroups.ts`), since the
    row stores only `active | archived`: Archived for an archived project,
    Complete when it has tasks and every one (subtasks included) is done,
    else Active. It draws in the task glyphs' language: in progress for
    Active, the done check for Complete, an archive box for Archived.
  - **Progress** counts every task and subtask, done or not, even when search
    hides them: a 16px ring, the percentage and `done/total`; a project with
    no tasks shows a dash.
  - **Due** reads through `dueLabel` (`app/src/lib/format/dueLabel.ts`):
    "Today", "Tomorrow", a weekday within a week ("Sun 6 Dec"), else the date,
    with the clock time only when it is not the pickers' default 23:59. It is
    red once past and amber from now to seven days out; a Complete or
    Archived project's date stays muted.
  - **Bands**: Display (`ProjectsDisplayMenu`) groups by Subject (the
    default), Status, Due month or None, and sorts; both persist under
    `oculus-projects-display` (`projectsDisplay.ts`). `groupProjects` orders
    subject bands as the subjects list does, Personal after them and
    "No due date" after the months. Archived projects are always the last
    band whatever the grouping, shown only with the Archived projects filter and folded
    until opened (`oculus-projects-archived-open`); other bands fold for the
    visit only. The band is the Tasks list's `TableGroup`, naming its subject
    through `TaskSubject` and the subject's name. Outside Subject grouping each row carries its
    subject chip after the name.
  - The same Filter (fields Status, Tags, Subject, Due, Archived projects)
    and chips compose with search. Due and tags match project properties; Status keeps projects with
    any matching task (including subtasks), with empty projects matching Planning,
    and `is not` keeps the rest. Status examines the full tree even when search hides rows. Subject option
    counts count projects and exclude their own selection. Search matches
    projects and tasks, retains a matching subtask's project and parent, and
    opens matching branches. Search folds are local to the query and do not
    change saved expansion.
  - `NewProjectButton`, the filled pill at the toolbar's end, creates projects
    in any subject or Personal; its In row opens `SubjectPicker`, which folds
    past subjects. With no
    projects at all the table says in one line what a project is, beside the
    same button.
- **Project identities default to a cube**, in the subject's current colour
  (including its custom colour) or grey for Personal. The shared icon picker
  opens from the table glyph and Overview title. Overrides are keyed by
  project id under `oculus-project-icons`; Auto clears only the colour override,
  Reset clears both, and deleting a project clears its preference. The same
  `ProjectIcon` renders in rows (including Tasks table Project cells), breadcrumbs, project pickers, task properties
  and tabs. Disclosure slots retain their width on empty projects and sibling
  tasks so glyphs and titles stay aligned.
- **A subject's Tasks link opens the central Tasks page**, scoped through
  `?subject=<id>`. `/subjects/:subjectId/projects` and
  `/subjects/:subjectId/tasks` redirect there outside `SubjectLayout`.
- **Rename has two doors** — `ProjectMenu`'s dialog (a list row is a `Link`)
  and the Overview title's in-place edit — both through `useProjectActions`.
- **The timeline** packs overlapping bars with `packLanes`
  (`app/src/lib/planning/lanes.ts`), generic over how a span is measured. Range and axis geometry follow the calendar day rather than each
  minute; row lane layouts are cached by their placed items, while the current
  time line, elapsed wash and overdue colours still refresh each minute.

## Cards drag on pointer events and settle before swapping

Task boards drag with `useCardDrag` on the shared
`usePointerDrag` gesture, not HTML5 drag-and-drop: in WebKit a text selection
starting on a card's `<span>` pre-empts the element drag. The WebKit
rules are in [ui.md](./ui.md#gotchas) — never cancel `pointerdown` (it kills the
click into the task), cancel `pointermove` instead.

Holding a card near a column's top or bottom scrolls that column, and near the
board's left or right edge scrolls the board (`edgeScroll`); targeting follows
each column's own scroll, and a drop after a scroll glides to where its slot now
sits on screen.

**A drop is not the end of the move.** The new order arrives from a SQLite
re-read a moment later, so releasing opens a **settle** phase: the card glides
to its gap, the view keeps drawing the list it had at release
(`useSettledList`), and the two swap only when the glide has run *and* the new
list (`settleOn`) has arrived. A drop handler must report whether it wrote;
a refused drop springs back instead of waiting for an order that never comes.

**A card is fixed-size and the whole of it opens the task.** `CardTitle`
wraps unbreakable tokens (`break-words` in a `min-w-0` child), clamps to three
lines, and offers **Show more** only when a `ResizeObserver` measures the
clamp hiding something. The card is a plain `<article>` that navigates on
click, not an anchor or button, because it contains controls; it carries
`data-tab-href` for ⌘-click, and the toggle carries `data-tab-skip`.

## The universal view

`/tasks` shows every task, filed or not, as a table or a five-column board
(`app/src/pages/work/TasksPage.tsx`), beside `TasksNav`. What it shows is three
independent layers, all predicates and orderings over one `getAllTasks`.

- **Tag and subject scope are URL state** —
  `/tasks?tag=<id>&subject=<id|personal>` (`taskViews.ts`). They compose, and
  nav links keep the subject; an unknown value, or a tag id missing from the
  registry, means none. They are real links so ⌘-click and restored tabs carry
  the scope. The nav's All tasks row clears the tag and is lit while none is
  picked; off `/tasks` nothing is selected.
- **Search and Filter narrow further.** Search matches title, project name and
  tag names. Filter (`TaskFilters.tsx`) is a `PropertyMenu` of fields: Status,
  Tags, Project, Subject, Due and Archived projects (`filterRules.ts`); a
  project's Tasks tab offers only Status (its own board's columns), Tags and
  Due. Picking a field swaps the same popover to its values, and Esc or the
  "All filters" line goes back. Typing in the field list also finds values
  ("todo", a tag's or project's name, a subject's code or name), hinted with
  their field, and picking one applies it at once. Status, Tags and Project
  are multi-select; Subject, Due and Archived projects take one value.
  Project lists only projects with matching tasks (archived ones folded, and
  picking one shows archived projects' tasks), No project only when it has
  any; Subject lists Personal and each subject by code, past terms folded.
  Due offers Overdue, Today, This week, Undated and Custom range…, which swaps
  the list for From and To day pills — either end optional, the To day
  counted whole, a To before the From swapped, an undated task never
  matching; a typed day ("fri", "12/12") offers On, On or before and On or
  after it. Values show task counts (`filterCounts.ts`) against search, nav,
  completion and the other fields, never their own; a subject's count also
  ignores Project, since choosing a subject clears the projects. Archived
  projects' tasks start hidden.
- **Applied filters are sentence chips** under the toolbar
  (`[icon] Field | operator | values | ×`, then Clear; `filterFields.ts`
  words them). The operator reads `is` for one value and `is any of` for
  several; a click switches Status and Project to `is not` / `is none of`,
  and Tags cycle `include any of` → `all of` → `none of` (one tag reads
  `include` / `exclude`). Subject, Due (`is`, or `is between`, `is on or
  after`, `is on or before` a range) and Archived projects' operators are
  plain text. The values open that field's values to change them; past two
  they read as a count ("3 tags"). × removes one filter and Clear all of
  them. The row wraps on a narrow pane. The Filter pill counts the chips.
  Subject is kept in the URL (`?subject=`, `subjectOfParam` /
  `withSubjectParam`), so a subject page's link lands filtered; other
  filters are local to the page. A subject change clears the projects,
  including navigation from another subject. The page holds which toolbar
  menu is open (`useToolbarMenus`), so the list's F and ⇧V open Filter and
  Display; while the table is shown the pills draw those keys as `KeyCap`s
  (`ToolbarKey`, gone from a toolbar under 30rem). The Projects list's pills
  draw none: no key opens them there. There is no ⌘F cap in the search
  field, because ⌘F is the pane's find (`lib/menu/find.ts`), not this field.
- **Display shapes the result** (`components/projects/display/`): view,
  grouping, Show empty groups, subtasks (Nested or Flat), sort, show completed
  and which task properties show, in what order — one JSON object under
  `oculus-tasks-display-v3`, validated field by field on read, so a property
  added later starts hidden and an unknown stored one is dropped. The default
  groups by Status with subtasks Nested, sorts by due date ascending and hides
  finished tasks; a stored object overrides every default, so changing one
  means bumping the key. Grouping, empty groups and subtasks are table-only;
  properties control table columns and board card metadata, including tags
  and dates. Name is always first and cannot be hidden. A column header sets
  the same sort, so there is one source of truth. Display's footer resets its
  saved choices.
- **The table is in bands** (`groupTasks` in `taskGroups.ts`), each a 34px
  sticky `TableGroup`: a caret, the group's mark (`TaskGroupMark`), the name in
  the display font, a count pill and a `+`. Groupings:
  - **Status** bands by the universal five (`universalColumnOf`), so tasks
    from different boards share them; a project's Tasks tab uses its own
    board's columns. The work furthest along comes first: active columns from
    the board's last to its first, then the backlog, then done and canceled
    (`statusBandOrder`). Done and Canceled start folded.
  - **Project** (No project first, then by name), **Subject** (the subjects
    list's order, then Personal, then No project; a task's subject is its
    project's), **Tag** (a task under each of its tags, No tag last), **Due
    date** (Overdue, Today, This week, Later, Earlier, No date: `dueBucket`)
    and None, which draws no band.
  - **Show empty groups** keeps every band the grouping can have: each column,
    live project and No project, current subject, tag and date bucket. A
    project's tab keeps only its own project's band and no subject bands.
  - **`+`** adds a task with the band's value through an `InlineAdd` field at
    the top of the band (`GroupPreset`): the column, the project (No project
    unfiles), the tag, or a date inside the bucket at 23:59 (`bucketDue`). A
    task has no subject of its own, so Subject bands have none; nor do Earlier
    and This week on the week's last day, which have no date to give.
  - A band's fold persists against its default, as keys under
    `oculus-tasks-bands` (`oculus-project-tasks-bands` in a project's tab).
- **Nested, a subtask sits under its parent in its own group**
  (`listEntries` in `taskTree.ts`), indented on a tree connector. Where the
  parent is not in that group, or is filtered out, it is repeated above as a
  context row: the same row at 45% opacity with its property cells empty,
  not counted, still a link to the parent. A parent's own row carries only
  the children that share its group and sits where it sorts; a context row
  sits where its first child does. A subtask whose parent is missing
  altogether stands alone. Flat lists every task as its own row. The
  progress ring after the name (`SubtaskProgressIndicator.tsx`) counts every
  child, including those hidden by filters or completion, and folds the
  children nested under it.

- **It does not use `projectsStore`**, which holds one open project.
  `useTaskList` reads `getAllTasks` plus the project list (a column id means
  nothing without its board) and reloads on `PROJECTS_UPDATED_EVENT`.
  `getUnfiledTasks` resolves an unfiled task's page. Project pages use the
  same hook with a project id (`getTasks`), so each pane owns its task list
  and a response for an earlier scope cannot replace the current one.
- **Its columns are `DEFAULT_COLUMNS`** (Planning / Todo / In progress / Done / Canceled),
  aliased as `UNIVERSAL_COLUMNS`. Both `done` and `canceled` columns stamp
  `done_at` (`isClosedKind` / `is_closed_kind`), so finished and canceled tasks
  leave the calendar and follow Show completed.
  - `universalColumnOf` places a card **id first, kind second**: its own
    column if that is a default id, else the kind's home (`active` → In
    progress); a column missing from its board falls to Planning.
  - `columnForUniversal` maps a drop onto column X to the task's own board:
    the column with id X, else the first of X's kind, else nothing. A drop
    resolving to the current column writes nothing.
- **A column's look is its variant** (`columnVariant.ts`: backlog, todo, doing,
  done, canceled): backlog, done and canceled by kind, a default `todo` / `doing` id by id, any
  other active column by rank (the last is in flight, earlier ones queued).
  `TaskGlyph` (dashed circle, empty, half-filled brand, check, cross; also the Status
  picker's row glyph) and `StatusPill`'s tint both read it, so they cannot disagree.
- **Status, tags and project are picked from a `PropertyMenu`**
  ([ui.md](./ui.md#a-property-is-picked-from-a-propertymenu)) wherever they are
  edited. Each picker exports the function that builds its rows and passes
  `open`, `onOpenChange`, `anchor`, `side` and `align` through, so a key or
  another trigger can open the same list.
  - **Status** (`StatusPill`, `statusItems`, key `S`): the task's own board's
    columns, numbered, by variant glyph. Every choice writes through
    `moveTask` on that board.
  - **Tags** (`TagPicker`, `tagItems`, key `L`): every tag with its dot and,
    while the menu is open, how many tasks carry it (`useTagCounts` over
    `getTagTaskCounts`, effective tags, subtasks included); checkboxes, and
    `Create "…"` when no tag has that name, a failure said inside the menu.
  - **Project** (`ProjectPicker`, `projectItems`, key `⇧P`): No project, then
    the live projects of the current project's subject, the other subjects'
    under their codes, Personal, and Archived folded. A project matches its
    subject's code and name (names load while the menu is open); an
    `undefined` value checks nothing, for tasks in different projects. New
    task's **In** row opens the same picker.
- **No project is a value of the project filter**, and filtering is a predicate
  over one `getAllTasks`, not a query per question.
  - The status set decides which columns the board draws (with `is not`, the ones left out); clearing its last pick restores all columns.
  - Due compares through `sqliteUtcToMs`: `due_at` is ISO from the UI and
    `YYYY-MM-DD HH:MM:SS` from the CLI, and string order differs. *This week*
    is the calendar's `startOfWeek` ([calendar.md](./calendar.md)); *Overdue*
    is unfinished and past due, the same as the red on `DueChip`.
- **The table's grid is built at run time** (`tasksColumns.ts`) and handed to
  `GridTable` as `colsStyle`, because Tailwind cannot scan class names made from
  the shown properties: two templates as custom properties that `.task-grid`
  (`app/src/styles/projects.css`) switches between by a container query. Under
  46rem of pane Project and Updated drop out, the other columns hold their
  least width and Name may shrink to nothing, so the list never scrolls
  sideways. Wide, Tags and Project are 16% of the row within their range,
  so Name grows with them, and Due is 164px, room for "Wed 30 Sep, 12:00 pm"
  whole; narrow, Due is 120px with the time gone. It has no pagination.
- **A row is 38px** (`TaskRow`): an 18px selection slot leads (its own grid
  track, the header's too, so the columns stay aligned; the Projects list's
  task rows have none), whose hit area spans the full row height from the left
  edge up to the status glyph (covering a subtask's tree connector too), then
  the status glyph is `StatusPill`'s button, then the title, which is the row's
  link stretched over it (with `data-tab-skip` on selectable rows so ⌘-click
  toggles selection rather than opening a tab), the agent mark and the progress
  ring. Tags, Project and Due are
  compact `PropertyButton`s beside the link, never inside it, opening
  `TagPicker`, `ProjectPicker` and `DatePicker`; an empty one is blank until
  hover or focus shows "+ Tag", "No project" or "Set due". A subtask's
  Project is text, since `refileTask` refuses subtasks. Due drops its clock
  time in the narrow grid (`dueLabel`'s `time: false`; the `title` keeps the
  full stamp). Updated and Created read SQLite's naive UTC through
  `sqliteUtcToMs`.
- **There is no manual order here.** `position` is a slot inside one project's
  column, so positions across projects are unrelated numbers. Rows and cards
  sort by the Display sort, whose default (due, nulls last; then project, unfiled
  first; then `position`) mirrors `UNIVERSAL_ORDER`; a same-column drag is a
  no-op, and a move to another column appends after the last card of *that
  task's own project* (`appendNeighbour`).
- **Search finds unfiled tasks** because `searchTasks` LEFT JOINs the project and
  `COALESCE`s its name — SQLite's `||` yields NULL if either side is NULL.
- **Refiling** (`refileTask` / `refile_task` / `oculus task refile`, from
  `ProjectPicker` in the table and on the task page):
  - maps the column by **kind** into the destination's first column of that
    kind, refusing a board with none — two boards share only what a column
    means;
  - carries the task's subtasks, each by its own kind; refiling a subtask
    alone is refused;
  - appends at the destination column's end, then places via `moveTask`.

## The Tasks list answers keys

The table (`TasksTable`) holds one focused row or band, as state: its root
element holds DOM focus, so the keys arrive there (`useListKeys`,
[ui.md](./ui.md#a-list-answers-single-keys)) and only while focus is in that
list. Nothing is focused when the page opens; a click on a row's blank area
or a cell focuses that row, a click on a band that band. The focus is drawn
as an inset 2px brand bar and a `surface` fill. The same table is a
project's Tasks tab, so the keys work there too.

| Key | Does |
| --- | --- |
| ↓/↑, J/K | Move through bands and rows in visual order (context parents and unfolded subtasks included), stopping at the ends; from nothing, the first row |
| ⇧↓/⇧↑, ⇧J/⇧K | Extend or adjust the selected range to the next or previous selectable row |
| ←/→ | Fold or unfold the focused band, or a parent's subtasks |
| Enter | Open the task in this pane (a band: fold or unfold it) |
| ⌘-Enter | Open the task in a new tab |
| Space | Open the task beside (`openBeside`); again on the same task closes it |
| S, L, ⇧P, ⇧D | The Status, Tags, Project, Due picker of the focused row; with a selection, the bar's picker for all of it |
| X | Select or unselect the focused row |
| C | A new task in the focused row's band (the band's `+`), else the first band's; with no bands (grouping None, or nothing listed) a new task at the top of the list |
| F, ⇧V | Open the toolbar's Filter or Display menu; closing it gives the list focus back |
| Esc | Clear the selection; with none, the focus |

- **The order is `listStops`** (`app/src/components/projects/lists/listFocus.ts`):
  each band, then while it is open its rows, a parent's subtasks only while
  unfolded. The focus is remembered as a stop and its task, so a row whose
  status moves it to another band keeps the focus there, and one folded away
  hands it to its band.
- **A key's move scrolls the focused stop into view** within the list's own
  scroller (`revealInScroller`, clear of the band stuck over the rows); a
  click's does not.
- **A picker opened by key sits by its cell** (the status glyph, the Due
  cell); a column hidden by Display or by the narrow grid places it by the
  row. When it closes the list takes focus back at once, so the next key is
  not lost in the picker fading out. An edit that moves the row to another
  band (its tag unticked under Tag grouping) takes the open picker with it;
  a task that leaves the list closes it.
- **A context parent takes Enter, Space and X** (and can be selected by click,
  ⌘-click or ⇧-click like any other row); a subtask's ⇧P does nothing,
  since its project is its parent's.
- **Space keeps the list focused**: the side panel takes focus as it opens,
  and the table hands it back. `openTask.ts` is loaded on first use because
  the shell's stores touch `window` as they load.

## Selection and the bar

Rows of the Tasks list (and a project's Tasks tab, the same table) can be
selected and edited together. The selection is a set of task ids in
`TasksTable` (`lists/selection.ts`), so a task drawn under two tag bands is
selected in both; a task the filters, search or scope stop listing drops out
of it, the rest stay. On a main pane, `TasksTable` publishes the selected ids
and titles to `dockStore` for the chat dock and clears them on unmount.

- **Selecting**: the row's checkbox shows on hover or while it is focused and
  stays, filled, while it is selected, with a full-height hit zone across the
  left gutter up to the status glyph so clicks around the left edge select
  instead of opening the task; a selected row is `brand` at 13%, and its tag
  chips gain a ring in their own colour, since an indigo chip's tint is that
  tint in the light theme. Clicking the left zone, ⌘-clicking (Ctrl elsewhere)
  anywhere on the row, and X on the focused row toggle the row and anchor the
  range there; ⇧-clicking anywhere on the row (or ⇧↓/⇧↑, ⇧J/⇧K) selects the
  contiguous range of visible selectable rows from the anchor while preserving
  earlier disjoint picks. Both modifiers open nothing and pick nothing;
  ⌘-Enter and the right-click menu still open a task in a new tab. Context
  parent rows are selectable the same way (their checkbox sits at 70% opacity
  to match the faded row), and selecting one keeps it in the selection across
  every copy of that task. There is no select-all or drag. Esc clears the
  selection before the focus; so does the bar's ×.
- **The bar** (`SelectionBar`): while anything is selected a 44px pill floats
  at the bottom centre of the list's own pane, `3 selected ×`, then Status,
  Tags, Project and Due as compact `PropertyButton`s opening their pickers
  above it (footer "↵ set for 3 tasks"), then `···` with Delete. It springs in
  and out with `popup-motion`; the list keeps 84px under its last row while it
  shows (64px otherwise, clear of the closed dock pill; `ProjectsIndexTable`
  keeps 64px too). Under 64rem of pane (`@container/dockpane`) the bar adds
  68px of right padding so it re-centres clear of the round dock button. Under
  40rem of pane its key caps go, under 34rem its labels.
- **What a pick writes** is decided in `lists/bulkEdit.ts`, task by task
  through the same store calls as a row's cells (`useTaskActions`' bulk half),
  in one `batchProjectsUpdates`, and the selection stays:
  - **Status** lists the selection's board when every task is on one, else
    the universal five, each task resolving the pick on its own board by
    `columnForUniversal`; a task whose board has no column of that kind is
    skipped. Several tasks into one column stack in the order selected.
  - **Tags**: a tag every task has is checked, one only some have is a dash;
    a toggle adds it to all or removes it from all, and Create adds the new
    tag to all.
  - **Project** skips sub-tasks (they live in their parent's project) and is
    disabled for a selection of only sub-tasks.
  - **Due** skips a task whose start is on or after the date.
  - The tasks skipped are said on a line inside the bar ("2 tasks have no
    such column"), and so is a failed write, with its reason; never a toast.
- **Delete** asks once (`DeleteTasksDialog` on `ConfirmDialog`), naming the
  count and, when any has some, that sub-tasks go with their parents; then
  the selection clears.
- **A right-click on a row** opens `TaskRowMenu`: Open, Open beside, Open in
  new tab, then Status…, Tags…, Project…, Due date… (the same pickers, placed
  by the row) and Delete…. On a row that is part of the selection it acts on
  the whole selection, without the Open items; on any other row it acts on
  that row alone and leaves the selection as it was. An unselected context
  parent gets only the Open items; a selected one opens the selection menu.
  There is no Copy link: the app has no link to a task
  that works outside it.

## The chat dock

Every page of the Tasks section has a chat dock at the pane's bottom right
(`PageChatDock`), mounted by `TasksLayout` over the page column (a `relative`
`@container/dockpane`), so it keeps its thread and its place as the pane moves
between the list, a project and a task, and never covers the nav column or
another pane. Only a tab's main pane has one; a task opened beside has none.

- **Closed** (`DockPill`): a 44px pill 16px in from the corner (12px under
  46rem), the Chat glyph, "Ask about your tasks" and a `⌘J` key cap, on
  `popover` with a hairline border and `shadow-lg`. With rows selected it reads
  "Ask about 3 tasks" with a filled `brand` glyph and a `brand/50` border. It
  turns into a 44px round button under 46rem of pane, or under 64rem while rows
  are selected — carrying the count as a `brand` corner badge so the pill and
  `SelectionBar` never meet. It stays at the corner wherever the panel was
  left. While a card waits in its thread, the glyph carries a brand dot and
  the tooltip reads "A card is waiting in the chat".
- **Open** (`DockPanel`): a `FloatingFrame`
  ([ui.md](./ui.md#a-floating-panel-moves-and-resizes-inside-its-pane)) at
  `z-30`. Its header is the thread title with a caret, which opens the
  switcher (`DockThreadMenu`: New chat, then the threads the dock started,
  newest first), under it the muted `Sees …` line (`dockSeesLine`: "Sees All
  tasks", "Sees All tasks · 3 selected", "Sees <task title>"), then Open in
  Chat and Minimise. Its body is the chat `Timeline` in its own scroller with
  `JumpToLatest`; an empty thread shows the agent's mark and "It moves, tags
  and plans tasks as cards you apply." Its foot is Chat's `Composer` in
  `compact`, whose placeholder follows the selection or page ("Ask about the 3
  selected tasks", "Ask about your tasks", "Reply…"), sending through
  `useThreadActions` as the Overview's ask bar does, so the model and level
  are the composer's and every CLI works. A refused first send gives the
  words back with the reason under the box.
- **Context sent per message.** Each Tasks-section page publishes its active
  scope (`useDockPage`), and `TasksTable` publishes selected task ids and
  titles, per main pane in `dockStore`. At send time `buildDockContext`
  (`app/src/lib/planning/dockContext.ts`) formats the page, scope, applied
  filters in their chip wording (`filterFields.ts`), search text and selected
  ids with titles into `SendOptions.context`, appended to the prompt and never
  stored on the user row ([harness.md](./harness.md#a-notebook-the-student-has-open-rides-the-prompt)).
  Tasks are named by id and title only; `AGENTS.template.md` tells the agent
  that "these" means the selection, to inspect full fields with `oculus task`,
  and to propose writes through cards.
- **The thread** is a real Chat thread. A send with none starts one filed
  under the page's `?subject=` or the open project or task's subject when
  present, else general. The
  dock stays on it for the session (`dockStore.threadId`, one for every
  pane) and keeps the ids it started, newest first, at most 12, in
  `oculus-tasks-dock-threads`. Opening the panel or the switcher reads them
  back by id and drops any deleted since, leaving a deleted open thread for
  a new chat.
- **The box**: the panel opens at the pane's bottom right, 380px wide (16px
  in, 12px under 46rem of pane), from 2px under the page's toolbar to 16px
  above the pane's foot (`defaultDockBox`), rising to 72px above the foot while
  `SelectionBar` shows (`hasBar` in `dockBounds`). The toolbar is whatever marks
  itself `data-dock-top` (`TaskToolbar`; a page without one uses its 48px
  header); no box rises above it. It moves by its header and resizes from
  any edge or corner, to no less than 320 × 260, and is saved once, when a
  drag ends, for the whole section in `oculus-tasks-dock-box`. A
  double-click on the header returns it to the default. A pane that shrinks
  (a task opened beside, page zoom up) or gains a selection bar draws the saved
  box squeezed inside it (`drawnDockBox`) and saves nothing, so the panel is
  back where it was when the pane grows or the selection clears. `useDockPane`
  reads the pane in layout pixels and the mark's rectangle divided by the page
  zoom, and watches the pane, the marks and the page that arrives after a
  navigation.
- **Open, minimise, ⌘J.** Which panes have their panel open is per pane
  (`dockStore.open`). The pill or ⌘J opens it and its box takes the
  keyboard, only then: a panel that mounts on its own never takes focus.
  ⌘J is a menu item (`menu-page-chat`) that acts only for the pane in front
  (`activePane()`): it opens a closed panel, gives an open one the keyboard,
  or minimises the one that has it. Minimise hands focus back to where it
  was when the panel opened, else to the element marked `data-dock-return`
  (the Tasks table), so the list's single keys work at once. Typing in the
  panel never reaches the list: its keys are bound on the list's own
  element, which the dock is outside.
- **Leaving the section** minimises the dock (it unmounts with
  `TasksLayout`). A run in progress goes on, and its reply is in the panel
  on return.
- **Cards in the panel** are Chat's proposal cards; the panel's width draws
  them in their compact form
  ([ui.md](./ui.md#a-narrow-card-draws-each-change-on-one-line)).

### Marks on the rows

A row whose task a card in the dock's thread would change carries a mark
(`PendingMark`), so the plan shows on the list before Apply. Only the dock's
thread counts (`dockStore.threadId`): a card waiting in any other chat marks
nothing. `pendingChange` reads the proposal store, the live draft of a
pending card, so unticking a row in the card clears its mark at once.

- **Where:** an 18px pill right after the title in the table (`TaskRow`), by
  the title because the panel can cover Due; at a board card's foot
  (`TaskCard`). The title truncates first: the pill shrinks only once the
  title is gone, and then clips.
- **Waiting** (`pending`): a dashed `brand/55` border in `brand` text, an
  arrow and what the card would do, "→ 16 Dec · +Assignment": the new due
  date as the list words it, the new status's column name, tags added, tags
  removed struck, and any other field by its card name ("Title"). A
  `DeleteTasks` row reads "Delete" in `destructive`; `NewTasks` subtasks under
  an existing task read "+2 subtasks" on that task. New top-level tasks,
  project, tag and event cards mark nothing: they have no row in the list.
  The tooltip reads "Waiting for you to apply it in the chat".
- **Changed since:** a waiting change whose `from` no longer matches the
  task the list holds (title, description, dates, estimate, status, project,
  tags in Apply's order: tag position, then id) marks nothing, since Apply
  would refuse it.
- **Applied** (`created`): the pill turns solid (`brand-muted`) with a check,
  "✓ 16 Dec", while the task holds the card's `to` (or its `from` until the
  list reloads), until the next send in the thread (it starts a turn,
  `useSettleOnSend`) or a minimise (`settleMarks`). The dock records each
  settled card with the `updated_at` it was applied at
  (`dockStore.settled`), so a card applied again after Undo marks again.
  Undo leaves it `undone`, which marks nothing.
- The marks stay while the panel is minimised: the proposal store keeps the
  cards the timeline opened. A fresh launch starts with no dock thread, so
  no marks until the panel shows one.

## Task views share their cards, rows and display controls

`TasksView` selects `TasksBoard` or `TasksTable` for both the universal page and
project Tasks tabs. `TaskCard` draws every board card, including its lifted
copy; `BoardView` owns the columns and drag chrome. A project's scope supplies
its columns and task creation callback. Cross-project boards resolve default
columns back to the task's own board. Both use the Display sort, so a drag
within the current column writes nothing; a cross-column drop appends on the
task's own board. Tables use the same inline status, tag and project editors.
Progress always counts the unfiltered subtasks. The timeline uses the same
project search and filters and shares the subtask disclosure control in
`app/src/components/projects/tasks/TaskMarks.tsx`.

Project and task patches bind values through `app/src/lib/planning/sqlPatch.ts`.
`undefined` leaves a field alone, `null` clears it, and an empty patch neither
updates timestamps nor announces a write. Domain validation and refresh events
remain in `app/src/lib/planning/projects/`.

## Gotchas

- A table rebuild with a self-referencing FK must reference the *new* table, or `DROP TABLE` cascade-empties the copy — see `UNFILED_TASKS_SQL`.
- Only `moveTask` / `move_task` writes `column_id`, `position` or `done_at`; any other writer lets the calendar show finished tasks.
- Never add `column_id` to `getTasks`' ORDER BY; it sorts columns alphabetically.
- Never make `event_id` a foreign key; every sync would clear every pin.
- Never compare `due_at` strings; the UI's ISO `T` and the CLI's space sort differently.
- `toISOString().slice(0, 16)` renders UTC into a local field and shifts the date.
- A card's `pointerdown` must not be cancelled, or no card opens its task.
- Never order across projects by `position`; the numbers are per-column.
- Keep the harness hook matching command text (`oculus project|task|tag`), not tool kind, or chained `cd … && oculus task` writes never refresh the board.
- Store a tag's colour as a palette key, never a hex value; both writers refuse an unknown key.
- Never nest a removable `TagChip` (it renders a button) inside a button or a row that is one.
- Never build the universal table's grid from class names assembled at run time; pass `colsStyle`.
