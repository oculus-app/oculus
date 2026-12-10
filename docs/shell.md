# Shell, tabs and the side panel

The shell around every page: a strip of tabs, a router per pane, a side panel
beside each tab's page, every window shortcut, ⌘F, and search.

## Where

| Piece | Location |
| --- | --- |
| Route table | `app/src/routes.tsx` |
| Shell: sidebar rail, tab strip, floating card, zoom | `app/src/layouts/AppLayout.tsx`, `app/src/lib/ui/pageZoom.ts`, `app/src/components/sidebar/`, `app/src/components/tabs/TopTabBar.tsx` |
| Tabs, side panels, per-pane routers, titles from paths | `app/src/stores/shell/tabStore.ts`, `app/src/lib/shell/sideStack.ts`, `app/src/components/tabs/TabPane.tsx`, `app/src/components/tabs/SidePanelHeader.tsx`, `app/src/components/tabs/PaneHeader.tsx`, `app/src/lib/shell/tabRouters.ts`, `app/src/components/tabs/tabInfo.tsx` |
| Windows startup size in the monitor work area | `app/src-tauri/src/shell/window.rs` |
| Window shortcuts (all menu items), platform labels, Windows caption controls | `app/src-tauri/src/shell/menu.rs`, `app/src/lib/platform.ts`, `app/src/components/tabs/WindowControls.tsx` |
| WebView2 window shortcut dispatch | `app/src-tauri/src/shell/menu/windows.rs` |
| ⌘-click → a new tab, app-wide | `app/src/lib/shell/newTabClicks.ts` |
| Search (⌘K and the new-tab field), the new-tab page's Recent list | `app/src/lib/search/`, `app/src/lib/search/filters.ts`, `app/src/components/search/SearchList.tsx`, `app/src/stores/shell/recentTabsStore.ts` |
| Opening beside (file rows, citations, lecture rows) and a cited spot | `app/src/lib/files/openFile.ts`, `app/src/pages/subject/files/FilePage.tsx`, `app/src/pages/tools/FilePreviewPage.tsx`, `app/src/hooks/find/useLocateHighlight.ts` |
| ⌘F: routing, find in rendered DOM, the find bar | `app/src/lib/menu/find.ts`, `app/src/hooks/find/useDomFind.ts`, `app/src/lib/menu/findText.ts`, `app/src/components/ui/search/FindBar.tsx`, `app/src/components/ui/search/PageFind.tsx`, `app/src/components/documents/editor/chrome/useEditorFind.ts` |
| Shared page navigation: responsive drawer and desktop panel | `app/src/components/ui/layout/SideNavShell.tsx`, `app/src/hooks/ui/useSideNavPanel.ts` |
| Subject page: the nav column, subject switcher and `/subjects` redirect | `app/src/layouts/SubjectLayout.tsx`, `app/src/components/subjects/SubjectNav.tsx`, `app/src/pages/start/SubjectsRedirect.tsx` |
| Drive: the section's nav column, its folder and Recent pages, the folder routes, a top-level file's page, the Files tab and the older paths both redirect | `app/src/layouts/DriveLayout.tsx`, `app/src/components/drive/nav/`, `app/src/pages/drive/`, `app/src/lib/drive/routes.ts`, `app/src/lib/drive/legacyRoutes.ts`, `app/src/lib/files/labels.ts`, `app/src/pages/subject/files/FilesPage.tsx`, `app/src/lib/drive/legacyTabs.ts` |
| Home: panels, the heading and suggestions, the student's name, the Continue query, the rhythm heatmap, the Activity chart and its pings | `app/src/pages/start/HomePage.tsx`, `app/src/components/home/`, `app/src/lib/activity/headline.ts`, `app/src/lib/activity/homeBrief.ts`, `app/src/lib/profile/name.ts`, `app/src/lib/activity/home.ts`, `app/src/lib/activity/usage/`, `app/src/lib/activity/usageContext.ts`, `app/src/hooks/backend/useActivityPing.ts` |
| Settings: the nav column, its search and section jumps | `app/src/layouts/SettingsLayout.tsx`, `app/src/components/settings/SettingsNav.tsx`, `app/src/lib/search/settings.ts` |

## Windows startup fits the monitor work area

The Windows setup sizes and positions the main window inside its current
monitor's work area before browser initialization. It uses physical pixels,
accounts for the outer frame, and leaves the taskbar visible at high DPI.
When the monitor has less logical space than the configured minimum, that
minimum is capped to the available space. Displays large enough for the
configured size keep it.

## Each pane has its own router, and the path is its only state

`app/src/routes.tsx` is the route table, and each **pane** — a tab's main page,
or an item in its side panel — builds its own memory router over it
(`app/src/components/tabs/TabPane.tsx`). Routers live in a registry keyed by
pane id (`app/src/lib/shell/tabRouters.ts`) and outlive the mount, so a side panel
item sent to the back keeps its history. Paths are available synchronously for
matching and ⌘-click; page modules load through route `lazy` only when
visited, except Home, `/new` and the `/subjects` redirect, which are in the
startup bundle. A pane opening on any other page shows `LoadingFill` while its
module loads.
`TabPane` is memoised: a path change keeps unrelated tab objects stable, so
those panes skip shell-driven renders. Display clocks pause in inactive panes
and refresh when the pane returns; downloads and agent jobs continue globally.
The shell sits above all of them and navigates through `navigateActive` /
`goInActiveTab` in `app/src/lib/shell/tabRouters.ts`, which resolve to the focused
pane and hold the departure rules: keep a browser tab pinned to its page, ask
before leaving a playing lecture.

