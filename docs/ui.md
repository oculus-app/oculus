# UI system

The design rules every page follows, and the WebKit and CSS traps behind them.
Read this before any UI work.

## Where

| Piece | Location |
| --- | --- |
| Tokens, base resets, utilities (`page-scroll`, `skip-offscreen`, `text-shimmer` and `block-shimmer` for content still at work, scroll fades) | `app/src/styles/colors.css`, `app/src/styles/dark.css`, `app/src/styles/base.css`, `app/src/styles/utilities.css`, `app/src/styles/scroll-fade.css` (`app/src/index.css` only imports them) |
| Themes, appearance prefs and the frame | `app/src/lib/ui/themes/` (`samplesLight.ts`, `samplesDark.ts` for the palettes, `derive.ts` for the tokens, `store.ts` for the prefs) |
| Settings → Appearance: mode, theme cards, accent, window frame, code font | `app/src/pages/settings/AppearancePage.tsx`, `app/src/components/settings/appearance/` |
| Platform detection and shortcut labels | `app/src/lib/platform.ts` |
| Text selection scopes | `app/src/styles/base.css`, `app/src/lib/ui/selectScope.ts` |
| Translating a selection: the right-click menu, the window, its scope rules and the Rust call ([below](#translating-a-selection)) | `app/src/components/translate/`, `app/src/lib/translate/`, `app/src/stores/translate/translatePrefsStore.ts`, `app/src-tauri/src/translate/` |
| Settings → Translation: the two language pickers | `app/src/components/settings/translate/`, `app/src/pages/settings/TranslationPage.tsx` |
| shadcn primitives (flat) | `app/src/components/ui/` |
| Toast shell (see below) | `app/src/components/ui/Toast.tsx` |
| Composites built on them | `app/src/components/ui/layout/`, `app/src/components/ui/table/`, `app/src/components/ui/search/`, `app/src/components/ui/lightbox/` |
| The "Did you mean" line under a search field (`DidYouMean`, with `useDidYouMean`) | `app/src/components/ui/search/DidYouMean.tsx`, `app/src/hooks/find/useDidYouMean.ts` |
| The Search tab's row and its look ([below](#a-search-tab-row-inks-its-title-instead-of-filling)) | `app/src/pages/search/NavRow.tsx`, `app/src/styles/search.css` |
| Persisted view state and collapsed groups | `app/src/hooks/ui/useStoredState.ts` |
| Single keys on a list (J/K, S, Enter…) and its focused row | `app/src/hooks/ui/useListKeys.ts`, `revealInScroller` in `app/src/lib/ui/scrollWithin.ts` |
| Subject page width, loading rows and empty views | `app/src/components/subjects/SubjectPage.tsx`, `app/src/components/ui/layout/PageParts.tsx` |
| Page headers, titles and breadcrumb parent popovers; the slim toolbar row under a header and the floating corner button | `app/src/components/tabs/PaneHeader.tsx` (`PageHeader`, `PaneTrail`, `PaneBreadcrumb`, `PaneToolbar`, `PaneCornerAction`), `app/src/components/ui/Breadcrumb.tsx` |
| Zoom and pan for a picture or a diagram: one engine (`useZoomPan`), its arithmetic (`zoomMath.ts`) and the − / % / + control (`ZoomSteps`) | `app/src/components/ui/lightbox/` |
| A path on one line that glides when it doesn't fit | `app/src/components/ui/Trail.tsx`, `app/src/hooks/ui/useTrailGlide.ts`, `app/src/lib/ui/trailGlide.ts` |
| Page navigation and its responsive shell | `app/src/components/ui/layout/SideNav.tsx`, `app/src/components/ui/layout/SideNavShell.tsx`, `app/src/hooks/ui/useSideNavPanel.ts` |
| Settings pane layout and stacking rows | `app/src/styles/settings.css`, `app/src/layouts/SettingsLayout.tsx`, `app/src/components/settings/SettingsNav.tsx` |
| A panel floating inside its pane, moved by its header and resized from any edge (side windows, the Tasks chat dock) | `app/src/components/ui/layout/FloatingFrame.tsx`, `app/src/lib/ui/floatingBox.ts` |
| Drag gestures | `app/src/hooks/gestures/usePointerDrag.ts`, `app/src/hooks/gestures/useCardDrag.ts`, `app/src/hooks/gestures/edgeScroll.ts`, `app/src/hooks/gestures/useFileDrop.ts` |
| Subject grouping and persisted collapsed groups | `app/src/lib/ui/subjectGroups.ts`, `app/src/hooks/shell/useCollapsedGroups.ts` |
| Flat divided lists, table chrome | `app/src/components/ui/layout/PageParts.tsx`, `app/src/components/ui/table/GridTable.tsx`, `app/src/components/ui/table/TableGroup.tsx`, `app/src/components/ui/table/ViewTabs.tsx`, `app/src/components/ui/table/TablePagination.tsx` |
| Toolbar filters: pill popovers, checklists, applied-filter chips and sentence chips, the Filter button and its sections | `app/src/components/ui/filter/` |
| A list page's toolbar (Tasks, Projects, Calendar) and the parts of its Display menu; subject rows for a picker | `app/src/components/ui/layout/PageToolbar.tsx`, `app/src/styles/toolbar.css`, `app/src/components/ui/display/DisplayParts.tsx`, `app/src/components/subjects/subjectPickerItems.tsx` |
| Right-click menus: rows, a muted icon column, hints, and a note under greyed items saying why | `app/src/components/ui/context-menu.tsx` |
| The colour control: a swatch that opens a pad, hue and opacity strips and hex text (`opaque` drops the opacity strip), or with a `palette` a grid of colours, their shades and the hex code with the pad behind Custom | `app/src/components/ui/color/`, `app/src/lib/ui/color.ts` |
| Identity icons, shared picker, colour palette and subject colour resolver | `app/src/components/ui/icon/`, `app/src/lib/ui/iconPreferences.ts`, `app/src/lib/ui/subjectColors.ts` |
| A titled block that folds, its state kept by the caller | `app/src/components/ui/CollapsibleSection.tsx` |
| A disclosure's body easing open and shut, and a Show more easing between the height it had and the one it has | `app/src/components/ui/Fold.tsx`, `app/src/components/ui/collapsible.tsx`, `app/src/hooks/ui/useFoldMotion.ts`, `app/src/hooks/ui/useClipMotion.ts` |
| Study widgets in markdown replies | `app/src/components/markdown/openui/components/` |
| Agent-written widgets and the kit they are built from | `app/src/components/markdown/widget/`, `app/widget-kit/` |
| Generative UI markup (` ```ui ` fences) and its token-backed vocabulary | `app/src/components/markdown/genui/` |
| Proposal cards, typed editors and result links | `app/src/components/markdown/openui/proposals/` |
| The ↗ after the name of a file that opens outside Oculus | `app/src/components/files/LeavesOculus.tsx` |

## Translating a selection

A right-click on a non-empty selection inside a `data-selectable` block
replaces WebKit's menu with the app's own (`SelectionTranslate`, mounted in
`AppLayout`): Copy and Translate. Translate opens the window on Full; the
other readings are a click on its toggle. A right-click anywhere else, and a selection that starts or ends
in chrome, keeps the current behaviour (`captureSelection` in
`app/src/lib/translate/scope.ts`; the click must land on the selected text).
Radix's context menu opens only from a right-click on its trigger, so the
capturing `contextmenu` listener cancels the event and re-sends it to a
zero-size trigger at the same point.

- **Code is explained, never translated.** A selection whose both ends sit in
  a `<pre>` (fences, `CodeText`), a `CodeBlock` or a CodeMirror editor is
  `code`; inline `code` in a sentence is prose. In the window Full explains
  the code in the target language, Key terms keeps the programming terms in
  the learning language, and Original is the code in monospace.
- **The window is a popover under the selection's last line**
  (`TranslateWindow`) with a Full · Key terms · Original toggle and Copy,
  nothing else. `useTranslation` asks the model once per mode and keeps the
  answer while the window is open; a failure is shown in place and the mode
  asks again when chosen again; closing cancels what runs. Blocks take their
  direction from their first letter (`lib/markdown/direction.ts`), so
  Arabic and Hebrew read right to left. Terms the model kept arrive as
  `[[term]]`, drawn as inline code and copied without the brackets
  (`lib/translate/markers.ts`).
- **The languages are Settings → Translation**: Learning language (default
  English) and Translate to (default from the Mac's language, unset when that
  is the learning language), picked from a searchable `PropertyMenu`. Unset,
  the menu offers a link to that page instead of the translate items. Saving
  a language calls no model. The model is the Translation row of Settings →
  Jobs ([harness.md](./harness.md#per-job-models)).

## Study widgets use the reply's primitives and semantic tokens

OpenUI widgets use the same inline markdown and maths engine as replies,
`CitationCode` / `CitationLink` for PageRef, and the shared Radix Slider.
`Frame` supplies a rounded card with a hairline border, a wrapping title and
counter, and a footer of small pill controls. Quiz choices are ordinary
keyboard-focusable toggle buttons. Charts in
`app/src/components/markdown/openui/components/charts/` (used for computed
`Explorer` charts and shared with ` ```ui ` `[data-chart]` hosts) draw SVG marks
with semantic
chart, border and muted-text tokens; controls use primary, brand, success and
destructive tokens. Nothing inside the widget sets a fixed pixel width, so
the cards reflow with the chat pane and page zoom. The runtime and its state
contract are in [harness.md](./harness.md#openui-fences-draw-interactive-study-widgets).

`text-shimmer` sweeps a neutral band (foreground over muted text), never the
brand: indigo over body text reads as a link. Its `animation-play-state` is
`var(--shimmer-state, running)`, which `useVisibleAnimation` sets to `paused`
while the text is off screen, in a hidden tab or a hidden window
([harness.md](./harness.md#the-timeline-never-re-renders-per-token)).

Streaming OpenUI cards use `text-shimmer` and `block-shimmer` for unresolved
content. New sections fade in only while streaming; a committed-row remount
has no entrance animation. Both shimmer and entrance motion respect
`prefers-reduced-motion`, and placeholder sizes use CSS without measuring
visual viewport rectangles.

A ` ```widget ` fence runs in a sandboxed frame, so it can't use these
components; its kit (`app/widget-kit/kit.css`) redraws the same card, pills
and controls from the app's tokens, written into the frame for the current
theme. It never scrolls: the frame is its content's height, and taller content
is paginated with the kit's `Pages` ([widgets.md](./widgets.md)).

A ` ```ui ` fence draws sanitised markup directly in the reply under `.genui`
(`app/src/components/markdown/genui/genui.css`,
[generative-ui.md](./generative-ui.md)). Its class vocabulary uses only the
app's semantic tokens (`--color-foreground`, `--color-muted-foreground`,
`--color-surface`, `--color-surface-raised`, `--color-border`, `--color-brand`,
`--color-brand-muted`, `--color-brand-foreground`, `--color-success`,
`--color-warning`, `--color-ink-50`, `--color-ink-500`, `--color-tag-green-soft`,
`--color-chart-1`–`5`, `--font-sans` and `--font-mono` for `code`/`kbd` only)
with no literal colours. The block carries `contain: layout paint` (with a 4px
padding/margin gutter so focus rings stay unclipped), sizes fluidly
under page zoom without measuring rects, and never scrolls vertically; wide
tables scroll horizontally inside `.g-table`.

`Rich` repairs JSON's form-feed, tab, backspace and carriage-return escapes
before a letter, plus newline escapes inside dollar-delimited maths. It cannot
recover a lost backslash or distinguish an intended line break inside maths;
the agent must still double TeX backslashes in strings.

## Proposal cards show a decision before a write

Each proposal or job has its own OpenUI fence. `CardFrame`
(`app/src/components/markdown/openui/proposals/CardFrame.tsx`) draws every
proposal, job and result list the same way. The header is the kind's glyph
(muted, `kinds.ts`), a Manrope title and its subtitle chips, and at the right
the phase's chip (`CardChip.tsx`) beside any `meta` and `tools`. One inset
hairline separates the header from the body, and inset hairlines divide the
body's rows; there is no footer band. A footer appears only when there is a
decision (`actions`) or something to say beside it: the selection count, the
version choice, the follow-up note. Errors sit in a tinted callout inside the
card, never as a toast. Indigo means "act" or "in flight": the primary
button, a brand chip while work runs, and the card's top edge.
`cardState.ts` names the phase:

| Phase | Chip | Body and edge |
| --- | --- | --- |
| streaming | "Writing", shimmering, with the title | locked and dimmed; buttons in place, disabled |
| uncommitted | clock, "Waiting for the reply" | locked and dimmed |
| loading | spinner, "Loading" | locked and dimmed; the top edge sweeps |
| pending | none: the question and its buttons are the state | editable; a small single change is the compact one-row form |
| applying | brand spinner, "Creating…", "Applying…", "Undoing…", a job's "Starting…" | locked and dimmed, the top edge sweeps; a running job keeps its body live for its progress block instead |
| created | green "Done" (a job's "Complete"), Undo beside it | the results |
| failed | red "Not loaded", "Not saved" or "Failed" | solid red top edge; the callout says why: a row that never loaded offers Try again in it, a refused Apply stays editable, a job's error leads its body |
| undone | "Undone", title muted | results, still opening where the item remains |
| discarded, superseded | "Discarded" or "V1 · replaced" with the newer version's link | header only, dashed border on the page background |

The sweep is `progress-sweep` (`app/src/styles/utilities.css`): only the
background moves, as with `text-shimmer`, and reduced motion shows a still
tint. Before a fence's props resolve, the card is `CardSkeleton`: the kind's
glyph, "Drawing new tasks…" and two placeholder lines.

A started job's body (`JobProgress.tsx`) says what it is doing with its counts
and percent (tabular), a full-width bar (filled, or sweeping while the job
gives no percent), then its elapsed time, the Sync history link and Cancel;
once it ends, its result and how long it took. A sync's line is worded as the
Sync page words it. A job names what it acts on as chips: subjects as
`SubjectLabel` (the subject's icon and short code, as task cards and the
project page show them, never the Canvas code), files and lectures by name.

A card the agent gave a follow-up (`then`) names it on its deciding buttons
("Sync and continue", "Discard and continue"), and after the student decides
a muted `note` with a bent arrow, in the footer or under a
collapsed card's title, says what the follow-up did: continues when the job
finishes, continues after the current reply, continued below, or why it never
will (`proposals/followUp.ts`,
[harness.md](./harness.md#a-card-can-continue-the-agent)).

Locked bodies are `inert`, so nothing in a card that is not ready or is busy
takes a click. `useCardStreaming` reads OpenUI's `useIsStreaming`; outside a
`Renderer` it is false. Rows take the cheat sheet's grammar: a checkbox, the
title, then one line of `h-5` chips (date, estimate, subject), with a row's
Edit and Remove shown on hover or focus (`ROW_TOOLS`). A change reads as a
label column and `old → new`: the old value muted and struck, the new one in
the foreground, a date shift as a chip. Markdown changes keep complete before
and after documents in red and green panels so tables, code and maths render
correctly; source fields show a line diff. Markdown bodies, briefs, notes,
descriptions, prompts and answers edit in the shared Live-mode `NoteField`
with its formatting toolbar, maths tools, pictures and library mentions.
Drafts update on each keystroke so Apply reads the current text and cancelling
an editor cannot write its old text back on unmount. A deletion strikes its title
and says what goes with it. Five rows fit a page; paging retains edits and
inclusion ticks. Subtasks group beneath their existing parent's live title,
status and due date. A single small proposal starts as one line; its title
opens the editor. Project creation splits into Attributes and Tasks tabs:
Attributes holds the name field and the project page's property pills
(subject, due, start, tags, with tags named against the task tag registry and
created only on Create), then the calendar event and brief; a note proposal
uses the same subject pill. A result list longer than six rows ends in Show
more; each result leads with its kind (a task's live status glyph, which moves
the task as the table's does, a project's icon, a tag's colour). A proposed
task leads with the tasks table's status glyph, set to the column Create
would use (its own, its parent's, else the board's first) and editable there.
Proposal headings use `role="heading"` so the surrounding reply's markdown
heading styles cannot add spacing or override the card's title type, and the
card's text blocks are `div`s so the reply's paragraph margins don't reach
them.

`DateTimeField` preserves date-only values as local calendar days, without
inventing a clock time, and both sides of a change show the year only when it
isn't this one. Proposal date pickers offer All day; turning it off chooses
an explicit time. Status names and column choices come from the real board,
including custom done columns. A stale change starts excluded and has a
warning tooltip with its live values; explicitly ticking it uses those values
as the new guarded baseline. Reverting every field removes that row from the
changes to apply. A tag colour shows as its swatch and name, and a tag
deletion says how many tasks lose the tag.

Create, Apply, Discard and Undo show errors in the card. Confirmed results
link to the actual items and deletion results are struck through, with no
Open action. A valid amendment collapses its predecessor to its version
number and a newer-version link, and dots changed fields against the
student's saved card. Pending cards offer a V1/V2 selector once a second
version exists (before the buttons in a compact card, at the footer's left
otherwise), a Modified indicator and Reset; their snapshot and draft contract
is in [harness.md](./harness.md#proposal-context-is-read-at-dispatch-and-confirmation-lives-in-rust).
Decided cards keep their state through reloads and multiple views; their
database and send contracts are in
[harness.md](./harness.md#proposal-context-is-read-at-dispatch-and-confirmation-lives-in-rust).

Revision uses these same cards and Live-mode fields for cheat entries, a focused question surface for reviews, and a widget grid for artifacts. Nothing is added to every reply or to a text selection; the agent offers entries as a card. See [revision.md](./revision.md).

### A narrow card draws each change on one line

`CardFrame` is a container (`@container/proposal`). Under 31rem of card, a
change row (`ChangeRow`, which task, project, event, tag and Revision changes
share) draws compact: the title on one truncated line, then one line of
changes (`CompactChange.tsx`), "Due ~~9~~ → **16 Dec** `+7 days` · + Assignment".
The old side is muted and struck, the new one in the foreground; a date
range drops the month (and year) the new side repeats; listed values read
"+ name" added and struck removed; a long field reads "Description changed".
Each new value is a button that opens the row's own editor in place, the one
the pencil opens. The row's padding drops to 6px and its Edit and Remove
float over the title's end on hover or focus, on the card's fill, so the
change line keeps the row's width; on hover they cover the end of a long
title. Creation rows (`CreationRow`) keep their chip line and float their
tools the same way; a deletion and a new tag keep their own lines. At 31rem
and wider the row is the full label column. The rule is the card's width,
not where it sits: the dock, a side window or a split Chat pane all get it.

Dates in a proposal card, compact or full and in the row's editor, leave out
the pickers' default 23:59, as the Tasks list's `dueLabel` does
(`displayValue`, `DateTimeField`'s `quietEndOfDay`); any other time shows.

### The Subagent card

`SubagentCard.tsx` in `proposals/` is a single compact bar in the reply,
leading with a circular provider avatar rather than the tall multi-section
`CardFrame`. Pending, the bar holds the title beside the inline model pill
(`ChainPicker` over the composer's `ModelPicker`, the menu's `popup-motion`
with it; off while not editable, and an open menu closes when it turns off),
a one-line preview of the brief underneath that expands the Live-mode editor
inline on click (read-only while not editable), and Discard and Start at the
right. The spinner, dashed avatar ring and chip name the click in flight,
Starting… or Discarding…, from the proposal store's `acting`, so every view
of the card names the same one. Start stays off until an agent, a model and
a level the model takes are named, and while the agent's catalogue loads;
the pill never shows a level the model lacks. A model the catalogue does not
list is the exception: the pill shows the level named, as it goes out.
In a chat that is itself a subagent the callout underneath gives `ONE_LEVEL`'s
sentence and Start stays off.

Once started, `SubagentProgress.tsx` renders the child as the same compact
bar with a floating `HoverCard` (`hover-card.tsx`): the avatar wears a dashed
spinning brand ring while running or a corner status dot once waiting,
complete, stopped or failed; the two lines carry the title and the child's
live line (`activityLine` over its rows, which the card holds in the store,
else the last streamed line), "Waiting for approval" or "Waiting for an
answer" when the child has a request open, the report's first line once
complete, or the error/stop reason; the right shows elapsed time + Cancel
while running, Approval / Question while waiting, Finished + clock time (or
duration) once complete, or Start again (with the fitted model and level
named beside the title) after an app quit. Clicking the bar opens the child
chat beside (⌘-click a new tab), and the hover card shows the full title,
agent mark, model and level, toned status with duration, and the report's
first three lines. The link and chevron are withdrawn once the child reads
as deleted (`useRouteThread` found nothing by id). The card only asks whether
its child exists, so a child outside the loaded list is held in the store's
`known`, not listed: old cards scrolling into view do not add their children
to the Chat column. A stop the child's run has not answered by the chat's own
measure (`stopOverdue`, when its Stop offers Force stop) adds a callout below
the bar, "The subagent hasn’t stopped. Open the chat to force stop it.", whose
link opens the child, where Force stop is. Approvals are answered in the
child's chat, never on the card.

## A question card shows one answer to a tutor's question

`QuestionCard` (`app/src/components/harness/tutor/`) is a hairline-bordered
rounded card in the reply: the kind's name, the verdict's chip and, at the
right, a written answer's marks; the question as compact markdown; the options
as inert lettered rows (`OptionContent`), or a
chip for each part's marks; then How sure, "Your thinking" ("Your answer" on a
written question, and absent where the result holds no words) and Why, the
last two closed until pressed. Typed code is a
hairline-bordered `font-mono` block (`TypedCode`). What the blocks mean is in
[harness.md](./harness.md#tutor-questions-are-cards).

| Verdict | Chip |
| --- | --- |
| Correct | `success` |
| Incorrect | `destructive`; `warning` on a prediction, which never counts |
| Partly correct | `warning` |
| Didn't know, Shown, Withdrawn | neutral |

The right option has a tick on a `success` tint and a wrong pick a cross on the
verdict's tint; the other options of a graded card are muted. The How sure bar
is coloured by its number, whatever the verdict: `destructive` to 25,
`chart-3` (yellow) below 75, half-strength `success` below 100 and `success` at
100. A prediction has no bar. A locked Why has a lock and opens a popover saying
when it unlocks, not a tooltip, so a click reaches it. A finished card's
footer ends, level with its last line, in the round 28px **?** and, while the
question can still be withdrawn, a borderless 28px **⋯** after it (`CardMore`):
a `w-64` popover of one two-line item, which turns in place into the question
it asks with `xs` Keep it (outline) and Replace it
([harness.md](./harness.md#a-wrong-question-is-withdrawn-from-its-card)).

The open question's card, on the Chat page, has its options as buttons: the
same rows with a hairline border, `ring` on hover, and the picked one with a
`brand` border and tint (`useCardPick`). Where nothing answers from the card
(the lecture dock) they are a plain lettered list with no borders, over one
muted line saying how to answer. The composer frame's tray, above any request
tray, holds one 24px **answer row** (`AnswerPanel`): the pick as a
`brand-muted` chip with a `ChipRemove`, or a muted hint with two `KeyCap`s; How
sure as a `Slider` in steps of 5, resting on 50 and coloured by its number as
a graded card's bar is (`sure.ts`), with its percent in `tabular-nums`; and at
the right "I don't know" (dashed) or Hint and Show solution as `xs` outline
buttons. Under it, one muted line says why nothing can be sent, in `warning`
when an answer came back unmarked. A written question's row starts with an
Answer / Ask `PillTabs`.

The row is a container (`@container/answer`) and never wraps; nothing in it
may. What gives way, by the row's own width:

| Row width | Change |
| --- | --- |
| under 34rem | The hint reads "Pick A to D" |
| under 26rem | Show solution reads "Solution"; beside Hint and Show solution the hint goes |
| under 23rem | Beside Hint and Show solution, the chip is its letter and the How sure label is for screen readers only |
| under 21rem | The hint goes |

The slider shrinks to 48px before anything is cut; the percent and the
buttons never shrink. An answer message in the thread is its bubble under small
bordered tags (`AnswerTags`): "Answer B" or "Answer", "70% sure"; a pick with
no thinking is the tags alone.

A tutoring chat's message box is laid out as Chat's: no row over it, an
`icon-xs` expand toggle in its top-right corner, the text clearing it. A
multi-part written answer has a 24px row over each box headed **Part (a)**,
the first ending in the toggle. What the box does is in
[harness.md](./harness.md#the-message-box-in-a-tutoring-chat).

A code block, in the composer or a message, is one rounded box on the code
surface (`bg-surface` with a `border-subtle` hairline in the composer,
`bg-surface-raised` in a message) under an 11px header: the language's mark
at 14px, its name in the foreground colour, a muted "· guessed" for untagged
code the guess names, and in a message a pill **Copy** at the right (`CodeBlock`,
`components/markdown/`). Language marks are the one exception to Phosphor:
coloured brand marks vendored in `components/code/languages/marks/`, one file
per source. Most are Simple Icons'; Java's cup, MATLAB and C#, which Simple
Icons does not carry, are Devicon's (MIT, its licence beside them), flat
colours only, since a gradient's id would repeat in every row. A near-black
mark is drawn in the text colour so it reads in dark themes. SQL has no logo
and takes Phosphor's `Database` in the text colour; a language with no mark
takes Phosphor's `FileCode`. A note's fence header draws the same mark. The composer header's
name is a button opening the language picker (`LanguagePicker`), a 224px
`popover` holding the language list (`LanguageList`), which the + menu's
Code block also opens on the block it inserts: a search field on `bg-surface` at the top, then
one scroller of 28px rows of mark and name, about six and a half rows tall
and never taller than the room the popup has, the default first and set off
by a hairline, the highlight on `accent`, a check on the current language,
arrows to move and Return to pick.

A running session adds an `xs` outline **Pause to ask** in the bar
above the composer, after the session chip. Paused, it is a `brand-muted` "Paused" pill (a ghost button
with `aria-pressed` while it can still be pressed off) beside an `xs` filled
Continue ([harness.md](./harness.md#a-lesson-can-be-paused)).

## A floating panel moves and resizes inside its pane

`FloatingFrame` (`app/src/components/ui/layout/`) is a `popover` panel with
a hairline border, `rounded-xl` and `shadow-lg`, positioned inside its pane,
under dialogs and popovers. Its 40px header (grip dots, then the caller's
title and 28px round `FRAME_BUTTON`s) is the drag handle, except its buttons
and links; a double-click there can reset it (`onReset`). Eight grips resize
it: 6px edge strips 12px in from the corners, and 12px corners. The grip
under the pointer lights a 2px line along the panel's own edge, `brand/70`
on hover and full `brand` while dragged, a corner an L of both edges;
`ResizeHandle`'s fainter seam would vanish on a popover. Drags use
`useFrameDrag` on layout pixels, which page zoom does not scale; the box
maths is `dragBox` and `clampBox` in `app/src/lib/ui/floatingBox.ts`, kept
8px off the pane's sides, between the `top` and `bottom` the caller gives,
and at no less than the caller's minimum. The box goes to `onPlace` once,
when a drag ends; the caller decides where it is drawn, and draws a saved
box held inside a pane that shrinks without saving that. It opens with
`popup-motion` from its bottom right.

## A side window floats inside the chat pane

A finished question card ends in a round 28px **?**: a hairline pill, `brand`
once its chat has messages (with their count) and `brand-muted` while its window
is open. `SideWindow` (`app/src/components/harness/tutor/side/`) is a
`FloatingFrame` in a `z-30` layer over the chat pane, the window pressed last
in front: its header holds the question, Pin (filled and `brand` while pinned) and
Close. Its foot is the `compact` composer and nothing else (`SideAskBar`).
The student's messages are `surface-raised` bubbles and the replies compact
markdown, both selectable, and a drag-select stays inside the window. A pane
that shrinks draws the window inside it, above the message box, and keeps
the saved box. It closes with `popup-motion` too, and takes focus only when
the student opened it. Sizes and places are in
[harness.md](./harness.md#a-finished-question-has-a-side-window); the Tasks
chat dock is the other frame ([projects.md](./projects.md#the-chat-dock)).

## A lesson map marks every step

`LessonMap` (`app/src/components/harness/tutor/`) sits in a hairline-bordered
rounded card that never scrolls inside the reply. A drawing over 480px tall
shows 400px of it, each edge with more past it fading over 32px, with an `xs`
outline "Show all N steps" centred under it. Boxes are one size across a map
(200px wide, or 160px in a narrower column; 68px high, or more for a long
label), `rounded-md` with a `muted-foreground/40` border, and hold the status
mark, the label at 12px semibold and a 10.5px line with the step's number,
"Goal" and its status in words. Arrows are 1.25px `muted-foreground/80`. Only
the current step takes a colour of its own; the marks (`stepIcons.tsx`, shared
with the session summary) carry the rest, so shade is never the only mark:

| Status | Mark | Word | Box |
| --- | --- | --- | --- |
| todo | open circle | none (read to screen readers) | `card` |
| current | ringed dot, `brand` | Current | `brand-muted`, 2px `brand` border |
| passed | filled check, `success` | Passed | `card` |
| told | filled half circle, `warning` | Not checked | `card` |
| skipped | minus circle, muted | Skipped | `surface`, dashed border, muted label |

The list a narrow column takes is never cut. It has the same marks, numbers and
words, each step's "Needs" line, and the current step on `brand-muted`. A
hover button at the card's top right opens the drawing in the lightbox. Where
it goes and what draws when is in
[harness.md](./harness.md#the-session-and-its-lesson-map).

## A tutoring session is one chip above the message box

`SessionHeader` (`app/src/components/harness/tutor/`) is a 24px
`brand-muted` pill with `brand` text, the mode's icon, "Learn · Step 2 of 4"
in `tabular-nums` and a caret, first in the bar above the composer. It opens
a 280px popover above it holding `SessionPanel`: Thread info's headings and
rows, the goal and a practice problem's target rendering maths and wrapping,
and a stage bar of four segments with the stage's name under each. Its foot,
under a hairline, is one muted line ("Finished for now?", and what ending does
while the button is hovered or focused) beside an `xs` outline End session.
The summary card in the reply is a hairline-bordered rounded card
(`SummaryBody`), where a long list folds and weak spots fold after three.
What each state shows is in [harness.md](./harness.md#the-session-chip).

## The composer has one settings button

The full composer's control row is the **+** menu, the model picker, one
settings button (`ChatSettings`), the Show me pill (`ShowMeSwitch`), and at
the right the context ring, the mic and Send. The + is the settings button's ghost 24px pill with a Phosphor
plus, and its menu the app's dropdown (`rounded-xl` popover, 12.5px rows with
a muted icon column): Code block, which inserts a block and opens its
header's language picker, then Maths block and Attach file or picture
([harness.md](./harness.md#the--menu)). The
settings button is a ghost `sm` at 24px: grey sliders in Chat, `brand`
sliders in Learn or Practice, with the mode's name beside them unless the
session chip above the box already says it. Its menu is the compact
composer's (`PageFrame`, `SettingsRow`): 32px rows of icon, setting, muted
value and chevron, each opening its page in place
([harness.md](./harness.md#the-chat-settings-hold-what-the-chat-runs-under)).
Show me is a 24px ghost pill too, the monitor-play glyph and "Show me";
on it takes an active skill pill's look (`brand-muted` fill, `brand` border
and text, filled glyph). Below a 26rem row, the side panel's width, it keeps
only the glyph ([harness.md](./harness.md#show-me-is-the-students-switch)).

A popover that drills into pages uses `PageGlide`
(`app/src/components/ui/layout/PageGlide.tsx`), never a second popover
beside the first: the frame eases to each page's size, the page is pinned to
the corner nearest the trigger (read from the popover's `data-side` and
`data-align`), and after the first page each slides in, from the right going
in and from the left coming back. The popover is `w-auto overflow-hidden
p-0` and the pages carry their width. The chat settings menu and the
calendar's folded lists use it.

A new chat shows the same three modes as cards under its headline
(`TutorModeCards`): a radio group of `rounded-xl` hairline `card`s, 640px at
most inside the 760px column, each the mode's icon and name in `font-display`
13px semibold over its line in 12px muted text. The chosen card takes a
`brand` border, a faint `brand` tint and `brand` for its name. They are three
across from a 30rem container and stack below it, by a container query, so a
split pane and page zoom are judged by the cards' own box.

The `compact` composer keeps its text and controls on one 32px row while the
text fits on one line, and stacks them, text over controls, from a second
line (`useStackedBar`). While it dictates, the bar is `DictationRow`: a ghost
× at the left, the amplitude trace across the bar (a dotted line while the
microphone opens, a spinner and "Finishing dictation" once stopped), the
elapsed time, a `secondary` Stop and the filled Send
([harness.md](./harness.md#dictation-adds-an-editable-message-to-the-draft)).

## One colour, two fonts, and a floating card

Quiet and neutral by default: dead-grey whites (no warm or blue cast —
anything else fights the accent), muted indigo `#5e6ad2` as the one colour,
Manrope for headings and Inter for everything else, Notion-style layout. Other
themes are opt-in and keep the same structure.

- **The shell frames a floating document.** The sidebar's icon rail and the
  tab strip sit on the window's ground with no fill or divider; content is an
  inset rounded `card` with a hairline border
  (`app/src/layouts/AppLayout.tsx`). Tabs and rail icons are pills and rounded
  squares on that ground. A sidebar divider or a rule under the strip breaks the
  effect — the card's border is the separation.
- **The ground is `--color-frame`, painted once on `#root`** (`base.css`); the
  shell and its chrome have no fill of their own. Opaque it is `background`;
  on macOS the frame pref makes it see-through (`FRAME_ALPHA` in
  `app/src/lib/ui/themes/apply.ts`) and asks Rust for glass behind the webview
  with `native_set_glass`. If that call fails the frame goes back to opaque.
  The card, popovers and dialogs stay opaque.
- **Shortcut labels follow the desktop platform** through `shortcut` in
  `app/src/lib/platform.ts`: Command glyphs on macOS, Ctrl/Alt/Shift names on
  Windows. The shell reserves the traffic-light inset only on macOS; Windows
  caption controls sit after the side-panel toggle, outside the tab strip's
  measured width ([shell.md](./shell.md#the-shell-owns-tabs-side-panels-and-every-window-shortcut)).
- **Buttons and chips are pills** (`rounded-full` in
  `app/src/components/ui/button.tsx`); rectangles are for segmented toolbars
  that override the radius at the call site.
- **Three primitives are a notch below stock shadcn**, whose sizes suit a 16px
  page where this app's body is 14px: `button.tsx` `default` is `h-8`;
  `dialog.tsx` is `p-5`/`rounded-xl` with a 16px title and 13px description;
  `tooltip.tsx` adds `max-w-64` and `break-words` so a long page title or file
  name wraps. Call sites don't override these — don't restore what
  `shadcn add` generates.
- **Monospace is for code and terminal output only** — `font-mono` appears in
  `app/src/components/markdown/MdComponents.tsx` and the code-font field
  (`app/src/components/settings/appearance/CodeFontRow.tsx`); the note editor's theme
  (`app/src/components/documents/editor/theme/`) gives `--font-mono` to code
  and LaTeX source, and `CodeEditor` (`app/src/components/code/`) is
  monospace throughout. A command's output (`AnsiText`, the one-line
  `TerminalLine` on a running install or update) keeps its colours via
  `app/src/lib/format/ansi.ts`, which drops every escape but SGR. Timestamps, counts, IDs and badges take the body font,
  with `tabular-nums` when digits hold a column.
- Headings get Manrope from an `h1–h4` rule in `@layer base`; a title that
  isn't a heading element takes `font-display`. A reply's headings
  (`.md-compact`) take the body font.
- **shadcn/ui** lives in `app/src/components/ui` (config `app/components.json`,
  primitives from the unified `radix-ui` package). Add with
  `bunx shadcn@latest add <name>`, then swap `lucide-react` for
  `@phosphor-icons/react`.
- **Icons are Phosphor.** One Phosphor lacks is drawn in
  `app/src/components/icons/` on its `IconBase`, so it takes the same `size`
  and `weight` props: opencode's mark, Groq's bolt (`GroqIcon`, the logo
  without its wordmark), Superwhisper's mark (`SuperwhisperIcon`) and
  Oculus's own owl without its tile (`OculusIcon`), for a spot that names
  the app among other glyphs. The drawing editor's tool rail is the one exception: its
  tools are coloured drawings in `app/src/components/whiteboard/toolArt/`
  ([drawing-whiteboard.md](./drawing-whiteboard.md#the-bars-are-docked-beside-the-drawing)).
- **A CLI agent's mark is in its vendor's colours** (`ProviderMark`, files in
  `app/src/assets/providers/`), the one exception to the single accent:
  Claude's clay fill, Antigravity's gradient arch, OpenAI's blossom in full
  `foreground` (never muted), and opencode's light or dark file switched on
  `.dark`. Files with mask or filter ids (Antigravity, opencode) are `<img>`s,
  since inline copies in every row would share those ids. Callers size it
  and never tint it; `mono` draws it in `currentColor` for a spot that must.
- **Inline references have content colours** through `reference-*` tokens:
  red PDFs, purple pages and notes, blue documents and discussions, green
  tasks, amber projects, pink lectures and teal lessons. These glyphs identify linked
  content; the shell keeps its indigo accent ([viewers.md](./viewers.md)).
- **A file's glyph takes its kind's colour** through `filetype-*` tokens
  (red, orange, amber, yellow, green, teal, blue, slate, violet, purple,
  pink, rust), set per kind in `app/src/lib/files/kinds/table.ts`: red PDFs,
  blue Word files, orange slides, green sheets, teal pictures, pink video,
  amber archives, and code in its language's colour. Like the
  `reference-*` tokens they belong to the stylesheet, not to a theme.
- **A file that opens outside Oculus is marked** with `LeavesOculus`: a
  muted 12px `ArrowSquareOut` right after the name (before any trailing
  column), titled "Opens outside Oculus". It goes on any row, card or chip
  that opens a file whose kind has no viewer, since that click ends on the
  no-viewer page whose button leaves the app
  ([viewers.md](./viewers.md#a-file-with-no-viewer-has-its-own-page)), and
  on an action that hands a file straight to another app (a download saved
  outside the library). Decide it from the kind (`leavesOculus`), never by
  asking Rust per row. It is not for Show in Finder, which only selects
  the file, or for web links, which follow Settings → Browser.
- **Colours go through the semantic tokens in `app/src/styles/colors.css`** (dark values in `dark.css`). In
  shadcn's vocabulary `accent` is the quiet hover surface, not the brand. The
  indigo has two tokens: `primary` is the *fill* (buttons, active underline,
  today), `brand` is the *accent* (links, selection, in-flight progress,
  new-item chips) — split so the accent can be retuned without restyling every
  button.
- **A theme is a small palette** (`ThemeSpec`: ground, card, popover, text,
  muted text, border, accent, nine syntax colours); `derive` mixes it in OKLab
  into every `--color-*` token but the chart slots and shadows, which stay the
  stylesheet's per mode. Oculus Light and Oculus Dark are the stylesheet
  itself and write nothing. Every token value is a resolved hex colour, never
  `var()` or `color-mix()`: mermaid reads them through `getComputedStyle`.
  `app/tests/lib/ui/themes.test.ts` holds each theme to 7:1 text, 4.5:1 muted
  text and button labels, and 3:1 syntax on `surface-raised`.
- **Only content selects, as in a native app.** The body is
  `user-select: none`; text selects again only inside a `data-selectable`
  block — a file's Markdown or PDF pages, a chat message (`CompactMd`, the
  question bubble, thinking), `CodeText`, a note's editor (maths fields
  included), `CodeEditor`, a document version, an error's
  detail — and never on a button or tab inside one. Page chrome (titles,
  cards, lists, tables, the sidebar) never highlights. Mark a new surface
  `data-selectable` only if its text is worth copying. A drag-select stays in
  the scope it starts in — a pane's root in `TabPane` (`data-select-scope`), a
  dialog, a popover: `app/src/lib/ui/selectScope.ts` turns every other scope off
  while the button is held, so a drag across the split divider stops at its
  own pane. DOM find briefly opts only matched text parents into selection so
  WebKit paints custom highlights without making a whole row selectable.
- **Selected content translates from a right-click, nothing else does**
  ([below](#translating-a-selection)): the lecture transcript's cue text is
  `data-selectable`, its rows `div role="button"`s that seek only when no
  text is selected.
- **Appearance is one stored pref** (`AppearancePrefs` in localStorage
  `oculus-appearance`): light/dark/system, a theme per mode, an accent
  override, the frame and a code font.
  `applyAppearance` (`app/src/lib/ui/themes/apply.ts`), run from `main.tsx`
  before the first render, is the only writer of the `.dark` class and
  `data-theme` on `<html>`; it writes the theme's tokens inline there and
  clears the ones it wrote last time. `@custom-variant dark` (in
  `app/src/index.css`) follows the class, not the OS. Change prefs through
  `setAppearance`; read them with `useAppearance`. Code that bakes colours in
  (mermaid) redraws on `subscribeTheme`, not just on `.dark`.
- **A theme preview sets that theme's tokens inline on its wrapper**
  (`previewStyle` in `app/src/components/settings/appearance/`) and draws with
  plain token utilities, never `dark:` variants, so a dark card stays dark on
  a light page. Settings → Appearance's theme cards do this; each mode's grid
  shows one row (the chosen theme always in it) until "See all" opens it,
  remembered per mode.
- **Full pages scroll through `page-scroll`**, which reserves the scrollbar
  gutter so a page that starts overflowing doesn't jog sideways.
- **Settings respond to their pane's width**, including split panes and page
  zoom. `settings.css` stacks `settings-row` labels and controls below 34rem
  and uses the shared navigation drawer described below. The page scroller
  uses `useScrollFade`. Use
  `settings-controls` for bounded fields and `settings-actions` for wrapping
  button groups. Descriptions are short hints; errors and confirmation copy
  retain the detail needed to act. Dense tables scroll sideways with readable
  column widths; `GridTable`'s optional `minWidth` keeps header and rows together.
- **A new chat's headline** (`DraftHero`) takes Studio's hero type
  (`font-display`, 26px, semibold) with the subject
  as a pill inside the sentence. Whether the sentence fits on one line
  is measured from a hidden copy against the column's own box with a
  `ResizeObserver`, never against `window` or a viewport breakpoint, which page
  zoom and a split pane make wrong; when it does not, the pill drops to a
  line of its own.
- **Choosing from a list in a modal is a top-hung dialog over a search
  field**: a dialog
  hung from the top (`top-[14%]`, no padding, no close button), a 44px search
  field under a hairline, muted section headings over two-line rows with the
  highlight on `accent`, and a footer of `KeyHint` key caps
  (`app/src/components/search/KeyHint.tsx`). `NewThreadDialog` asks for a new
  thread's subject this way.
- **The composer's `@` and `/` menu hangs off its trigger character**
  (`ComposerMenu`): a `fixed` popover portalled to the body, placed from the
  editor's measure of the `@` or `/` (`coordsAtPos`, so it never slides as the
  query grows) and clamped to the root element's box, never `window` sizes. It
  opens below when the full menu fits there, otherwise on the roomier side;
  filtering to a loading or empty line keeps that placement. Its
  class names one position: `cn` keeps the last of two, so a `relative` after
  `fixed` puts the popup in the page's flow, under the window. Rows
  are a glyph, a name, a muted description and, for a skill, an Oculus or
  Personal pill badge. An `@` folder row leads with a disclosure arrow, a
  `span` since the row is itself a button; opened, its glyph is the open
  folder and what it holds sits under it, each level 14px further in, with
  file rows leaving the arrow's column blank so glyphs line up. The arrow
  swaps between two icons and never rotates, so nothing transitions. A search
  or empty state is one muted line inside it. A
  picked skill is an inline chip in the sentence (`SkillChip`, brand-tinted,
  `display: inline` so the line keeps its height). An attached file is a chip
  too (`AttachmentChip`), drawn as a mention is: its file glyph and the name
  it was attached by, cut in the middle past 40 characters, with its
  thumbnail in the hover preview for a picture. The shelf of thumbnails above
  the box asks before removing a picture the sentence names, in a muted line
  under it with Remove and Keep — never a dialog. A mention or attachment whose
  file is gone is muted, its glyph struck through, with "This context is no
  longer available." as its tooltip (`Unresolved`), in the box and in a sent
  bubble. The ⌘S stash is a "Stash"
  pill above the box opening a popover; its eviction notice is a line inside
  that popover, not a toast ([harness.md](./harness.md#the-empty-box-earlier-messages-and-the-stash)).
- **An expanded picture Read opens in the image lightbox.** Its thumbnail
  and the zoomed view load the same asset. For notebook page paths and the
  missing-image fallback, see [the harness timeline](./harness.md).
- **A compact composer is one bar** (the subject Overview's ask bar,
  Studio's Ask for a change): 44px tall, a **+** button (`InsertMenu`, `large`)
  on the left, the hint on one line, then a sliders button, the mic and a round
  send button, all 32px. It never reshapes on focus; it only grows taller as
  text wraps, with **+** at bottom-left and the right controls at bottom-right.
  The sliders button opens a menu of setting rows (icon, setting, muted
  value, chevron); a row turns that same popover into its page, with a back
  control, and the popover eases to the page's size — nothing opens beside
  it. Sent, the bar morphs into the
  thread's composer
  ([harness.md](./harness.md#the-subject-overviews-ask-bar-starts-a-thread)).
- **The composer says a turn's state in words, not only colour**
  (`SendControls`): Stop is an icon until pressed, then a disabled "Stopping"
  pill with a brand spinner; a held queue with an empty box turns the send
  arrow into a filled "Resume thread" pill. While a turn runs the main button
  is the action a send takes, said before the press: the arrow for "Steer
  message", a list-plus for "Queue message", named in its tooltip. With the box empty it stays in its slot,
  disabled, with Stop to its left, so Stop never moves under a pointer that
  has just pressed Send. Waiting messages say "Held" or
  "Waiting" on an always-visible line above the bubble, with Move earlier,
  Move later and a "Send now" pill, so nothing there fades in on hover. A
  steer is the student's bubble inside the run, and a line right under it
  (not under its hover row) says it is sending, or warns in `text-warning`
  that it may not have arrived ([harness.md](./harness.md#steering-from-the-composer)). Notices about
  a held queue or an agent ignoring Stop are `BannerLane` cards, and a failed
  command is said in the card or on a line by the control, never in a toast
  ([harness.md](./harness.md#one-turn-at-a-time)).
- **A waiting request is a tray in the composer's own frame**
  (`ComposerFrame`): one rounded border and one focus ring around the tray
  on `surface` with a hairline under it, then the box; with no tray the box
  looks as it always does, and the tray coming or going never remounts the
  editor. In the timeline the request is one line with a steady dot (amber
  for an approval, brand for a question), opening to the whole of it; the
  run reads "Waiting for approval" or "Waiting for your answer", steady,
  never shimmering. The approval tray (`RequestTray`) leads with the
  agent's mark, its title and risk chips — small tinted pills, green
  "Read-only", amber facts, red destructive shapes (`requestRisk`) — and a
  red-washed tray for danger; "1 of 3" in `tabular-nums` with dots, and two
  card edges peeking above the frame, when more wait. The command, diffs
  and arguments sit on `card` code surfaces clipped at 140px with
  `FoldBlock`'s fade, never opened in place: "Show all in the conversation"
  opens the row instead. Session grants are quiet buttons with their scope
  in a tooltip; Deny and Allow carry `KeyCap`s (esc, ↵), and on danger ↵
  moves to a filled Deny while Allow is a red outline with no key. Its
  refusal is a line inside it. The question tray (`QuestionPanel`) has
  step pills by header, a ghost Skip, the question at 14px, options as
  cards (a key chip, the label with a green "Recommended" badge, the
  description; picked: brand border and tint, filled chip, a check), a
  dashed "Something else" card that focuses the box, and Back and the
  answer button with its ↵ cap; the box below is the typed answer
  ([harness.md](./harness.md#in-the-chat)).
- **A long list's rows can skip layout off screen with `skip-offscreen`**
  (`content-visibility: auto`, remembering each row's drawn height), so a
  resize lays out only what is visible. The row clips its paint to its box:
  4px of padding on each edge, cancelled by the margin, keeps focus rings in, but
  anything drawn past its sides is cut, and popups must portal. The chat
  timeline uses it ([harness.md](./harness.md#the-timeline-mounts-its-newest-rows-and-holds-the-view-still)).
- **Every scroller fades its overflowing edges through `useScrollFade`**
  (`app/src/hooks/ui/useScrollFade.ts`; `syncScrollFade` in
  `app/src/lib/ui/scrollFade.ts` for non-React callers like the maths palette).
  It marks the element `data-scroll-fade="x|y|xy"` and `app/src/styles/scroll-fade.css` turns that
  into a mask, so no overlay and no background colour. Unchanged edge states
  skip style writes. Set `--scroll-fade` for a ramp other than 24px, and keep
  the scroller flush against what it sits on — padding between them leaves a
  visible gap under the fade.
- **A path that must stay on one line is a `Trail`**
  (`app/src/components/ui/Trail.tsx`): crumbs (a `label`, an optional `icon`,
  an optional `onClick` that makes the crumb a button) between `CaretRight`s,
  never wrapped and never folded into a "…". One that doesn't fit is a
  sideways scroller with no scrollbar, resting on its end so the place it
  leads to is in view, the cut edge faded by `useScrollFade`.
  `useTrailGlide` glides it to its start while the pointer is over it and
  back on leave: 700 ms across the whole overflow whatever the path's
  length, and the same share of that from part-way. A crumb focused from the
  keyboard is glided into view, so a clipped button can be reached, and a
  sideways wheel stops the glide and scrolls. Under reduced motion nothing
  glides: the trail scrolls, jumps to a focused crumb and returns to its end
  at rest. The text size is the caller's `className`; `quiet` leaves the last
  crumb in the line's colour and weight, and `data-current` marks it. The
  header's `Breadcrumb` is the other shape: it folds parents into a popover,
  and sizes its crumbs as `PaneTrail` does (11px parents, the page itself
  13px semibold), so a trail reads the same in the side panel as in the main
  pane.
- **Tables are full-bleed in `GridTable`**, header outside the scroller (or the
  bar runs down it). Alternate views are sibling `ViewTabs`/`PillTabs`, not a
  dropdown, over a fixed-height toolbar so switching never jolts the rows.
  A long grouped table whose rows are taller than its group headers pins
  each header while its rows scroll (`sticky top-0` on an opaque band, as
  `Group` in `app/src/components/settings/skills/parts.tsx` does) and passes
  `stickyGroups`, which leaves the scroller's top edge unfaded
  (`data-fade-start="off"`, read by `syncScrollFade`): a fade there would
  dim the pinned band. Such a band is told from its rows by its fill, the
  display font, a filled glyph and a count pill, not by size. In a
  `GridTable` it is `TableGroup` (`app/src/components/ui/table/`): 34px, a
  caret in the left gutter so the mark lines up with the rows' glyphs, and
  an optional `+` at the right end, a sibling of the fold button. The Tasks
  and Projects lists use it; their rows are 38px with `PropertyButton` cells
  ([projects.md](./projects.md#the-universal-view)).
- **Thumbnail grids are `MediaGrid` of `MediaTile`s**
  (`app/src/components/ui/layout/MediaGrid.tsx`): `auto-fill` columns of
  240px or more, gaps in `--media-gap-x`/`--media-gap-y`. A tile is one
  button (picture, title, facts); a badge, a length in the `corner` and a
  progress bar are plain marks on the picture, and its one control,
  `action`, is drawn over the picture as the button's sibling. A run of
  consecutive cells is tinted as one shape with `MediaRunCell` and
  `gridRunEdges`, the column count read by `useGridColumns`. A change to
  the cells that one press makes is animated with `useGridMotion`: moved
  cells glide, new ones are dealt out of the cell they follow and removed
  ones fade where they were
  ([studio-page.md](./studio-page.md#videos-and-the-detail)).
- **Row lists use `ListCard` as a flat divided stack**, without a card border
  around the rows. A page adds a card only when the content itself calls for one.
- **Filters are pills over popovers** (`FilterPopover`, brand-tinted while
  narrowing); a multi-select is a `FilterChecklist` (an option may carry the
  glyph its rows draw, before the label, with the count on the right), and the
  applied values sit under the toolbar as `FilterChips` — one line that scrolls
  with faded edges, never wraps. Inside a popover, `ChipRow` + `ToggleChip` do
  the same for a row of toggle chips; a long single-choice list sits in
  `FilterList` (fixed max height, `overflow-y: scroll` so the gutter is always
  reserved). Rows draw keyboard focus inside their bounds, so the list
  cannot clip the highlight when the popover focuses its first option.
  The outline "Filter" pill with a funnel, brand-tinted with "(2)" for the
  filters that narrow, is `FilterButton`. Over a 320px popover of
  `FilterSection`s of toggle chips ending in `FilterReset` it is a
  `FilterMenu` (Settings → Skills and MCP; a chip there carries the glyph
  its rows draw). Tasks and Projects put a `PropertyMenu` of fields behind it
  instead ([projects.md](./projects.md#the-universal-view)), and show what
  is applied as `SentenceChip`s in a `SentenceChipRow` under the toolbar:
  a 28px outline pill split by hairlines into `[icon] Field | operator |
  values | ×` (the × a `ChipRemove`), then Clear. Only a part that changes
  something is a `ChipPart` button; a fixed operator is plain text, so
  nothing looks clickable that is not. The row wraps rather than scrolls
  and is not drawn while nothing is applied.
- **Settings, subjects, Chat, Drive, Tasks and Studio share one nav column**, `SideNav`: a 208px column
  on the window's `background` beside the page, a pinned header, rows with a
  16px icon and the active row filled, never an underline strip, and
  `SideNavSearch`, the pill search field under the header. Rows that are not
  links take its exported row classes. `SideNavShell` and `useSideNavPanel`
  own the responsive behavior ([shell.md](./shell.md#page-navigation-overlays-narrow-panes)).
  The subject, Chat, Drive, Tasks, Studio and Revision columns are drag-resizable and
  fold away to nothing (`useResizablePanel`, width and fold remembered) from
  ⌘⌥B, from `SideNavCollapseToggle` at the start of the
  page's 48px header row, beside its title, or by dragging it narrow. The
  toggle takes the panel itself; `useSideNavPanel` binds ⌘⌥B and names it in
  the panel's `shortcut`, so every toggle's tooltip shows it. While it
  folds or unfolds, and while folded, the column's content keeps its open
  width and the easing edge only clips it, so no row reflows or repaints per
  frame; labels fade with the fold (`SIDE_NAV_FOLDS`). Its seam is a line
  drawn over the right edge, not a border, whose width snaps to device pixels
  at a fractional zoom and left the held content a pixel off where it settles. Drag samples are coalesced
  into one width update per animation frame; release applies the last sample
  even before that frame arrives. The width and fold are saved to storage
  only after dragging ends, so synchronous storage stays out of the resize
  loop. Unmounting cancels the pending frame and clears the drag cursor.
  `SideNavSearch` takes a `className` for its wrapper where it shares a row
  (Chat's column puts the new-chat button beside it).
- **A multi-line list row reads as three levels** (T3's sidebar; Chat's
  thread rows, search results and recent list, `threads/rowType.ts`): a
  11.5px muted meta line, a 13.5px title (`font-medium text-foreground`
  when it wants attention, `text-foreground/80` when read), and a 12.5px
  preview in `text-muted-foreground/85`, so a read title stays a clear step
  above the preview in every theme. Rows are tight inside (6px top, 7px
  bottom, no line gap) and 2px apart; a Subject group's heading has 16px
  above and 4px below.
- **A nested list row sits under its parent's row** (Chat's subagents,
  `threads/list/ChildRows.tsx`): a 24px fold line in the meta level (a caret
  that swaps between two icons, never rotating, and the count in
  `tabular-nums`) is a sibling of the row's button, never inside it. Open,
  the children are indented 15px on a `border-subtle` hairline guide and drop
  the meta line their parent already shows. The body eases in a
  `Fold`, which carries `will-change-[opacity,transform]`; the fold
  line and each child join and leave with `row-presence`.
- **A page's header row is navigation only**: the nav toggle, a way back
  where there is one, the trail (`PaneTrail`, `PaneBreadcrumb`) and the
  title's muted `meta` (a count such as "4 projects", a picture's
  "4032 × 3024", in `tabular-nums`).
  Every control lives below it, at the right end of the page's row under the
  header (a tabs row, a search and filter row, the PDF's toolbar); a page with
  no such row gets `PaneToolbar` (`app/src/components/tabs/PaneHeader.tsx`),
  36px with a hairline under it, its own content on the left and the
  controls at its right end. A lone icon button with no row to join (Chat's
  Thread info, a synced page's Open original, a task's menu) floats over the
  top right corner of the page's body in `PaneCornerAction`, glass like the
  PDF's zoom pill, and only the pill takes clicks. So the side panel's header
  is the same switcher, trail, expand and × on every page, and a page's rows
  look the same in either pane.
- **Subject tabs share `SubjectPage` for width and gutters** under
  `SubjectLayout`'s header row (the toggle, the subject crumb, the tab's
  name) and beside the subject's nav column, `SubjectLoading` for skeleton
  rows and `SubjectEmpty` for the empty view. Per-tab content and actions
  stay with the page. Files is the one tab that draws its own header row:
  Drive's browser, whose 48px header holds the toggle and the trail from
  Files; its folder search and New are at the right end of the toolbar
  under it, after the filters.
- **View preferences use `useStoredState`**, with readers that own defaults and validation; `useStoredSet` keeps collapsed group keys. Storage failures leave the live view usable.
- **Toasts are allowed for short notices that need nothing back**: top
  centre, dismissed by themselves after a few seconds (paused while hovered),
  with a × ringed by the countdown. A failure or anything that asks for a decision stays inline where
  it happened. The one toast with an action is the delete's: "Moved to
  Trash" with **Undo** (and ⌘Z where the delete was made), in place of an
  "are you sure" dialog, since the delete only becomes final when the toast
  closes. It never stays past 30 s however long it is hovered, a failed
  Undo says why inside it, and it closes when Rust makes the delete final
  another way
  ([frontend.md](./frontend.md#a-delete-goes-to-the-system-trash-with-undo-until-its-toast-closes)).
  The one failure not said inline, the owner's choice: a failed **Save to
  Drive…** in chat leaves the offer as it was, with the reason only in its
  tooltip, on a control some rows show only on hover, since saving is only
  ever an option ([harness.md](./harness.md#saving-a-chat-output-to-drive)).
  **No bottom progress bars** — background jobs surface in the
  sidebar, as a dot on their rail item (brand and pulsing while work runs)
  ([shell.md](./shell.md#the-sidebar-is-an-icon-rail)); browser downloads use
  their [toolbar list and Save dialog](./viewers.md#downloads-wait-for-a-destination-while-their-bytes-arrive).
  News is said in place: in the card, on a line by the control, or in a
  `BannerLane` card.
- **Every toast uses `Toast`** (`app/src/components/ui/Toast.tsx`), whose
  first use is Groq's allowance after a dictation (`GroqUsageToast`,
  [harness.md](./harness.md#dictation-adds-an-editable-message-to-the-draft)).
  It is portalled to the body and fixed at
  the top centre, below the tab strip and the page's 48px header row, so it
  never moves layout or covers a title: a
  `popover` card with a hairline border, `rounded-xl` and `shadow-lg`, 21rem
  wide at most unless the caller's `className` reshapes it (Groq's and the
  delete's `DeleteToast` are content-wide pills). It springs in and out from its top edge
  (`popup-motion`, below), is `role="status"` with `aria-live="polite"`, closes
  after 6 s with the timer paused while hovered or focused, on Escape or
  its `ToastClose`, and only the newest stays open. `ToastClose` is the ×
  inside a ring that drains clockwise over those 6 s and holds while the
  timer does (`toast-countdown`, a stroke animation, so no layer of its own).
  No placeholder UI, section-header icons or filler; stat cards only where
  the figures are the point (Home's Activity). The one section header with
  a glyph is a pinned table group's band (Settings → Skills and MCP), where
  it is part of what sets the band apart from the rows under it.
- Slugs display through `humanizeSlug`, Canvas codes through `displayCode`
  ("MULT20015", not "MULT20015_2026_SM2"), both in `app/src/lib/format/format.ts`.

Subjects and projects share `CatalogueIcon` and the searchable `IconPicker`
under `app/src/components/ui/icon/`. The catalogue loads only for a stored
custom glyph or an opened picker; Book and Cube defaults stay in the startup
bundle. `main.tsx` awaits that catalogue before its first render when either
identity store has a custom icon. The grid mounts only while open and shares
the same cache. Palette, `PERSONAL_COLOR` and partial-reset rules live in
`app/src/lib/ui/iconPreferences.ts`; subject preferences keep their existing
`oculus-subject-icons` key. One colour resolver (`resolveSubjectColor` and
`assignAutoColors` in `app/src/lib/ui/subjectColors.ts`, backed by
`useSubjectIconStore`) drives `SubjectIcon`, `ProjectIcon`'s default, the
calendar and Home's Activity chart: a student's pick wins, otherwise each
term's subjects take distinct automatic colours from `AUTO_PALETTE` in stable
order (falling back to the display-code hash past seven), keyed by `iconKey` so
a course keeps one colour across terms, and Personal defaults to neutral grey.

Every `BreadcrumbItem` requires an icon, shown both inline and in the parent
popover, including side panels. Subject categories use their navigation row's
glyph; subject and project crumbs retain their custom identity icons.

## A search field's correction is one line, not a toast

`DidYouMean` is the one "Did you mean **partial** fractions?" for every search
field: a whole-line button (`h-8`, 12.5px) in the brand colour with the changed
words bold, and the key that also takes it as a `KeyCap` on the right (Tab in
the Search tab, whose results list owns Enter and the arrows). It sits
between the field and the list, in the popup's own padding. A suggestion needs
a decision, so it stays inline; a toast would leave. In a container under 240px
(the lecture dock) it is a 24px pill showing only the corrected words, the
sentence in a `Tooltip`. The caller renders it only when `useDidYouMean`
returns a suggestion; the rules are in [shell.md](./shell.md#search-is-one-module-behind-two-surfaces).

## A Search tab row inks its title instead of filling

The Search tab's pages list their choices as `NavRow`s
(`app/src/pages/search/NavRow.tsx`, the look in `app/src/styles/search.css`),
not as `accent`-filled rows; Ed Lessons' search results (`LessonResults`)
take the same look. A row has no fill and no side bar: the hovered or
focused row's title goes `foreground` and medium, the other rows in its
`sr-list` ease back to `ink-700`, a ↵ key cap appears on it, and only
keyboard focus draws a 1px `brand` outline. Rows are real buttons, so focus
moves with the arrows and a screen reader follows; the list is one Tab stop
(`NavStop`). The narrow layout reads the pane's container (`@container/pane`):
under 440px a row's right-hand column moves under its title and the key cap
goes. A row outside an
`sr-list` never eases back, so wrap every list in one. The keys and each
mode's rows are in [shell.md](./shell.md#the-search-tab-is-a-page-the-glass-icon-and-k-open).

## A list page's toolbar holds Filter and Display

Tasks, a project's tasks and Calendar put one `PageToolbar` under their
`PageHeader`: a `lead` (Tasks' search, the calendar's period), then the
page's controls at the row's end, `end` (a New button) after them outside
their scroll, and `chips` (the applied filters) as a second row. When the
pane cannot fit lead and controls on one row (52rem; 56rem with
`stack="wide"`, the calendar's wider set), the lead takes a row of its own
and the controls sit under it in a strip that scrolls sideways with faded
edges (`styles/toolbar.css`, container `page-toolbar`). `ToolbarKey` draws a
pill's key and drops out under 30rem; a page with no list keys draws none.

Filter is `FilterButton` over a `PropertyMenu`; with one field it opens
straight on that field's values (Calendar's subjects), with several on the
field list (Tasks). A subject is listed with `subjectPickerItem` and
`personalPickerItem`, past terms folded under `PAST_SUBJECTS`, and drawn in
a chip with `SubjectValue`. Display is `DisplayButton` over a 320px popover
of `DisplayRow`s (`Segmented` choices, switches, toggle chips) ending in
`DisplayReset`. Which menu is open is `useToolbarMenus`, so a list key can
open one. What Display chooses is one JSON object read field by field with
`useStoredState` (`oculus-tasks-display-v3`, `oculus-calendar-display-v1`).

## A property is picked from a PropertyMenu

`PropertyMenu` (`app/src/components/ui/picker/`) is the one picker for a
property's value (a status, tags, a project, a date): a search field over a
list, on a portalled popover of fixed width (264px unless `width` says) that
never grows and keeps 8px clear of the window's edges. The list is a flex child capped to the room the popover has and
scrolls inside it with `useScrollFade`; ten rows fit without scrolling. The
field sits on `surface` with the picker's key as a `KeyCap`
(`app/src/components/ui/KeyCap.tsx`); rows are 30px, `accent` when active:
a checkbox in a multi picker (a dash for a value some of a selection hold),
the glyph, the label with the matched part bold, a muted `tabular-nums`
hint, a check on a single picker's value, the number key. A section is a
muted heading where `section` changes; `disabled` greys a row and says why
under its label, wrapping rather than cut short; `tone: "danger"` draws it in `destructive`. The logic is
pure functions in `usePickerList.ts` (`pickerRows`, `pickerKey`), unit
tested in `app/tests/components/ui/picker/`.

| Prop | Does |
| --- | --- |
| `items` | `PickerItem`s: `id`, `label`, `icon`, `hint`, `keywords` (matched too, e.g. a subject's name for its code), `section`, `tone`, `disabled`, `searchOnly` (listed only when a query matches it) |
| `value` + `onPick` | A single picker: a pick writes and closes, picking the current value only closes; `onPick` returning `false` keeps it open |
| `value[]` + `onToggle`, `mixed` | A multi picker: a pick toggles and stays open; `mixed` values draw a dash and toggle on for all |
| `onCreate` | `Create "query"` ends the list when no label equals the query; a rejection is shown in the menu |
| `numbered` | 1–9 on the first nine rows while the query is empty |
| `parse` | Typed values (dates) for the query, listed first |
| `filter={false}` | Every item stays listed whatever the query; the query only feeds `parse`, and one that parses to nothing pickable leaves no row active, so Enter picks nothing |
| `foldable` | Sections folded behind a landable heading, such as Archived; a query searches them |
| `trigger` / `anchor` / `open` + `onOpenChange` | Opened by its trigger, or from outside (a row key, the bulk bar) and placed by another element |
| `view` + `onBack` | Content that replaces the field and list in the same popover (a calendar); Esc there calls `onBack` |
| `listKey` + `escapeTo` | A menu that swaps its items (Filter's fields, then a field's values): a new `listKey` starts the field and list afresh and focuses the field; Esc on an empty query calls `escapeTo` instead of closing |
| `placeholder`, `shortcut`, `fieldIcon`, `footer` | The field's text, its key cap and glyph; a line under the list (`PickerKeys` draws `↑ ↓ move · ↵ … · esc`) |

**Keys**, all from the field, which keeps focus: typing ranks the items (a
label's start, a word's start, a keyword, then anywhere; ties keep the
caller's order) and drops the headings; ↑/↓, ⌃N/⌃P and Tab/⇧Tab move and
wrap, skipping headings and disabled rows, so Tab never leaves the list;
Enter picks; 1–9 pick a numbered row while the query is empty; Esc clears a
query, then closes and hands focus back to where it was when the menu
opened (the row that opened it by key, else the trigger); Backspace on an
empty query in a multi picker removes the last value. The pointer
highlights by moving, not by a still pointer under scrolling rows.

`PropertyButton` is its trigger: a borderless `<button>` with no chevron,
`surface` on hover, keyboard focus and while open. `compact` (28px) sits in
a 38px table row or the bulk bar; `row` is a properties-column line with a
62px muted `label`. An `empty` one keeps its muted `placeholder` ("+ Tag",
"Set due") invisible until hover, focus or open. Being a plain button, it
sits beside a row's link as a sibling, never inside it.

Status, Tags, Project and Tasks' Filter are built on it
([projects.md](./projects.md#the-universal-view)), as are a project's
Status and Subject. Use it for a property
with more than a handful of values, or whenever keys and search matter. A form field with a few fixed choices stays a `Select`
(`select.tsx`); narrowing a list stays a `FilterPopover` of toggle chips.

## A list answers single keys

`useListKeys` (`app/src/hooks/ui/useListKeys.ts`) binds keys such as J/K, S
or Enter on a list's own element, never the window. Only events from inside
that element arrive, so two lists on screen (a page and the side panel) each
answer for themselves, and a portalled picker's keys never reach the list.
A binding names `key` (`KeyboardEvent.key`, letters in either case, `Space`),
and `shift` or `mod` (⌘ on macOS, ⌃ elsewhere) when they must be held; a
`run` returning `false` lets the key go on to the browser. The match
(`matchListKey`, `keyTarget`) is pure and unit tested. It never takes:

- typing: an input, textarea, select, contenteditable or CodeMirror target;
- a key inside an open popover, menu or dialog;
- a key held with ⌘/⌃/⌥ that its binding does not ask for, or one an IME is
  composing;
- Enter and Space on a button or link inside the list, which keep their own
  click.

The list holds which row is focused as state and draws it as an inset 2px
`brand` bar on the left with a `surface` fill (`shadow-[inset_2px_0_0_var(--color-brand)]`),
which moves nothing; a focused `TableGroup` band (`focused`) takes the same
bar. A key's move scrolls the row into view with `revealInScroller`
(`app/src/lib/ui/scrollWithin.ts`), which moves the list's scroller only and
clears a sticky band over the rows. The Tasks list's keys are in
[projects.md](./projects.md#the-tasks-list-answers-keys).

## Gotchas

- **Drag in-window on pointer events via `usePointerDrag`** (tab strip,
  `ViewTabs`, the sidebar rail, chat groups, boards and tables via `useCardDrag`); HTML5 DnD only
  for leaving the window, and for Drive's entries, whose drags cross from the
  browser to the tree in the nav column (`app/src/lib/drive/drop.ts`).
- **Every in-window drag scrolls at the edge** (`edgeScroll`): held in the
  56px band at a scroller's edge, or past it, the innermost scroller that can
  still move takes the scroll, eased in towards the edge. A drag measures its
  rects once at lift, so it adds the scroll travel since (`EdgeScroll.of`)
  rather than re-measuring. A new drag surface wires it in too. WebKit scrolls
  nothing during an HTML5 drag either, so `watchHtmlDragScroll` (installed in
  `App.tsx`) edge-scrolls every one from window `dragover`, over the scrollers
  under the pointer and those the drag started in.
- **HTML5 drag needs `dataTransfer.setData()`** or WebKit cancels it silently,
  and `preventDefault()` on `dragstart` cancels it outright — see the drag-out
  in `dragAsMarkdown` (`app/src/lib/markdown/selection.ts`), wired up in
  `app/src/components/harness/timeline/Timeline.tsx`.
- **A text selection pre-empts an element drag in WebKit** — hold it off with
  `DRAG_SURFACE`, or a press on a card's text selects instead of lifting.
- **`usePointerDrag` captures only past the threshold** — a capture on the
  press retargets the `click`, so a button inside a draggable header never fires.
- **Never `preventDefault()` on `pointerdown`** — WebKit builds `click` from a
  mousedown/mouseup pair, so the click dies; cancel `pointermove` instead.
- **`ViewTabs` swaps on the leading edge, `TopTabBar` on the centre** — with
  clamping, a centre never passes an equal-width end tab.
- **Finder drops are webview events**: listen on `getCurrentWebview()` (a window
  listener never fires) and measure the scale, since the position is in points
  despite `PhysicalPosition` (`app/src/hooks/gestures/useFileDrop.ts`).
- **Never put `block` on a `line-clamp-*` element** — the clamp needs
  `display: -webkit-box`, and Tailwind emits `.block` after `.line-clamp-2`,
  so `block` wins and the text runs to its full length. The utility sets its
  own display, on a `span` too (`SkillRows.tsx`).
- **No `md:` text size on a base field** — variants emit after plain utilities,
  so `md:text-sm` beats every call-site size; `input.tsx`/`textarea.tsx` carry
  one `text-[13px]`.
- **Every base reset in `app/src/styles/base.css` goes inside `@layer base`** — unlayered CSS
  beats every utility, killing `border-*` and `select-*` app-wide.
- **WebKit only reads `-webkit-user-select`** — the unprefixed property is
  ignored, and the dev server doesn't autoprefix (only the production build
  does), so hand-written CSS writes both and inline styles set
  `webkitUserSelect`. The `select-*` utilities already emit both.
- **Page zoom, never CSS `zoom`** — in a CSS-zoomed subtree WebKit mixes visual
  pointer coords with layout rects, breaking popups and drags.
- **Convert rect px to scroll px with `zoomScale`** (`app/src/lib/ui/scrollAnchor.ts`):
  `scrollTop`/`scrollLeft` are layout px, so a distance measured in rects
  or pointer coords is divided by the scroller's rect-to-layout ratio
  before it scrolls. Where page zoom leaves rects unscaled the ratio is 1;
  `useZoomPan` treats a gap under a pixel between a rect and the rounded
  `offsetWidth` as 1 too, or a far anchor drifts by pixels.
- **Zoom and pan go through `useZoomPan`** (`app/src/components/ui/lightbox/`),
  the lightbox's and the picture viewer's one engine: inputs (⌘-wheel,
  pinch as `gesture*` events, buttons, keys, double-click between fit and
  100%) move a target the painted scale eases to, the point under the
  pointer holds still, and the pan is the scroller's own scroll. It scales
  by a `transform` for live DOM (a diagram) or by the content's own size
  for an `<img>` (`scaleBy: "size"`), which then decodes and draws at the
  size shown. The size readout is a span the engine writes, so a zoom frame
  renders no React; `ZoomSteps` draws it with − and +, as the PDF's pill
  does.
- **`cqw` in a registered custom property is wrong under page zoom** —
  WKWebView resolves it to zoom times its size inside an `@property`
  `<length-percentage>`, so a `transform` built from it lands short: in a
  260px box a strip moved by `calc(100% - 100cqw)` had its end cut off by 39px
  at zoom 1.15 and 78px at 1.3. Position a clipped strip by scrolling it, in
  the scroller's own numbers (`scrollLeft`, `scrollWidth`, `offsetLeft`), as
  `Trail` does. A scroll offset is a whole pixel and zoomed content is not:
  reach the end by writing `scrollWidth` and letting the engine clamp, and
  leave a pixel of padding after the last item.
- **No native colour inputs** — `<input type="color">` opens the OS panel
  and has no alpha; use `ColorField` (`app/src/components/ui/color/`), whose
  pad and strips measure the pointer as a fraction of their own box, so page
  zoom cannot skew them. Its popover stays inside the viewport with a 12px
  collision inset and scrolls when height is limited. Controls on a left edge
  can open it to the right with start alignment.
- **No native date/time inputs** — segmented hover, an OS picker in Buddhist-era
  years, and a half-typed value reads empty. Use
  `app/src/components/projects/fields/DatePicker.tsx` (typed dates, quick picks)
  or `app/src/components/projects/fields/DateTimeField.tsx`, both on
  `DateTimePanel`'s calendar; bare `type="time"` is fine.
- **`scrollIntoView` scrolls the shell too** — every `overflow: hidden`
  ancestor moves with the scroller, so a jump to a row slides the whole app up
  under the window, toolbar and tabs gone. Set the scroller's own `scrollTop`:
  `centreInScroller` (`app/src/lib/ui/scrollWithin.ts`) centres an element in
  its nearest scroller; `revealInScroller` scrolls it the least to show it. `block: "nearest"` on a row already in a list is safe.
- **`scrollbar-gutter` is a no-op in WebKit** — reserve the gutter with
  `overflow-y: scroll` (`page-scroll`, `GridTable`, the lightbox, every chat
  timeline's scroller), or a fold that starts the overflow narrows the column.
- **A hover-revealed trigger opens a non-modal menu** (`modal={false}`, as
  `RowMenu` does). A modal Radix menu sets `pointer-events: none` on the body,
  and after it closes WebKit leaves the row un-hovered until the mouse moves,
  so whatever the hover hid flashes back.
- **Icons jitter half a pixel when a layer is promoted or dropped** — recurring.
  At a fractional page zoom (1.1, 1.3) WebKit re-snaps content by half a device
  pixel whenever an element gains or loses its own compositing layer, so icons
  step on a hover, a fade or an expand while the text beside them stays put.
  Known triggers: a scroller that only starts to overflow after something
  expands (`SwitcherList` in `app/src/components/subjects/nav/SubjectSwitcher.tsx`), and anything that transitions
  `opacity` or `transform` — a hover-reveal button (`MessageActions` in
  `app/src/components/harness/timeline/`, `ThreadRow`'s delete), a caret that fades and rotates, the
  label fade `SIDE_NAV_FOLDS`, and a side nav's fold settling. All carry `will-change`, which keeps the layer on
  from the start. Whole-pixel row heights do not help. **Every new
  `transition-opacity` / `transition-transform` on an icon, or on a row holding
  one, gets `will-change-[opacity]` (or `[opacity,transform]`)** — grep for
  `transition-` before finishing UI work, and check at zoom 1.1 and 1.3, not 1.0.
  A rounded `overflow-hidden` ancestor also needs `will-change-transform`
  when its children composite: the share-link field keeps its clip promoted
  through hover and the native share button's disabled fade. Promoting only
  the buttons or their SVGs leaves the ancestor's clip free to re-snap.
  A `mask-image` switched on by hover is a trigger too: keep the mask on and
  move its stops instead (`under-actions`, under a thread row's ⋯).
- **Every popup moves with `popup-motion`** (`app/src/styles/utilities.css`):
  menus, context menus, popovers, tooltips, hover cards, selects, dialogs, the
  toast and Chat's floating thread info card. It opens on a spring with a
  slight overshoot and closes on a critically damped one, scaling towards its
  trigger (Radix's `--radix-popper-transform-origin`) while a short fade
  hides it; reduced motion keeps only the fade. The class keys off
  `data-state`, so a Radix content just takes the class; anything else sets
  `data-state` and `--popup-origin` itself and stays mounted for the 110 ms
  exit (`usePresence`). Don't add `animate-in`/`zoom-in` classes to a popup.
- **Everything that expands or collapses eases like Chat's "Worked for"
  fold**: height, a fade and a 4px drop, 200 ms open and 160 ms shut on one
  ease-in-out curve (`useFoldMotion`), with nothing under reduced motion. A
  disclosure's body is a `Fold` (or a `CollapsibleContent`, which is one),
  never `{open && …}`: it keeps drawing what it last showed through the
  close, so the caller may drop its content at once. Space between header
  and body is the `Fold`'s padding, not a parent's `gap` or a child's margin,
  or it jumps at the ends. Inside a `divide-y` list the `Fold` is one more
  sibling, so it takes `divide-y` itself for the rows it holds. A Show more,
  whether a clip (`max-height` while folded) or a list that grows by a page
  or slices to its first rows, calls `useClipMotion`'s `animateNext` before
  it flips, on the element whose height changes. A caret rotates (`transition-transform
  will-change-transform`) unless its row swaps two icons on purpose (Chat's
  subagent fold, Drive's group headings and tree).
- **A list row joining or leaving moves with `row-presence`**: its height
  grows from nothing as it fades in (`@starting-style`, only on
  `data-enter`, so the first draw doesn't animate) and folds back as it fades
  out (`data-state="closed"`), with no transform. Its one child is the clip
  and takes no padding, or a closed row keeps the padding's height and snaps
  it away on unmount; pad a grandchild. `useRowPresence` in
  `harness/threads/list/` keeps a leaving row in place through its 200 ms
  exit; Chat's draft rows and their divider use it. The height is laid out on
  the main thread each frame (the fade is not), so start the store change a
  leave sets off after the fold, not with it, as the draft rows' Discard does.
- **Never `transition-all`** — inactive tabs hide with `visibility: hidden`
  (`app/src/components/tabs/TabPane.tsx`), and `all` transitions the inherited
  `visibility` too: going hidden it stays `visible` for the whole duration, so
  the element ghosts over the next tab. List the properties instead
  (`transition-[color,background-color,…]`, as `Button` does).
- **Centre overflowing content with auto margins and `flex: none`**, not
  `justify-content: center`, which makes the start-edge overflow unreachable.
- **A right-click handler cancels `contextmenu`** — WebKit opens its own
  menu (Reload, Inspect Element) on any right-click nobody cancels, as the
  rail's right-click (`openRailInNewTab`) does.
- **Never nest a `<button>` in a row that is a button** — WebKit drops the inner
  clicks; use `RowAction` (`app/src/components/ui/RowAction.tsx`).
- **An icon-only control is named by the app `Tooltip`** (`app/src/components/ui/tooltip.tsx`),
  never a native `title`, which waits a second and draws the system's bubble;
  it keeps an `aria-label`. A popover's trigger nests in the `TooltipTrigger`
  (`TooltipTrigger asChild` › `PopoverTrigger asChild` › the button).
- **A tooltip opens on hover and on keyboard focus only.** `TooltipTrigger`
  holds Radix back from opening on a focus that did not follow Tab or an
  arrow key, so the focus a closing menu, popover or dialog hands back to its
  trigger shows nothing. Without that the tooltip stays up over the trigger
  until it blurs.
- **A chip's × is `ChipRemove`** (`app/src/components/ui/ChipRemove.tsx`), the
  tab strip's close button as a component: muted to foreground over a subtle
  fill, a colour change only. `TagChip` and the task page's `FileChip` use it, as
  a sibling of the chip's open action; its `group` reveal fades in on a wrapper
  that already has `will-change`, so hovering does not move the icon. Never
  fade the button's own `opacity`.