- **A tab is titled from its path alone** (`tabInfo`, shared with Recent), so a
  title not in the path rides in the query — `?n=` from `projectHref` /
  `taskHref`, `?t=` on `/lecture` — and a page re-`navigate`s to its own href
  (`replace: true`) after a rename.
- **`/chat` carries the thread, not just its name**: `?t=<id>&n=<title>`
  (`chatHref`). Every tab has its own router, so two Chat tabs hold two threads
  and a restored tab or Recent row reopens its own; `?d=<id>` is a new chat
  not yet sent, and a bare `/chat` opens one ([harness.md](./harness.md#each-chat-tab-owns-its-conversation-in-its-route)).
- **`/projects` and `/tasks` are one section**, under `TasksLayout`
  (`app/src/layouts/TasksLayout.tsx`): one nav column whose rows *navigate*
  because crumbs, ⌘-click, restored tabs and `tabInfo` all key off the path.
  The rail's Tasks item opens `/tasks` and `RailItem`'s `match` lights it on
  `/projects*` too. A project is top-level because it may have no subject; a
  filed task sits under its project, an unfiled one at `/tasks/:taskId`, so
  `tabInfo` tests the task route first. Filed task tabs inherit their project's
  icon and colour; unfiled task tabs use a checkbox. The model is [projects.md](./projects.md).
  The Projects breadcrumb uses the same Kanban icon as its tab and search entry.
- **`SubjectLayout` resolves the subject once** and hands it down as outlet
  context; tab pages must not re-fetch it. Its nav column
  (`app/src/components/subjects/SubjectNav.tsx`) holds the icon picker, the
  code as a switcher to another subject, a search over the subject, and a row
  per tab; above the tab a header row, shaped like Chat's, holds the column's
  toggle, the subject crumb and the tab's name (`subjectTabLabel`). Tab rows and switcher rows carry the never-opened count
  (`newFilesStore`, synced files inside `Course/` only): a tab that lists one
  kind counts that kind, Files counts all of them, and a switcher row's is the
  subject's total. A switch
  navigates the pane's router to the same top-level tab of the other subject;
  anything deeper lands on that tab's default.
- **Files is Drive's folder browser rooted at the subject**
  (`FilesPage`, [frontend.md](./frontend.md#drive-is-one-folder-browser-over-the-disk)):
  `files/*`, whose splat is the folder inside the subject, each segment
  URL-encoded (`filesFolderHref` in `app/src/lib/drive/routes.ts`); the
  subject's folder is `subjectRel(code)`, the mirror of Rust's `course_rel`.
  The browser draws the tab's header row (the column's toggle, then the trail
  from Files), so `SubjectLayout` leaves its own out on that tab and hands the
  panel down through `useSubjectPanel`, a context, since the outlet carries
  the subject. The context is its own file (`app/src/layouts/subjectPanel.ts`)
  with no app imports at runtime, so a dev edit elsewhere never leaves a page
  with a second copy of it ([development.md](./development.md#gotchas)).
  Older paths that saved tabs and Recent may carry are replaced
  once the page loads (`resolveLegacyTab`): `files/downloads` by Course ▸ Files,
  `files/media` by Course ▸ Media (Course when there is none), `files/uploads`,
  `files/drive`, `files/documents`, `files/canvases` and `files/notebooks` by
  the subject's root, and `/subjects/<id>/downloads` and `/uploads` go
  through those. A student's folder by one of those names, in that exact case,
  is theirs and stays. Lessons
  (`app/src/pages/subject/content/LessonsPage.tsx`) lists only the lesson
  indexes, `Course/Lessons/<id>-<slug>.md` (`isLessonDoc` in `app/src/lib/ed/lessons.ts`),
  under their Ed modules in Ed's order; a row is the lesson type's glyph, the
  title, the due date and the slides completed (`3/8`, a tick when all are).
  A row opens the lesson full page in its own pane, not beside the list,
  since the lesson view brings its own slide sidebar.
  Files without front matter sit in a last Other group, newest first. A
  lesson's slides, PDFs and challenge files share the category but sit in its
  folder: they open from the lesson view ([viewers.md](./viewers.md#an-ed-lesson-opens-as-its-slides))
  or its links, PDFs and challenge files open and title like any synced file
  (`isLessonAsset` in `app/src/lib/files/fileTypes.ts`), and none counts toward
  the tab's never-opened count.
- **A subject's Overview** (`app/src/pages/subject/content/OverviewPage.tsx`,
  its parts in `overview/`) is the subject's week, read from
  `useSubjectOverview` ([frontend.md](./frontend.md#the-subject-overview-derives-activity-from-source-dates)).
  Under the subject's name, with a Review pill while revision is due there,
  a warning says "You're N lectures behind" with Catch up (the oldest one,
  beside the page) only while that is true, never inside a week. The week
  strip (`WeekStrip`) is every week of the
  [term](./calendar.md#teaching-weeks-are-shared-across-a-term): numbered
  teaching weeks with a thin bar of lectures watched, wider dashed Breaks,
  then +1 to +3 after a hairline. The current week is in the brand colour
  and the selected one is filled; a click or the arrow keys pick the week
  below, for this visit only. Week 1 holds everything dated before the strip
  and +3 everything after it, so their range reads "Until …" and "From …"
  and their rows carry dates, not weekdays.
  Under it, Coming up, the next deadlines as "Fri · 4 days"; then the week's
  activity (new and updated files, recordings, announcements, Ed replies) as
  a `ListCard` with a badge, the day and a brand dot for what is new since
  the last visit, recordings outside the timetable greyed. A side column holds Events, past ones grey, and Yours, what the
  student made that week; it sits beside the lists from a 42rem pane (a
  container query, so split panes and page zoom count) and under them below
  that. Rows open as the subject's tabs open the same things: files through
  `openFileSmart`, lectures beside the page, Canvas links in the browser,
  chats and tasks in the pane. An empty week is one muted line. Only the
  first load shows skeletons; reloads keep the rows. A subject with nothing
  synced shows the Sync prompt instead. The ask bar docks at the bottom of
  the page's own column (`AskDock`), which is Chat's 760px so the bar and
  the content share one width with the composer it warps into. The bar
  starts a Chat thread filed under the subject and warps this pane into it
  ([harness.md](./harness.md#the-subject-overviews-ask-bar-starts-a-thread)).
- **`/subjects` is a redirect, not a page** (`SubjectsRedirect`): it replaces
  itself with the Overview of the last subject `SubjectLayout` resolved
  (`localStorage`, `oculus-last-subject`), else the first current subject,
  else the first past one. A remembered id missing from the list is skipped,
  so a stale-id bounce from `SubjectLayout` cannot loop. It renders only with
  no subjects synced, as an empty view pointing at Sync. Every other way to a
  subject is the switcher, ⌘K or a crumb.
- **`/subjects/:id/file` and `/subjects/:id/lecture` sit outside
  `SubjectLayout`** so a document takes the whole card; `SubjectTrail` gives
  them a trail back, as buttons with `data-tab-href` rather than `Link`s so a
  click goes through `navigateActive`. A file's trail is its folders: the
  subject, Files, then each folder it sits in, each opening that folder in
  the Files tab.
- **`/drive` is the data folder** (`DriveLayout`): a nav column with
  My Drive (`/drive`, the top level), Recent (`/drive/.recent`) and the
  folder tree (`DriveTree`: Subjects, which opens to the current subjects and
  the rest folded under Past subjects, then the student's own top-level
  folders) beside the browser (`DriveFolderPage`). The splat is the
  data-dir-relative folder, each segment URL-encoded (`driveFolderHref`):
  `/drive/courses` is Subjects, `/drive/courses/<code>/Course/Files` a
  subject's synced files, `/drive/Videos` a folder of the student's. Drive's
  own pages are dot-names, which no folder it shows can take. A route saved
  when the splat was the path under `courses/` (`/drive/<code>/…`, and
  `/drive/recent`) is replaced once the page loads
  (`resolveLegacyDriveRoute`), unless a folder by that name exists.
  **Recent** (`DriveRecentPage`) is a `GridTable` of the files opened
  in the last 30 days and the student's own files made or changed then,
  across subjects and the top level, newest first (`getRecentDriveFiles` in
  `app/src/lib/db/recency.ts`): name with its new dot, subject (My Drive for
  a top-level file) and folder,
  "Opened" or "Changed" and when, size; a row opens as Drive opens a file.
  Synced changes are left out, since a sync rewrites too many rows. A Drive
  tab is titled by its folder (Subjects with the rail's book, a subject's by
  its code and icon).
- **The Drive picker is a shell dialog.** `DrivePickerHost` is mounted once
  in `AppLayout`, beside the other dialogs raised from several places, and
  answers `pickDriveFolder` from any pane, side panel or dialog: Drive's
  Move to… and Copy to my files…, the browser's Save dialog's Change…, and
  Studio's first Render of a Final or Small
  ([frontend.md](./frontend.md#drive-is-one-folder-browser-over-the-disk)).
  It opens above a dialog that asked for it, and closing it leaves that one
  open.
- **A top-level file's page is `/drive/.file?path=…`**, the same `FilePage`
  outside `DriveLayout`: it has no subject, so `filePagePath` gives that
  route for a row on the reserved top-level row (`TOP_LEVEL`), and
  `fileRouteSubject` reads either route back. Its trail is My Drive and its
  folders (`DriveFileTrail`), and its tab carries Drive's folder where a
  subject's file carries the subject's icon. In Recent it is its own row.

Saved tabs and Recent entries with an unknown route return to Home, and an
unknown Settings page opens Settings. A path in `app/src/lib/shell/goneRoutes.ts`
is dropped on load instead: the tab (with its side panel), side panel item,
closed tab or Recent row on it is not restored. The Files
tab's older paths are redirected (above), and ones on a file
or folder that moved follow it
([frontend.md](./frontend.md#path-keyed-state-follows-drive)).

## The sidebar is an icon rail

`app/src/components/sidebar/Sidebar.tsx` is a 52px column of icon buttons,
each named by a tooltip on its right: Search (opens ⌘K), then Home, Chat,
Calendar, Tasks, Subjects, Drive (a folder), Studio and Revision, and Sync and
Settings pinned to the foot under a short hairline. The eight sections drag into any order on `useStripReorder`'s
vertical axis, and the order is kept in `localStorage` (`railOrderStore`); a
section the stored order lacks is appended. A `RailItem` is a button with `data-tab-href` that goes
through `navigateActive`, since the sidebar sits outside every pane's router,
and it lights on its path or anything under it. Selected rail icons use
Phosphor's filled weight; idle icons use the regular outline. Background jobs show on their
item's corner: a pulsing brand dot on Chat while an agent turn runs, on Sync while
a sync runs or the index builds, a brand dot on Subjects while any subject has never-opened files
(`newFilesStore`), and a brand dot on Studio while any video renders
([studio-page.md](./studio-page.md)). ⌘B and the title bar's button collapse it to zero width.

## Page navigation overlays narrow panes

Chat, Subjects, Drive, Tasks, Studio and Settings use `SideNavShell` with
`useSideNavPanel`. Below 768 CSS pixels of the shell's own width, navigation
starts closed and opens over the page with a dismissing backdrop that dims
and blurs the page. Split panes and page zoom follow the same rule. Switching
between docked and drawer (the first measure, a hidden page shown, a resize)
snaps; only a toggle eases the width. The drawer and backdrop start below the
page's top row (`PaneHeaderRow`, tagged `data-pane-header`), as they do under
the side panel's header, so the row's nav toggle stays live and closes it.
Links, New thread, route changes, Escape, the toggle and clicking the backdrop
dismiss it; leaving the tab also resets it. The drawer has no close button of
its own, since it would cover whatever the nav puts in its top-right corner.
Hidden navigation and covered content, except that top row, are inert.
Opening focuses the drawer itself; dismissal restores the previous focus when
still visible.

The drawer's open state is local and temporary. Wide panes retain their saved
width and fold through `useResizablePanel`; narrowing or using the drawer
never changes those preferences. Resize handles are hidden in the drawer.
The header toggle and ⌘⌥B go through the same panel in both modes.

## Settings has its own nav column

`/settings` is one route with a page per nav row; `SettingsLayout` puts
`SettingsNav` beside the page, the rows grouped from `SETTINGS_PAGES`,
with the shared drawer on narrow panes. Its search reads a hand-kept list in `app/src/lib/search/settings.ts`, because the
pages are lazy and unmounted: entry titles are the on-screen text, and each
names the `Section` title it jumps to. Rename a section or row and update the
list. A jump travels as router state, and the layout scrolls the section's id
(`settingsSectionId`) into place once the page renders it. A `fullBleed` page
(the opencode page's tables) skips the layout's centred scroller and scrolls
its own rows, so a jump to it is the page's to handle: it picks the tab the
section names.

## The shell owns tabs, side panels and every window shortcut

The examples below use macOS glyphs; shared shortcuts use Ctrl on Windows.
Windows has an undecorated main window (`app/src-tauri/tauri.windows.conf.json`)
with minimize, maximize/restore and close controls in `WindowControls`. The
buttons stay outside the draggable tab region, follow native resize state,
and expose action failures beside the controls. Only the main app webview has
the window-control permissions in `app/src-tauri/capabilities/default.json`.
The Windows side-panel shortcut is Ctrl+Shift+Y; Find Previous is Ctrl+Shift+G,
while Ctrl+Shift+Z is Redo.

- **Window shortcuts are menu items** (`app/src-tauri/src/shell/menu.rs`): macOS
  gives the menu bar every ⌘-key before the app's webview sees it. They reach
  the frontend as `menu-*` events and the frontend owns what each means.
  Close Window is ⇧⌘W, and the Edit submenu must stay or ⌘C/⌘V die in every
  field.
- **Windows attaches `AcceleratorKeyPressed` to the main and browser-page
  WebView2 controllers** (`app/src-tauri/src/shell/menu/windows.rs`), because
  focused webview keys need not reach the host's menu message loop. It invokes
  the same menu handler after the callback returns, suppresses repeated presses,
  and leaves Ctrl+Alt combinations alone for AltGr. Custom Ctrl menu items show
  shortcut labels without native accelerators, so the host loop cannot consume
  them before the controller applies its policy. Browser pages keep their
  Ctrl+Z, Ctrl+A, clipboard and find keys; app tab, navigation and zoom keys
  reach the shell. Search, Address and tab or side-panel changes from a browser
  focus the main WebView2 controller before emitting their event, so DOM
  autofocus receives typing and Escape. A destination browser reclaims focus
  when placed; page reload, history and zoom retain their controller's focus.
- **A browser page gets ⌘-keys before the menu**, as in Safari, so a site's
  own ⌘Z/⌘A/⌘F (Google Docs) work; a key the page doesn't take falls through
  to the menu. The app's tab and window keys (⌘T, ⌘W, ⌘N, ⌘K, ⌘L, ⌘1–9 and
  their ⇧/⌥ variants) never go to the page. The monitor is Rust's
  (`app/src-tauri/src/shell/keys/`). WebKit never hands an unhandled key back,
  so the fall-through is ours: a script in every frame of every browser
  page reports a ⌘-keydown the page didn't cancel, and the menu gets
  the key the user just sent that page (`keys/fallback.rs`).
- **Backspace never navigates back** on macOS. WebKit's
  `BackspaceKeyNavigationEnabled` is on by default in a `WKWebView`, so a
  Backspace a page heard but didn't cancel (a circuit editor deleting a part)
  went back a page. It is off on every browser page and the app's own webview
  (`keys/backspace.rs`); Back is ⌘[ and the toolbar button.
- **Undo and Redo are menu items that emit, not the predefined ones.** The
  predefined items hand ⌘Z to WebKit's own undo stack, which a note's
  CodeMirror history never fills. While a browser page holds focus Rust sends
  it the stock `undo:` / `redo:`; otherwise `menu-undo` / `menu-redo` go to
  `routeEdit` (`app/src/lib/menu/editRouting.ts`): a note editor's history
  (`app/src/components/documents/editor/core/undoRouting.ts`, which also remembers the last focused note and acts only
  while it is visible; never in the chat composer, whose own handler steps
  its history), else `execCommand` on the focused input. `routeEdit`
  does nothing while `document.hasFocus()` is false: the app's DOM keeps its
  active element (the note) when native focus moves to a browser page.
- **⌘J (View ▸ Page Chat) is the page's chat dock.** It emits
  `menu-page-chat`, and the Tasks section's dock answers it only for the
  pane in front ([projects.md](./projects.md#the-chat-dock)); elsewhere it
  does nothing. On Windows, Ctrl+J stays with a browser page, which uses it
  for downloads.
- **Back and Forward (⌘[ / ⌘]) can be claimed.** `menu-back` / `menu-forward`
  step the pane's history unless a handler registered with `onBackForward`
  (`app/src/lib/menu/backForwardRouting.ts`) takes them first; a whiteboard
  or notebook with a selection does, to step its layer order. Like `routeEdit`, no
  handler is offered the key while `document.hasFocus()` is false.
- **Select All is a custom item too**, because WebKit's `selectAll:` with no
  field focused selects the whole window. A focused browser page gets the
  native `selectAll:`; otherwise `menu-select-all` goes to `routeSelectAll`:
  the focused control's own ⌘A (replayed as a keydown, which CodeMirror and a
  table's cell block take; a maths field's `select()`), else a focused input's
  contents, else the dialog or popover holding focus, else the target ⌘F
  would search (`currentFindTarget` in `app/src/lib/menu/find.ts`) — never the
  whole window. Within that, `selectContents` spans only its first to last
  `data-selectable` block (`ui.md`), since WebKit paints a scripted selection
  over `user-select: none` text; a page with no content selects nothing.
  A find or Select All first mounts windowed content in full
  (`app/src/lib/ui/expandable.ts`), so the chat's unmounted rows are included.
- **⌘1–⌘8 are strip positions** (a missing slot is a no-op), ⌘9 is the last
  tab, and ⇧⌘T pops `tabStore`'s `closed` stack back to the old index. A
  browser tab is remembered by URL, recorded by `TopTabBar` *before* Rust
  destroys the page. A side panel item closed on its own (`closeSide`) is on
  the same stack with the tab it sat beside: ⇧⌘T brings that tab forward and
  puts the item back in its panel, or opens it as a tab once that tab has
  gone. An empty new-tab page is never remembered.
- **⌥⌘T (Ctrl+Shift+Y on Windows) and the strip's far-right button toggle the side panel**
  (`toggleSide`). `AppTab extends PaneState`: the main pane carries the tab's
  id, and everything below a tab — router, playing lecture, Recent entry — is
  keyed by pane id. `tab.focus` (`"main"` / `"side"`) is set in the capture
  phase, so it has moved before the clicked thing reacts; `focusedPane` is
  what every shell navigation resolves through. ⌘1–9 always act on the strip.
- **⌘W closes what the keyboard is in**: the side panel's front item while
  the panel has it, as that item's × does, and otherwise the tab. ⌃Tab /
  ⌃⇧Tab are menu items that cycle the side panel's items, on the same
  condition. Both ask `keyboardSide` (`app/src/stores/shell/tabs/panes.ts`),
  not `tab.focus` alone: a click inside a native browser page never reaches
  the DOM, so with the app's document unfocused and a browser page in only
  one of the tab's two panes, that pane has the keyboard. With a browser
  page in both, `tab.focus` decides.
- **Strip tabs are fixed-width** (`TAB_W` down to `TAB_MIN_W`), and the column
  between them (`SEPARATOR_W`) always renders because the reorder maths counts it.
  `StripTab` reserves the same border and close-button inset in both states,
  so selecting a tab does not move its icon or title. The strip's scrolling
  layer stays promoted with `will-change: transform` to keep WebKit's clipping
  stable while borders and shadows change at fractional page zoom.
  Hover fills the tab itself immediately; only text, border colour and the
  close-button opacity ease. The title mask leaves room for the close button
  without a separate gradient surface over the fill.
- **The history arrows follow the focused pane's own history.** A memory
  router has no `window.history` index, so `track` in `app/src/lib/shell/tabRouters.ts`
  keeps each router's location keys and a cursor for `canBack`/`canForward`;
  on a browser tab they read Rust's snapshot (`can_back`/`can_forward`).
- **Zoom is the webview's page zoom** (`applyZoom` in
  `app/src/lib/ui/pageZoom.ts`, applied at boot by `App` and changed by
  `AppLayout`); on a browser tab ⌘=/⌘−/⌘0 zoom the page. `--app-zoom` exists for the traffic-light gap,
  whose height is `trafficLightPosition` in `app/src-tauri/tauri.conf.json` —
  tied to the strip's height and `DEFAULT_ZOOM`, so move one and re-measure all
  three.
- **⌘-click opens a new tab everywhere, and no call site knows it.**
  `app/src/lib/shell/newTabClicks.ts` is one capture-phase listener that walks up to
  an `href` or a `data-tab-href`, stops at `data-tab-skip`, and matches against
  the real route table (an agent's absolute file paths are not routes). A file
  chip is the one exception, carried by `openCitation` in
  `app/src/lib/files/openFile.ts`. Plain external links open in the in-app browser
  through a capture handler in `AppLayout`: `openLink`
  (`app/src/lib/shell/tabRouters.ts`) puts the page in the side panel, and
  ⌘-click gives it a tab of its own. The system browser only when Settings →
  Browser asks for it, or as the fallback when an in-app page fails. The
  destination tab is captured before native creation. A focused side panel
  claims the browser route in the store before its lazy module loads, so
  native snapshots cannot adopt that page again during the first load. If a
  snapshot already made a strip tab, removing it returns focus to the owning
  tab only while that stand-in is active. Every
  "Open in Canvas"/"Open in Ed" icon is the one `OpenOriginal`
  (`app/src/components/files/OpenOriginal.tsx`) and opens the same way.
  Download-only tabs, return to the opening tab, and downloads that outlive
  their tabs follow the [browser lifecycle rules](./viewers.md#downloads-wait-for-a-destination-while-their-bytes-arrive).
- **A new tab lands on `/new`**, not Home: a search field, a browser door, a
  chat door and the Recent trail.
- **Recent is a still list** (`recentTabsStore`): a visit lands only after the
  pane settles, a row is a *thing* (`recentKey` — a subject's tabs are one
  row, and Drive's pages another),
  and a listed page refreshes in place. Browser tabs, Home, `/new` and the
  `/subjects` redirect stay out.
- **Home is where a study session starts, with no state of its own.** It
  re-reads on its tab's front edge (`useHomeSection`); the calendar and the
  flashcards due are read once in `useHomeBrief` and shared. One centred
  column, top to bottom: the last completed sync and a Sync now pill at the
  right (`SyncControl`, which shows a running sync's `SyncLine` and a refused
  start's reason inline); an h1 heading led by the owl (`OculusIcon`) in
  the accent, over the date and the nearest exam within three weeks (a calendar title naming an
  exam: calendars carry no exam kind); the Ask box. Then two rows of panels,
  a wide one beside a narrow one: Pick up where you left off beside Today,
  then the study rhythm beside Ready to review. Panels are `surface` on the
  card with no border (`Panel`).
- **Home's sentences are templates, never a model call** — opening Home must
  cost nothing. `lib/activity/homeBrief.ts` writes the exam line and up to
  three suggested prompts from the calendar and the cards due: get ready for
  the next class (Learn), plan revision for the exam, practise the subject
  with the most cards due (Practice).
- **The heading reads the student's session against their habits**
  (`lib/activity/headline.ts`), from the last four weeks of `usage_hours`
  per hour (`loadUsageHours`), polled like the rhythm panel. The first rule
  that fits picks it: a first visit; the small hours ("It's a late-night
  session"); three days or more away; fifty active minutes across this hour
  and the last; an exam within two days; an hour they usually study in — on
  three in ten of their studied days, within an hour of it ("Right on time
  for your afternoon sprint"); their streak; an early start; a weekend; else
  the time of day. Each rule has a few phrasings, picked by a hash of the day
  and the rule, so the heading holds still until the day or the rule changes.
- **Home calls the student by name** (`lib/profile/name.ts`): the one they
  set in Settings → Instructions (setting `profile.name`), else the first
  word of their Canvas display name (`canvas_short_name`, `short_name` from
  `/api/v1/users/self`), asked at most once a run and kept in
  `profile.canvasName`. With neither, the sentence leaves the name out.
- **The Ask box never sends.** Its words, a suggestion's prompt, and a
  panel's "Ask about this" open a new chat holding the text, unsent, in the
  chosen tutor mode and scoped to the subject (`startChat`), as Artifacts'
  "Ask about this" does.
- **Pick up where you left off** leads with the lecture, file or chat last
  opened (`loadRecent`, the last two weeks — not the new-tab Recent trail):
  its subject, title, a lecture's recorded date, watched bar and time left,
  and its frame (`lecture_thumbnail`) once downloaded; Resume or Open, and
  Ask about it. The three before it sit in a row underneath.
- **Today** is today's calendar rows — classes, deadlines and tasks, each
  opening its `EventPopover`, titles on two lines, past ones greyed — then the first event of the next two days that have one, with a
  countdown in the header for a class starting within the hour.
- **Ready to review** is the flashcards due now per subject
  (`dueBySubject`), a bar each, each opening that subject's Review; Start
  review opens the subject with the most. Items filed under General are not
  counted, since Review has no General scope while subjects exist.
- **The study rhythm** is the current streak and the average active day over
  the last 30 days beside an 18-week heatmap of active time per day, today
  outlined until it has some; Activity opens the full chart (`ActivityCard`)
  in a dialog. Home uses its pane's width for layout: the rows stack below
  820px, the lead item's frame and the row under it fold below 640px and
  560px, and gutters shrink below 640px.
- **Activity is the last 30 days of app use**, in the rhythm panel's dialog: four stat cards from
  `usage_hours` (total active, today and the daily average, each against the
  period before, then the streak and its highest), then one bar per day under
  remembered Time · Subject · Type tabs. Time stacks active time under idle
  open time; Subject and Type stack active time from `usage_context_hours` in
  a fixed order — up to five subjects in their subject icon colours (the rest fold
  into Other subjects), or kinds folded into six groups in the chart tokens. Bars
  are solid — tints mix with the card, so gridlines stop behind them — and a
  hovered day opens a tooltip over its bar with each series' time. Narrow
  charts show fortnightly date labels; the legend scrolls with faded edges
  to keep series names readable. Rust counts the time
  ([architecture.md](./architecture.md#rust-counts-app-usage-the-frontend-only-pings));
  the frontend's part is `useActivityPing`, mounted once in `AppLayout`. A ping
  raises no event, so the rhythm panel and the chart poll every five minutes
  while their tab is in front.

## The side panel is a stack of items beside the page

Left is the tab's main page; right is its side panel (`tab.side`, pure logic in
`app/src/lib/shell/sideStack.ts`), a stack of up to `SIDE_CAP` (8) panes. The side-panel shortcut on a
panel with no items opens one on `/new`; a hidden panel reopens its existing
items with the same front item and width.

- **`openBeside` is what file rows, citations and lecture rows call**
  (`openPath`, `openKnown`, `openFileSmart`, `openCitation`, `LecturesPage`,
  Home's `ContinueCard`): it pushes onto the front tab's stack and focuses the
  panel. A plain `Link` navigates its own pane; ⌘-click opens a new tab on
  the exact same route (`addTab`).
- **A push names a thing, not a path**: an item with the same `recentKey` comes
  to the front and is navigated, so re-citing an open PDF moves to the new
  spot. The list is most recently *opened* first, and fronting an item doesn't
  reorder it, so ⌃Tab walks a stable list; past the cap the least recently
  *viewed* item goes.
- **A cited spot rides in router state** (`{ locate }`), not the URL, since
  quotes are long. `FilePage` hands it to `FileViewer`, and `FilePreviewPage`
  hands it to `FilePreview` (so a cited page of an agent's PDF lands on that
  page too); its `seq` makes re-citing the same spot jump again. A new tab
  carries it too: `addTab(path, state)` seeds the first router entry
  (`AppTab.entryState`), so ⌘-click on expand, a citation or a file chip
  keeps the cited spot. It is not stored in `oculus-tabs`.
- **The header is one row, the same on every page** (`SidePanelHeader`): a
  switcher — up to three stacked item icons, then `+N`, opening a list with a
  × per item and a "New side tab" row that pushes `/new` — a rule, where the
  front item is, then expand and × pinned at the row's end. × removes only the
  front item and shows the most recently viewed item left; removing the last
  item closes the panel. Every × here and ⌘W go through `closeSide`, so ⇧⌘T
  brings the item back.
- **The header's middle is the page's trail, and nothing else of the page.**
  A page builds its top row on `PaneHeaderRow`
  (`app/src/components/tabs/PaneHeader.tsx`) and says where it is with
  `PaneTrail` (parents and a title: subject pages, files, lectures, chat,
  Studio, Settings) or `PaneBreadcrumb` (a list of crumbs: Drive's browser and
  so a subject's Files, tasks, projects), each taking the row's nav toggle or
  way back as `lead`. In the main pane those draw in the row. In the side
  panel they portal into the header as one `Breadcrumb`
  (`app/src/components/ui/Breadcrumb.tsx`): every crumb under an icon, the
  page itself under its item's unless a parent already shows that one (a
  subject's file after the subject; a subject's own tab drops the subject
  crumb there and is its title under the subject's icon), the immediate
  parent beside it only while both fit and the rest behind a "…" popover,
  which lists them nearest first, the root last.
  The top row holds nothing but the trail
  ([ui.md](./ui.md#one-colour-two-fonts-and-a-floating-card): controls live in
  the row under it or a `PaneToolbar`, a lone icon floats in
  `PaneCornerAction`), so in the side panel the row is empty and takes no
  space, and the page's own rows follow the header as they do in the main
  pane. The trail lands in a layout effect, so a page with no trail — or one
  still on `LoadingFill` — shows as its item's icon and title.
- **Expand swaps the front item with the main page and hides the panel**
  (`expandSide`): the item gets the whole tab, and the page it replaced takes
  its place in the stack's front, so the strip toggle shows it beside and
  expanding it there swaps back. Neither page remounts, so scroll, drafts and
  a rendered PDF survive: the two panes trade routers, each with its history
  (`swapPanes`), and the store trades their paths (`swapSide`, `swapItem`).
  `TabPane` draws both as columns keyed by `pageKey`, which follows a page to
  its new pane, and places them with CSS `order` in a DOM order that never
  changes, since moving a node would reset its scroll. A main page that names
  nothing (`recentKey`: `/new`, Home) or the thing the item already shows is
  not kept, and an item on the thing the main page shows gives way to it. The
  item's lecture plays on in the main pane; the main page's stops as a hidden
  one does. ⌘-click opens the item as a new tab instead and leaves the page
  and the panel alone, as does expand beside a browser page.
- **The strip toggle hides saved pages and discards `/new` placeholders**.
  An empty stack closes the panel. Its badge counts retained hidden pages;
  toggling again restores the front item, or the most recently viewed saved
  page if the front was a placeholder. The hidden front
  page stays mounted at its split width, preserving drafts and scroll, while
  main takes the full card and receives shell navigation. Native browser
  views hide without closing their pages; a hidden lecture pauses. Hidden
  state is stored with the stack in `oculus-tabs`, and opening beside reveals it.
- **Only the front item is mounted**; the rest are a path and a router. A
  lecture sent to the back pauses; a browser item sent to the back has its
  native view taken down as it unmounts, and a removed one has its page
  closed, or `useBrowserTabs` would adopt it as a strip tab.
- **The width is per tab, and the last drag is the default**: a drag of the
  seam is stored with the tab in `oculus-tabs`, beside the items' paths, and
  becomes the strip's `sideRatio`, which every new or reopened panel takes
  (half, `SIDE_RATIO`, before any drag). A stored `split` pane restores as a
  one-item panel.
- **Nothing floats over a pane**: a native browser page shows through
  a hole the app opens, which hides anything inside `#root` drawn over the page
  ([architecture.md](./architecture.md#native-pages-show-through-holes-the-app-opens)),
  so the controls sit in the header and the focus marker on the seam.
  A chat's Thread info card is not this panel: it floats in the chat pane's
  own gutter, or becomes its corner button's popover
  ([harness.md](./harness.md#thread-info-sits-beside-the-chat)).
- **Shell navigation leaves the panel open**: the sidebar, ⌘K and crumbs go to
  the focused pane.

## ⌘F reaches one registered find

Edit ▸ Find, Find Next and Find Previous emit `menu-find*`, which `AppLayout`
hands to `routeFind` (`app/src/lib/menu/find.ts`). Every mounted find registers a
target: a PDF viewer, a browser tab, a note editor, and a DOM find over each
pane — a tab's main page and its side panel's front item alike.

- **One target answers**: of those on screen, the innermost holding focus,
  else under the pointer, else where the last pointerdown or focusin landed,
  else the focused pane's page-level target (the side panel's front item
  while the panel has focus). Focus in a dialog or popover outside every
  target (the palette) reaches none. While a native browser page holds the
  keyboard `document.hasFocus()` is false and only the last step applies; a
  browser tab is its pane's page-level target.
- **A page hands ⌘F to its one find**: when the pointer, the last click or
  the pane fallback picks a page-level target or a DOM find, and exactly one
  non-DOM target sits directly inside it (no other target in between), that
  one answers — so the pointer over a PDF page's header searches the PDF.
  Focus never hands off: a text field on a page with one editor (a task's
  title) is how the rest of that page stays searchable.
- **Every pane has a page find** (`PageFind`, mounted by `TabPane`'s `Pane`):
  a floating `FindBar` at the pane's top-right (below a row holding the side
  panel's header), outside the page's scroller, over `useDomFind`. It is what
  searches chat, rendered files, tasks, subjects and the calendar. The
  standalone side panel header sits outside its item's pane, so it is not
  searched.
- **DOM find paints with the CSS Custom Highlight API** (`find-match` /
  `find-current` in `index.css`, shared by every instance), never the DOM.
  On subject tabs the find scope is the page body, excluding the subject nav
  and header. Because WebKit does not paint custom highlights beneath
  `user-select: none`, only matched text parents briefly opt into selection;
  the range still paints just the query characters.
  Text nodes join into one string with a separator at each block boundary
  (`app/src/lib/menu/findText.ts`), so a match never crosses blocks. It skips
  `[data-find-skip]`, other targets' roots, collapsed `<details>` and
  undrawn elements; `FollowList` is marked because it is virtualised and its
  panels have their own search.
- **A DOM change under the root re-searches after 150ms**, keeping the
  current match (a live `Range`), so a streaming reply stays lit. A step
  scrolls the match into view only when it is out of view, rescaling rects
  for page zoom.
- **`FindBar` is a toolbar row or a floating card** (`variant`), with an
  optional replace row (`replace`) for editors. A note editor's bar is
  `useEditorFind` ([editor.md](./editor.md#find-and-replace-is-the-editors-own)).

## Search is one module behind two fields

`app/src/lib/search/` serves ⌘K, the new-tab field and the subject nav's
search; it returns data and
`openSearchItem` dispatches, because the palette drives the shell from outside
every router while the field drives its own pane. Titles match every typed word
in any order. **Text inside documents is lexical**: `searchPageText` over the
`pages_fts` index, one row per file, only for files the title search missed —
semantic search stays in chat ([retrieval.md](./retrieval.md)). No match is
offered as a URL or web search through `normalizeAddress`, shared with the
address bar.

**The subject nav's search is `runSearch` under an `in:` filter** for that
subject, after any of its tabs whose name matches; while the field has text the
results replace the tab rows, and Enter opens the first. A file or lecture
opens beside the page (`openBeside`), as a file row does; anything else
navigates the pane. Its field is `SideNavSearch`
(`app/src/components/ui/layout/SideNav.tsx`), shared with Settings.

`app/src/lib/search/filters.ts` owns the filter catalogue, tokens and resolution
without database or navigation effects. ⌘K takes filters: `in:<subject>` and `type:<kind>`
(a file kind is a `files.category`: notes, uploads, whiteboards and notebooks
among them). Its Go to rows include Drive and Drive's Recent. Typing
the colon turns the key into a chip with the caret inside it, and the list shows
only its values; picking one (or a space after an unambiguous value) fixes the
chip, one per key. Backspace at a field's start drops the chip being typed, or
else the last chip. Chips scope the SQL (`SearchScope` in
`app/src/lib/db/search.ts`) and drop the Web and Go to sections; `runSearch`'s
`offerFilters` is what the new-tab field leaves off.

## Gotchas

- **A `Link`'s ⌘-click reloads the whole webview** — leave modified clicks to
  `newTabClicks.ts`.
- **A window shortcut skips a key an editor already took** — `AppLayout`'s
  ⌘B (sidebar) checks `defaultPrevented`, since the note editor's ⌘B is bold.
  ⌘K is a menu item, so it never reaches a keymap: the palette's `menu-search`
  handler asks `linkInFocusedNote` first, and a focused note makes a link.
  `app/src/lib/notes/noteShortcuts.ts` holds callbacks registered by mounted editors,
  so listening for the menu does not load CodeMirror.
- **`data-tauri-drag-region` needs `core:window:allow-start-dragging`**
  (`app/src-tauri/capabilities/default.json`) or it silently does nothing.
  A bare attribute only fires on a click whose target is that very element, so
  the top bar uses `="deep"` (its whole subtree; buttons still block) and each
  tab sets `="false"`, since tabs reorder on pointerdown.
