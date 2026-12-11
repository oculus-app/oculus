# Sync — the scrape engine

One Rust engine scrapes Canvas, Ed Discussion and Echo360. It runs identically
inside the app (on a plain thread, reporting through Tauri events) and in the
`oculus` CLI (reporting to stdout).

`Engine::scrape` (`app/src-tauri/src/sync/engine.rs`) syncs up to four
subjects at once (`COURSES_IN_FLIGHT`) on scoped threads: each worker takes
the next subject in list order, so the current term's subjects start first,
and runs that subject's Canvas phases one after another, with its Ed phase
on a thread of its own from the moment the subject starts: Ed is another
service with its own limit, and needs nothing the Canvas phases make. The
subject waits for its Ed phase before its `complete` event, agent links,
saved manifest and file paths. Inside a subject the
network legs run beside its phases (requests sent ahead of the modules walk,
and every file and inline image downloaded on the run's download pool), while
the phases make every decision in their own order
([below](#modules-drive-the-scrape-and-every-body-feeds-one-link-crawl)).
Subjects write to their own `courses/<code>/` folders; what they share is
behind a lock: `file-manifest.json` and `file-paths.json` (below), the
download pool, the Office queue, keyd's one Ed session
([Ed](#ed-lessons-are-an-index-per-lesson-and-a-file-per-slide)),
`ed-courses.json` and the institution profile. A subject that fails, or
panics (in one of its downloads too), is logged as its own error and the
others carry on.

## Where

| Piece | Location |
| --- | --- |
| Canvas scrape engine (modules driver, link crawl, Office conversion) | `app/src-tauri/src/sync/` |
| A course's requests sent ahead of its modules walk; the run's download pool and byte budget; documents written as their downloads land | `app/src-tauri/src/sync/phases/prefetch.rs`, `app/src-tauri/src/sync/downloads/`, `app/src-tauri/src/sync/phases/writes.rs` |
| Canvas HTTP through keyd's `canvas` route: redirects, retries, pagination, streamed downloads, and the process-wide rate governor | `app/src-tauri/src/sources/canvas/`, `app/src-tauri/src/sources/canvas/governor/` |
| Ed Discussion: courses, threads, XML→md; its requests through keyd's `ed` route | `app/src-tauri/src/sources/ed/` |
| The process-wide Ed pacer every `ed`-route request waits at | `app/src-tauri/src/sources/ed/pacer/` |
| Ed Lessons: lessons, quiz questions, challenge settings, workspace zips, the index and slide renderers | `app/src-tauri/src/sources/ed/lessons.rs`, `app/src-tauri/src/sources/ed/lesson_md/` |
| A challenge workspace's download (connect, the live socket, the download ticket), unpack, path guard and prune | `app/src-tauri/src/sources/ed/workspace_api.rs`, `app/src-tauri/src/sources/ed/live.rs`, `app/src-tauri/src/sources/ed/workspace.rs` |
| Front matter on Ed files; Ed's category colours | `app/src-tauri/src/sources/ed/front.rs`, `app/src-tauri/src/sources/ed/palette.rs` |
| The Ed phase (one course resolve for threads and lessons), the lessons phase, and the challenge folders' mirror | `app/src-tauri/src/sync/phases/ed.rs`, `app/src-tauri/src/sync/phases/ed_lessons.rs`, `app/src-tauri/src/sync/phases/ed_workspace.rs` |
| Echo360 core | `app/src-tauri/src/sources/echo360/` |
| Echo360 Tauri commands, session cache, downloads | `app/src-tauri/src/lectures/commands.rs`, `app/src-tauri/src/lectures/mod.rs`, `app/src-tauri/src/lectures/downloads.rs` |
| Transcripts in lecture time: which timeline a VTT is on, converting and marking it; the one mapping between lecture time and file time | `app/src-tauri/src/sources/echo360/timeline/`, `app/src/lib/lectures/timeline.ts` |
| Canvas HTML → Markdown | `app/src-tauri/src/pages/md/` |
| Where every phase writes (`synced`, `SyncedKind`), lecture folders, and the category each file gets | `app/src-tauri/src/library/layout/` ([architecture.md](./architecture.md#one-module-owns-every-path-shape-in-the-library)) |
| App-side entry: thread + `AppReporter`; on-demand module videos and page embeds; one challenge workspace's Resync | `app/src-tauri/src/sync/scrape/`, `app/src/lib/ed/workspace.ts` |
| Headless DB writes, subject list state | `app/src-tauri/src/db/store/`, `app/src-tauri/src/sync/subjects.rs` |
| Sync trace writer, body recorder, summariser and offline replay bench | `app/src-tauri/src/sync/trace/`, `app/scripts/sync-bench/` |
| Chronological term ordering (`term_sort`) | `app/src-tauri/src/sync/terms.rs` |
| Agent docs written into the library | `app/src-tauri/src/agents/mod.rs` |
| Frontend sync page, its progress rows and one-line form, runner, options; lecture lists and calendars beside the scrape | `app/src/pages/tools/SyncPage.tsx`, `app/src/components/sync/progress/`, `app/src/stores/sync/syncStore.ts`, `app/src/lib/pipeline/syncRunner.ts`, `app/src/components/sync/SyncSettings.tsx`, `app/src/lib/pipeline/alongside.ts` |

## Scraping lives in Rust, never in a WebView

The engine is plain Rust on a thread because a hidden WebView is suspended by
macOS (see [architecture.md](./architecture.md)). Progress leaves through the
`Reporter` trait in `app/src-tauri/src/sync/mod.rs`: `app/src-tauri/src/sync/scrape/mod.rs`
emits Tauri events, the CLI prints. During an app sync run,
`app/src-tauri/src/sync/scrape/db_batch.rs` (`FileBatcher`) buffers file events
and commits `files`, `sync_run_files` and updated-PDF pipeline resets in batched
SQLite transactions (`db::store::upsert_files_batch`, up to 32 files or 150 ms
per batch, flushed before spreadsheet conversion and before `scrape-complete`),
emits `scrape-files-batch` (`{ events, removedIds }`) after commit, and spawns
that batch's PDF parses right after commit so every row exists before
`parse-status` or `record_pages` runs. One-off downloads (`canvas_download_video`,
`ed_resync_workspace`, `echo360_embed_download`) emit single `scrape-file`
events. A file announced as downloading (`scrape-file-start`) always ends in
`scrape-files-batch` (or `scrape-file` for one-off commands) or, when its download or
save fails, `scrape-file-failed` (`{ subject_id, relative_path, error }`, a
sentence that never carries the signed URL), each from the download worker
that fetched it. A subject's files download side by side, so different
files' events interleave in any order; every consumer keys them by
`relative_path` (the app's pipeline and `files` rows, the sync history, the
CLI's rows). A subject's downloads all land before it reports its next
Canvas phase, and its Ed files are written beside them, so a file line in
the CLI carries the phase the subject shows, which for an Ed file written
while the Canvas phases run is theirs. `app/src-tauri/src/sources/canvas/` is the
entire Canvas HTTP surface — redirects, retry policy and Link-header pagination
live only there, and both scraping and auth probing go through it. It holds no
cookie: every request to the Canvas host is a `forward` to keyd's `canvas`
route, which attaches the session and keeps it current from `Set-Cookie`.

Progress comes in two parts, so neither hides the other while subjects
overlap:

- **A phase's own counts.** Every `scrape-progress` event (`Progress`) is one
  subject (`course`), its `phase` and the phase's items: `done` of `total`
  and the item in hand as `label`. The engine names each phase as it starts
  with `0/0`; `announcements`, `assignments` and `modules` then count their
  items, `ed_lessons` the course's lessons and `ed` the board's threads (Ed
  threads are the long one, a minute past everything else for a big board).
  `home` and `files` only announce themselves, and the link crawl after
  `modules` sends nothing. `ed` is announced before the Ed course resolves,
  then lessons count, then threads. Ed's events (`ed`, `ed_lessons`) are
  held back while the subject's Canvas phases run, the latest replacing the
  one before, so a subject shows one phase at a time; when they end, the
  latest is sent and Ed's events flow from then on (`Tally::hold_ed` in
  `app/src-tauri/src/sync/tally.rs`). File events are never held. A subject's last event is `complete`
  (`0/0`), which fires whether or not it failed; a subject that failed has an
  `error` log naming it just before. A cancelled or expired run sends no
  `complete` for the subjects it stopped.
- **The run's subject count.** `Reporter::subjects(done, total)` is called as
  the run begins and after each `complete`, never going down and ending at the
  total for a run that finishes (`app/src-tauri/src/sync/tally.rs`). The app
  emits it as `scrape-subjects` (`{ done, total }`, with `runId` when a
  confirmed job owns the run, as `scrape-progress` has).

The frontend keeps a row per subject from these (`syncStore`,
[frontend.md](./frontend.md#sync-progress-is-a-row-per-subject)). `oculus run`
prints each subject's name once, when it starts, and keeps each subject's
phase and count: a file line carries the phase, its count for `modules`,
`ed` and `ed_lessons` (`120/403`), and the subject's short code while another
subject runs beside it; each completion prints a `complete` line with the
run's count (`2/4`).

## Redirects are followed here, not in keyd

keyd never follows a redirect, so `Canvas::get` and `Canvas::download_to`
follow up to five themselves. A `Location` on the Canvas host goes through
keyd again; one anywhere else (a pre-signed S3 `public_url`, a file CDN, an
Ed lesson PDF or workspace zip) is fetched directly without the Canvas
session, so it never reaches a second host. Each `Canvas` value (one per
run) keeps separate ureq agents for every file origin and timeout mode
(`transport::FileHosts`: a whole-request timeout for `Canvas::get`, a
per-read one for `download_to`) that keep up to 16 idle connections per
host, so a run's downloads reuse their TCP and TLS connections rather than
opening one per request. ureq keeps a cookie jar per agent, which the
workspace's `cookies` feature cannot turn off, so a file host is sent back
the cookies it set itself, and only for the rest of that run: the Canvas
session lives in keyd and never passes through these agents, and the next
`Canvas` starts with an empty jar.
A Link-header `next` is an absolute Canvas URL and is sent as its path and
query, escapes such as `%5B` untouched. The Echo360 launch page and the Canvas
legs of Ed's LTI walk use the same hop.

## A dead Canvas session ends the run

When Canvas rejects the cookie (a 401 that is not Canvas's own
`"unauthorized"`, or a redirect to the IdP or `/login`), an internal build's
keyd signs in again and retries once, so a rejection that reaches the app
means that sign-in was refused or failed; a published keyd returns the
rejection as it is
([auth.md](./auth.md#okta-automated-sign-in-is-internal-only)). Either way
`Canvas` raises `CanvasError::Expired(Option<SignInRefusal>)`, carrying the
sign-in's refusal when keyd named one (never, in a published build, where
`SignInRefusal` has no values). It keeps the first and fails every
later request the same way without asking keyd again, so a run is one sign-in
attempt, not one per file (keyd runs one sign-in at a time, so subjects
rejected together still cost one). Each worker checks it when its subject
ends: the first to find it logs one error naming that subject and the reason
and calls `Reporter::canvas_expired` (the app emits `canvas-auth-expired`,
which the sync page shows as "Canvas session expired during sync"; `oculus
run` marks the run failed and exits with the same text). No worker starts
another subject, the running ones stop at their next boundary (an Ed phase
too: its pacer waits check the session), and once all
are back `Engine::scrape` saves the manifest and file paths and returns how
many subjects were started. A cancel ends a run the same way. A Canvas outage is different: a 5xx or a failed connection is retried
and then logged per course like any other failure (as is any Ed failure: Ed
has its own token), and a probe reads it as `Unreachable`, never as an expired
session. With keyd not installed every request fails with a plain "oculus-keyd
is not running or not installed".

## Canvas requests are paced

Every `Canvas` client in the process — sync, calendar fetches, on-demand video downloads and LTI launch legs — shares one process-wide governor (`app/src-tauri/src/sources/canvas/governor/`). Downloads redirected onto a signed file host do not hit Canvas and bypass it.

- **In-flight cap and bucket model.** Canvas's per-user leaky bucket defaults to 700 units, refills at 10 units/s and reserves 50 units up front per in-flight request. The governor caps concurrency at 8 in-flight Canvas requests (400 units reserved at most, leaving 300 above the 100-unit safety floor) and models the bucket from the last observed `X-Rate-Limit-Remaining` header: before admitting another request, it waits until `estimated_remaining - 50 × (in_flight + 1)` reaches 100, counting the requests let through since that header. One that ends without a new header is charged 50 against the figure, which then refills like the bucket, up to 700. Observed headers always replace the estimate; deployments that send no rate headers are bounded only by the 8-request in-flight cap. Under sequential requests with a healthy bucket, the governor never waits.
- **What counts as a throttle.** Only HTTP 429, HTTP 403 whose body contains `Rate Limit Exceeded` (case-insensitive), or HTTP 403 with `X-Rate-Limit-Remaining` parsing to 0 or less is a throttle. An ordinary permission 403 (a locked module or hidden Files tab with a JSON body and positive remaining headroom) is never retried and keeps its skip meaning.
- **Shared pause and retries.** Both buffered (`Canvas::hop`, GET and POST alike — a throttled request was not processed) and streamed (`Canvas::hop_stream`) Canvas requests wait out and retry throttles up to 8 attempts inside `app/src-tauri/src/sources/canvas/transport.rs`. The caller releases its permit while waiting, and the governor holds every Canvas caller in the process for the refill time to `100 + 50 × (in_flight + 1)` when `X-Rate-Limit-Remaining` is known, else `Retry-After` or exponential backoff (2, 4, 8, 16, 30 s). Every wait polls the run's cancel flag and session expiry at least every 100 ms so cancellation or an expired session ends it promptly.
- **When Canvas keeps throttling.** If all 8 attempts are throttled, the request fails with `CanvasError::Throttled` ("Canvas is limiting requests — try again in a minute."). Sync phases surface that sentence as a warning or course error for the item rather than silently truncating a list or skipping a page, file or image; `Canvas::probe` reads it as `Unreachable`, never as an expired session.
- **Single-flight 404 session probe.** Concurrent API 404s share one `/api/v1/users/self` check (`Canvas::get_hop`) and wait for its outcome before retrying once on a 2xx or failing with `Expired`, instead of returning raw 404s while the probe is in flight.

## Ed requests are paced

Every Ed API request through oculus-keyd's `ed` route — `Ed::get`, `put`, `post` and the token's `renew` — waits its turn at one process-wide pacer (`app/src-tauri/src/sources/ed/pacer/`), shared by every `Ed` client: sync, the board and lesson views, and any courses syncing at once. Requests to other hosts (lesson PDFs on Ed's static host, a workspace zip) do not pass it.

- **Bucket and in-flight cap.** Ed publishes no rate limit. A recorded first sync was refused after about 294 requests in about 13.7 s, then let 9 or 10 through per 2.35 s: a token bucket of about 240 refilling at about 4.0 a second, whose 429 is a 61-byte JSON body with no `Retry-After`. The pacer's bucket starts full at 220 and refills at 4.0 a second, and at most 4 Ed requests are in flight at once.
- **A 429 anyway.** The refused request frees its slot and pauses every Ed caller in the process for 1.5 s (`Retry-After` instead when Ed sends one, clamped to 1–60 s); the bucket then refills from empty, and the burst halves for the rest of the process (never below 20). A 429 for a request sent before that pause began is part of the same overshoot and changes nothing. A refused request is sent again up to six times, then its 429 is the answer. The first 429 a client meets is logged once, with every header whose name starts `x-ratelimit`, `ratelimit` or `retry-after`.
- **Cancellation.** `Engine::new` hands `Ed::with_cancel` the run's stop check: cancelled, or the Canvas session dead; every pacer wait polls it at least every 100 ms, and a stopped wait fails the request with `cancelled`. A stopped Ed phase logs no warning. Nothing here is a timeout: a request waits as long as the pacing says.

## Every university request carries one User-Agent

Every request to the university's services — Canvas and Ed through
oculus-keyd's session routes, the Okta sign-in, Echo360, Ed's LTI walk, file
CDNs, the institution probe and Canvas-address check, and the in-app
browser's identity-provider session check — sends one User-Agent: the platform's
desktop browser string with ` Oculus` appended
(`keyd_core::user_agent::BROWSER`, `app/keyd/core/src/user_agent.rs`).
Their sites expect a browser, and the suffix says which client it is. The
app's direct requests take it from `app/src-tauri/src/sources/http.rs`
(`get`, `post`, `head`, `agent`); keyd's forward sets it per route
(`Route::user_agent`), and its cloud routes (Voyage, MinerU, Groq) send
plain `Oculus` (`user_agent::APP`), as does the oEmbed lookup.

## The current term is ranked, not compared as text

`list_courses` marks the newest term that still has available courses as
current; `oculus run` syncs it by default, `oculus list` marks it, and a
search with no named subject falls back to it. Canvas term names do not sort
chronologically (`"2026 Summer Term"` > `"2026 Semester 2"` as strings) and
mean different months in different places, so `app/src-tauri/src/sync/terms.rs`
gives each term a `YYYY-MM` key, `subjects.term_sort`:

- From the term's `start_at` when Canvas has one.
- Otherwise from the name: the first 19xx/20xx anywhere in it, and the month
  its words name — a season first (`"Summer Term 1"` is a summer term), then
  numbered semesters, trimesters, terms and quarters (as whole words, so the
  year in `"Fall Term 2026"` is no term number), then month names. Seasons
  follow the hemisphere (`Institution::southern_hemisphere`, from the hosts'
  country code): Summer opens a southern year and sits mid-year in a northern
  one. A month-named southern intensive (`"2026 June"`, July) ranks with
  Winter, and an unrecognised term sorts after every real one in its year.
- An academic-year range (`"2025-26"`, `"2025/2026"`) puts a term opening in
  the first half of a year — winter, spring, summer, or any numbered term —
  in the later year, so `"Spring 2025-26"` follows `"Fall 2025"`.
- Migration 45 fills the column for rows that have none from UniMelb's term
  names, since an install that predates the institution profile is UniMelb's.
  At every app launch `sync::subjects::backfill_term_sort_in_background` gives
  the rows still without one a key from their name (no `start_at`) with the
  profile's hemisphere, so another university's rows have a current term
  before their next fetch. If it runs before the frontend has applied
  migration 45, it logs the missing column and the next launch fills it.
  Every course fetch rewrites the column. Every reader — the frontend, the CLI —
  sorts by the column and ranks no names itself.

## Modules drive the scrape, and every body feeds one link crawl

- At the start of each course (before `home`), `fetch_file_listing`
  (`app/src-tauri/src/sync/phases/files.rs`) pages through
  `/api/v1/courses/<id>/files?per_page=100` once into a per-course `CourseCtx`
  (`FileListing`), recording whether every page answered 2xx or a 401/403/404
  ended pagination early; any other error is remembered without aborting the
  course. `fetch_file`, `fetch_image` (for same-course or `/api/v1/files/<id>`
  endpoints) and `place_file`'s `still_named` (when the listing is complete and
  holds the owner) read metadata from that cache and fall back to per-file
  requests on a miss. `CourseCtx` also memoizes resolved inline images for the
  run (one whose download failed is asked for again by the next body; one
  asked for while its download is still landing gets a download that stands
  behind it on the pool and tries again only if that one fails, as one image
  at a time would) and keeps `scrape_home`'s front-page payload so a module item or link to
  the front page writes `Course/Pages/<title>.md` without a second page GET.
- The modules listing names every module page and file before any is
  fetched, so `with_prefetch` (`app/src-tauri/src/sync/phases/prefetch.rs`)
  sends their requests ahead of the walk on up to eight threads per course
  (`PREFETCH_WORKERS`; the governor holds the process to eight Canvas
  requests in flight, so one course can fill it alone): each page not yet
  fetched (and not the front page `scrape_home` holds) and each file the
  course's listing does not describe, in module order. The walk takes each
  answer as it reaches the item, waits for one in flight, and sends the
  request itself for one never started or answered 5xx or not at all; a 4xx
  is an answer (a locked page's 403 is skipped as it would be). Nothing the
  walk would not ask for is asked, and nothing twice.
- Every file and inline image a course decides to download goes to the
  run's download pool (`app/src-tauri/src/sync/downloads/`): twelve workers
  for the whole run (`WORKERS`; the file host is not paced by the governor,
  each download's `public_url` request is). The course decides in its own
  order (the description, `place_file`, the manifest check, a video's line)
  and a worker does the rest: `public_url`, the file-host hops, the save and
  its event, a file's Office or spreadsheet follow-up, and the manifest.
  Each download first reserves the bytes Canvas declares from a 256 MB
  budget (`BUDGET`), granted in the order asked, so a file that does not fit
  waits and one larger than the budget goes alone. A course's documents
  (home, syllabus, announcements, tasks, pages and module TOCs) go into one
  queue (`phases/writes.rs`), each written as soon as the downloads it shows
  have landed without blocking unrelated paths behind a slow download (two
  documents at the same path strictly keep last-writer order): a TOC's file line reads its
  file's outcome (a failed download is a plain `_(file)_` line), and a page
  links a local image only if its download landed. The course waits for its
  downloads, then writes what is left, after the link crawl and again after
  the `files` phase, which ends its Canvas phases; its `complete` event, agent links and saved
  manifest and file paths come after. A download not yet started when the
  run is cancelled or the session dies is dropped unannounced; one under way
  finishes. Tests run a course with no pool (`with_download_workers(0)`) to
  compare against one request at a time.
- The engine walks each course's modules and fetches pages and files through
  them, writing everything under the subject's `courses/<code>/Course/`
  (`library::layout::synced`): `Files/`, `Media/`, `Pages/`, `Assignments/`,
  `Quizzes/`, `Announcements/`, `Modules/`, `Images/`, `Discussion/` (Ed
  threads), `Lessons/` (Ed lessons), `home.md` and `syllabus.md`. Canvas
  files land flat in `Files/`. A TOC or page links what it names relative to
  itself (`layout::link_between`: `../Files/x.pdf`, `../Images/<id>.png`).
- Every phase that converts an HTML body (home/syllabus, announcements,
  assignment/quiz descriptions, pages) reports the same-course pages and files
  it links into the per-course `LinkCrawl`, drained depth-first after the
  content phases with `seen` sets breaking cycles. Anything reachable from any
  scraped body lands on disk.
- The `files` phase, the last Canvas phase, runs after the link crawl when
  `SyncOptions.modules` is enabled. `scrape_file_listing`
  (`app/src-tauri/src/sync/phases/files.rs`) iterates the cached listing
  entries without requesting the listing again and downloads eligible non-video
  files even when nothing links to them from modules or scraped pages.
  It shares the crawl's file-ID set, so a file named in a module keeps that
  title. Listing entries supply the metadata directly and go through the
  same download, manifest and skip rules. A remembered listing error is logged
  as a warning.
- `SyncOptions` (announcements, assignments+quizzes, modules, Ed threads,
  Ed lessons) gates the phases; the app persists the choice from `SyncSettings.tsx`, the CLI syncs
  everything. The "Lectures" and "Calendar" toggles are not Rust phases and
  write only the database. Neither reads what the scrape writes (lecture
  lists come from Echo360, the calendar from Canvas's calendar API, paced by
  the governor with the scrape), so `triggerSync` starts them with the run
  (`startAlongside` in `app/src/lib/pipeline/alongside.ts`): each subject's
  lecture list, two subjects at a time, raising `LECTURES_CHANGED_EVENT` as
  each lands, and each subject's Canvas calendar, two at a time, raising
  `CALENDAR_UPDATED_EVENT` likewise ([calendar.md](./calendar.md)). On
  `scrape-complete`, `afterScrape` waits for the subjects still going, then
  syncs the other calendars and the export, which read every subject's rows.
  A subject that fails logs a warning and is not tried again. Cancel on the
  Sync page (`cancelSync`) and a cancelled `scrape-complete` start no further
  subject; those under way finish. A run that began without them (a
  confirmed job's) has them started at `scrape-complete`.

## Canvas HTML becomes markdown with a few kept tags

`app/src-tauri/src/pages/md/` converts every Canvas body. The renderer parses
raw HTML in a page and sanitizes it
([viewers.md](./viewers.md#one-markdown-renderer-serves-every-surface)), so
the output is markdown plus this contract:

- **Text never reads as HTML.** Every text node turns `&` into `&amp;` and
  `<` into `&lt;` (`app/src-tauri/src/pages/md/escape.rs`), so prose like
  `your <head> section` stays text. Code spans and `<pre>` fences are literal;
  so is an `amber-pre` code block, which becomes a fence even with no `<pre>`.
- **A `$` in text is always `\$`**, so remark-math never pairs currency
  (`$10 … $15`). Maths comes from two places only
  (`app/src-tauri/src/pages/md/maths.rs`): a Canvas equation image
  (`img.equation_image`) becomes `$<LaTeX>$` from its
  `data-equation-content` (else `title`, the twice-encoded src path, or `alt`
  minus `LaTeX: `), or a `$$` block on its own lines when it is all its
  `<p>`/`<div>` holds; and MathJax `\(…\)` / `\[…\]` in text become `$…$`
  and a `$$` block that splits its paragraph. Nothing is fetched, and
  equation images are never downloaded as images. A table cell keeps maths
  inline.
- **`<details>` stays HTML around markdown**:
  `<details>\n<summary>text</summary>\n\n…\n\n</details>`. The summary is
  plain text, since it shares the open tag's HTML block; the blank lines are
  what make CommonMark parse the body. Nested ones nest.
- **Show/hide widgets are collapsed `<details>`**, as the page shows them
  (`app/src-tauri/src/pages/md/widgets/`): a `uom-ui-accordion` /
  `uom-mspace-accordion` trigger with its panel, a `uom-ui-reveal` button with
  the `uom-ui-hidden-content` after it, each tab of a `uom-ui-tablist` with its
  panel (by `aria-controls`, else in order), and a Canvas `element_toggler`
  with the element its `aria-controls` names, rendered at the toggler. The
  paired body is not rendered again where it sits.
- **Other widgets:** consecutive `p.uom-ui-checkbox` become one task list
  (`- [ ] text`); a `table.uom-ui-tiles` becomes its cells' blocks, not a
  table; a `uom-ui-notice`, a Bootstrap `alert` or a block with
  `uom-ui-emphasise` becomes a blockquote, headed `> **Note**`
  (info/primary), `> **Warning**` (warning/danger) or `> **Tip**` (success)
  when the class names a kind. A `div` whose inline style has both a real
  border and a background and that holds block elements is an unlabelled
  blockquote; inline styles are otherwise ignored.
- **Videos Oculus can play become tags**, each with its open tag alone on a
  line after a blank one (a CommonMark HTML block), splitting any paragraph or
  indented under a list item; a table cell keeps one on one line. Every
  `title` is the iframe's, whitespace-collapsed, and left out when empty or a
  player's name (`Kaltura Player`, `YouTube video player`, …)
  (`app/src-tauri/src/pages/md/embeds.rs`):
  - `<echo-video link-id src title>` for an Echo360 LTI launch: `src` is the
    Canvas `external_tools/retrieve` URL made absolute, `link-id` the
    `linkId` inside its `url` parameter.
  - `<canvas-video file-id title>` for a Canvas
    `/media_attachments_iframe/<id>` player, whose id is an ordinary Canvas
    file; `title` drops the leading `Video player for `. The link crawl never
    follows it: the video is downloaded only on request.
  - `<web-video provider video-id hash title>` for a YouTube `/embed/<id>`
    or `player.vimeo.com/video/<id>` player with a well-formed id; `provider`
    is `youtube` or `vimeo`, and `hash` is Vimeo's `h` parameter, present only
    for an unlisted video.
- **Any other iframe becomes a named link**, `[<Label>: <title>](<src>)` or
  `[<Label>](<src>)` when the title is a player's name or the label itself
  (`app/src-tauri/src/pages/md/labels.rs`). A Canvas LTI launch is labelled by
  the tool in its `url` parameter (`H5P`, `Kaltura`, else `Canvas tool`;
  `Readings Online` for an `ERES_` title with no `url`); other hosts by
  provider (`Padlet`, `Survey`, `Google Form`, `Mentimeter`, `SharePoint`,
  `Echo360`, `Canvas media` for a legacy `/media_objects_iframe/`, …), else by
  the host without `www.`. One without an http(s) `src` is dropped.
- **Links are repaired** (`app/src-tauri/src/pages/md/links.rs`), and the link
  crawl reads the same repaired href: a `google.<tld>/url?q=` redirect becomes
  its target, a `mailto:` behind Canvas's origin loses the origin, and an
  unresolved `$CANVAS_…_REFERENCE$` takes the `data-api-endpoint` beside it
  when that names a course file or page (as a relative `/courses/…` path).
  A dead placeholder, or an `<a>` with no href, leaves only its text.
- **Pasted noise is dropped**: PDF.js text layers (`pdf-page-container`,
  `plv-text-layer`, `textLayer`), Ally score badges, Canvas's own
  `data-testid="message_title"` heading, and any image without a `src`.

A sync never resolves an embed: the tag in the page is the only record of it.

## A scrape scaffolds the agent docs

`Engine::scrape` writes the workspace's `AGENTS.md` (`.oculus/agents/`) once
per run, before any subject starts, then links each subject's memories into
the workspace's store as that subject completes (`link_course` in
`app/src-tauri/src/agents/links.rs`),
so a subject enrolled mid-semester is usable by a coding agent from its first
sync. The central copy is written first because the links are relative. A
subject with no folder is skipped, and a failure is a warning, never a failed
sync. `OCULUS-CLI.md` is rendered from the binary's command tree, so the run
cannot write it — see [cli.md](./cli.md).

## Files are fetched once and invalidated by their bytes

- `.oculus/file-manifest.json` (`library::paths::file_manifest_path`) maps
  Canvas file id → (`modified_at`, size); when the metadata call reports the
  same pair and the file is on disk at that id's path, nothing is downloaded.
  The run holds it in memory behind one lock, saved after each subject, in
  key order through a unique temporary file. The lock is never held across a
  request, and `CHOOSING` (below) is always taken before it, never after. A
  file enters it only once its bytes are on disk (an Office file once its
  PDF is), on the download worker that saved it.
- Bodies (pages, announcements, tasks and Ed lessons) are always re-fetched;
  the byte-compare in `library::paths::write_course_bytes` decides new/updated/unchanged.
  An Ed thread is re-fetched only when its listing entry changed
  ([below](#ed-lessons-are-an-index-per-lesson-and-a-file-per-slide)).
- An `updated` write purges the parse/embed artifacts
  (`library::paths::purge_parse_artifacts`) and the file's pages, so the parse re-runs.
- An `application/octet-stream` upload is judged by extension (`office_ext_of`, `is_video`; allowlists).
- `MAX_FILE_BYTES` (100 MB) skips any larger file except a video, which a sync never downloads.

## Each Canvas file keeps its own path

A subject can hold two Canvas files with one filename, or two names that
sanitise to one (`Week 1.pdf`, `week_1.pdf`). One id takes the plain path,
`Course/Files/<name>` (a video's is under `Course/Media/`), and any other takes
`<name>-<file id>.<ext>`. `Engine::place_file`
(`app/src-tauri/src/sync/phases/placement.rs`) decides, for the sync and the
video download alike, and records path → id in `.oculus/file-paths.json`
(`library::paths::file_paths_path`), so the order Canvas lists files in never
moves one. The map stays in memory per data dir behind `CHOOSING` (re-reading
and merging whenever the file changes on disk), releases the lock during Canvas
ownership checks and re-checks the owner afterwards, and flushes dirty entries
after each course, at the end of a run and after on-demand video placements.
Paths compare as the macOS disk does, ignoring case and Unicode form.

- The first id to ask takes a free plain path.
- When another id asks for a taken one, `still_named` checks the recorded owner
  in the course's complete file listing first, else asks Canvas for it.
  A file that is deleted, replaced (the old id answers 404 or as another file)
  or renamed gives the path up, so a re-upload overwrites it as an `updated`
  file. One that still has the name, or that the student may not read (401,
  403), keeps it.
- A suffixed file already on disk is that id's, record or no record.
- A plain path with a file and no recorded owner is settled by the manifest's
  sizes. An id whose recorded size matches the bytes takes it. An id that
  downloaded another size, where some other id recorded the size on disk, was
  overwritten: it takes its suffixed path and downloads again, and the bytes on
  disk stay for their owner. An id new to the library steps aside only for such
  a file that Canvas still lists under that name. An id that takes the path
  without its size alone proving the bytes are its own is dropped from the
  manifest, so it downloads again.

## Library source dates describe activity at Canvas and Ed

Migration 62 adds nullable `files.source_created_at` and
`files.source_updated_at`. `app/src-tauri/src/sync/dates.rs` normalizes valid
RFC 3339 timestamps to UTC ISO 8601 with millisecond precision (what WebKit's `Date` parses); missing
or malformed dates are unknown, never the sync's clock.

| Library row | `source_created_at` | `source_updated_at` |
| --- | --- | --- |
| Canvas file (including downloaded module videos) | Later of `created_at` and `unlock_at`, using whichever is known | `modified_at`, else `updated_at` |
| Canvas page or front-page home | Page `created_at` | Page `updated_at` |
| Announcement | `posted_at`, else `created_at` | Same as creation |
| Assignment or quiz | `unlock_at`, else `created_at` | `updated_at` |
| Ed thread | Thread `created_at` | Latest answer/comment `created_at`, including nested comments; NULL without replies |
| Ed lesson, module, student document/whiteboard/notebook/upload | NULL | NULL |

The course API's `syllabus_body` and description-only home have no
content-specific timestamps, so their source dates stay NULL; course creation
and updates do not date those bodies. A syllabus saved as an ordinary Canvas
page uses that page's dates. Ed post edits, endorsements and user-profile dates
never count as reply activity.

Every file event carries the dates, including manifest skips and
byte-identical bodies. Both batched sync commits (`db::store::upsert_files_batch`,
used by the app's `FileBatcher` and the CLI) and the frontend's `upsertFile`
(for one-off `scrape-file` events) write them on every event, independently of the
content-change flag, so the next sync backfills existing rows without
re-downloading unchanged files or changing `first_seen_at` and
`content_changed_at`. Unknown incoming dates preserve known values; undated
student-made rows remain NULL and use `first_seen_at` for local creation.

## A sync lists module videos, and the student downloads them

Lecture videos uploaded as Canvas files (`video/*`, or an untyped
`.mp4/.mov/.m4v/.webm`) are ordinary library files fetched on request, into
`Course/Media/` rather than `Course/Files/` (`SyncedKind::Media`; their
category is `file` all the same); they have nothing to do with Echo360
lectures.

- `fetch_file` records a video without downloading it, and its module TOC line
  carries the Canvas id and the path it will land at:
  `- [title](../Media/<name>.mp4) _(video <id>)_` (`file_toc_line`, parsed by
  `app/src/lib/pipeline/moduleToc.ts`). Locked videos skip like any file.
- Once downloaded, a sync reports its local bytes `unchanged` and refreshes
  source dates even without a matching manifest. A copy Canvas has since
  changed is left as it is: only the student downloads a video, through the
  Modules page.
- `canvas_download_video` (`app/src-tauri/src/sync/scrape/videos.rs`) streams it with
  `Canvas::download_to` into a `.part` sibling, renamed on success and removed
  on any failure or cancel, then reports a `scrape-file` like a synced file, so
  the frontend writes its `files` row. Progress is `canvas-video-progress`
  (`canvasFileId`, `percent`, `phase`); `canvas_cancel_video` sets the
  file's flag in `VideoCancels`, polled per chunk.
- `download_to` streams a Canvas URL through keyd (`send_stream`) in 256 KiB
  chunks, and fetches the signed file host a Canvas download redirects to
  directly, with no cookie. A body shorter than its `content-length` is
  refused, since keyd ends a stream early without an error when Canvas drops
  the connection.
- Videos never reach parse or embed: every pipeline gate is a PDF/Office or
  spreadsheet allowlist (`library::paths::doc_pdf_rel`, `library::paths::is_sheet`,
  `isPdfBacked`, `isPipelineFile`, `PDF_BACKED_SQL_LIST`).

## An embedded Echo360 video is resolved and downloaded by its card

An `<echo-video>` tag's card calls into `app/src-tauri/src/sync/scrape/embeds/`;
the launch, Bearer and CDN signing are in
[auth.md](./auth.md#an-embedded-echo360-video-launches-per-link-and-plays-on-a-bearer-token).

- `echo360_embed_info` returns the link's `echo_embeds` row, or resolves it
  (launch, Bearer, player properties), saves the poster as
  `courses/<code>/Course/Images/echo-<mediaId>.jpg` (its signed URL expires) and
  writes the row. A link's media never changes, so the row is kept for good.
  Its paths are data-dir-relative, and one whose file is gone from disk comes
  back null (a deleted download is cleared from the row).
- `echo360_embed_download` refuses a `restrict_download` video. A recording
  another link of the subject already downloaded is pointed at, not fetched
  again. Otherwise it takes fresh player properties (signed URLs expire),
  then the highest-`BANDWIDTH` variant of the video master (the lowest
  `sourceIndex` with a video track; other video sources are only counted in
  `extra_sources`) and of the audio-only master.
- A variant is byte ranges over one fMP4 its `#EXT-X-MAP` names, so a download
  is two whole-file GETs and `ffmpeg -c copy -movflags +faststart`, no segment
  stitching. A variant whose segments name any other file is refused as a
  packaging Oculus doesn't support, rather than half-supported.
- Both streams go through `runtime::stream::copy_to_file` (the same loop as
  `Canvas::download_to`) into `tmp/echo-embeds/<linkId>/` in the data dir,
  which is emptied first and removed on every exit. Only the muxed video and
  its captions (`<video>.vtt`) move into `courses/<code>/Course/Media/`, named after
  the media name as `.mp4`; a name another file holds gets `-<first 8 of the
  media id>` before the extension.
- The new file is reported as a `scrape-file` with `source_url` set to the
  retrieve URL and no Canvas id, so the frontend writes its `files` row.
  Progress is `echo-embed-progress` (`linkId`, `percent`, `phase`: `downloading`,
  `muxing`, `complete`, `cancelled`, `error`); the percent is of both streams'
  bytes when HEAD gave both sizes, else 80 for the video and 20 for the audio.
  `echo360_embed_cancel` sets the link's flag in `EmbedCancels`, polled per chunk.

## Office documents are stored as themselves plus a derived PDF

Parsing and embedding are PDF-shaped, so Office documents
(`.pptx/.docx/.ppt/.doc/.ppsx/.pps/.odt/.odp/.rtf`, `paths::OFFICE_EXTS`) are
kept intact and LibreOffice headless writes `deck.pptx.pdf` beside them
(`office_to_pdf`; which LibreOffice, and the copy Oculus can download, are in
[parsing.md](./parsing.md#office-documents-and-libreoffice)). During a sync,
the download worker stores the original, reports its `scrape-file` event,
and queues conversion on a single background FIFO worker
(`app/src-tauri/src/sync/phases/office_queue.rs`) so downloads never wait on
LibreOffice. A job carries the file's library path, not its bytes; the worker
reads the original as it is on disk when its turn comes (one gone by then is
dropped, one replaced is converted as it now is). Whatever is queued when the
worker is free, up to `BATCH_MAX` (16), converts in one LibreOffice run
(`office_files_to_pdf`), so N files cost about one LibreOffice start-up, and
whatever queues meanwhile forms the next batch; a single queued file converts
alone. A file the batch leaves without a PDF converts again alone
(`office_to_pdf`), so the failure reported is that file's and never its
neighbours'. Runs still go one at a time through the process-wide `TURN`
lock. Each file in a batch holds `parse::InFlight` until its own result is in
(so opening it joins the run), skips LibreOffice when an on-demand `file_view`
already wrote a fresh PDF while it was queued (still recording its manifest
entry and starting its parse), reports the `converting` parse phase when the
batch starts, and then, in the order the originals landed, has its PDF
written atomically
(`doc-pdf-ready` redraws its Drive card), enters `file-manifest.json` only once
that PDF lands, and starts parsing when PDF parsing is enabled.
`Engine::scrape` waits for the worker before returning — dropping unstarted
queued jobs and any stale derived PDF on cancellation or an expired Canvas
session — so every converted PDF is on disk when a run, including
`oculus run --no-parse`, exits. The derived PDF never gets a `files` row; the
original is the library row, and `library::paths::doc_pdf_rel` resolves it for
every consumer. The student's own uploads go through the same conversion
(`app/src-tauri/src/library/files/`), and a file that arrives with no PDF is
converted by its parse or when it is opened
([parsing.md](./parsing.md#an-office-file-without-its-pdf-is-converted-first)).

Spreadsheets (`.xlsx/.xlsm/.xls/.ods/.csv`) are kept intact too, but become text,
not a PDF: `marks.xlsx.md` beside them, written as they download
(`crate::pages::sheets`, see
[parsing.md](./parsing.md#spreadsheets-are-converted-to-text-never-parsed)).
One needs a spreadsheet type (or none) *and* a spreadsheet's extension
(`is_sheet_type`): every later gate goes by the extension, and a `.csv` can
arrive labelled `application/vnd.ms-excel`.
A `.csv` counts under a CSV, plain-text, Excel or missing type
(`is_csv_type`).

## Ed content is a custom XML dialect

Ed returns threads and lesson slides as `<document>` XML, parsed with an HTML parser in
`app/src-tauri/src/sources/ed/document.rs`: `<link>` is renamed `edlink` (HTML-void), `<image>`
becomes `<img>`, and `<break/>` swallows following siblings, so every renderer
emits its marker and still recurses. The token is in [auth.md](./auth.md).

- Ed course codes are staff-typed free text ("comp10002 2024s2", "CS 101"),
  matched to Canvas subjects from `/api/user` on the subject token — the words
  up to the first with a digit — then year, and a UniMelb `SM<n>` or a shared
  season name. A tie that leaves is no match: the course's LTI launch, which
  names the course exactly, decides instead, and `ed-courses.json` in the data
  dir keeps what it named (Canvas course id → Ed course id). That answer comes
  first on later syncs while the session is still enrolled in the course, so
  a tie costs one launch, not one per sync (`app/src-tauri/src/sources/ed/courses.rs`).
- The Ed tab is the external tool labelled "Ed Discussion", "Ed" or "EdStem".
- A launch's landing page names Ed's web region (`edstem.org/<region>/courses/…`,
  or a `<region>.edstem.org` host), and the region names the API: the bare
  host's `edstem.org/api` for the home region, `<region>.edstem.org/api` for
  every other (`app/src-tauri/src/sources/ed/region.rs`). The profile keeps both
  (`ed_region`, `ed_api`), and the login token is exchanged on that API only
  once the profile and oculus-keyd have taken it. A launch that lands off
  Ed's hosts — a tab labelled like Ed that runs another tool — fails, and its
  token goes nowhere. A profile with an `ed_api` and no `ed_region` reads the
  region from the API host; with neither, lessons carry no Ed link and a
  workspace fetch fails saying why.

## Ed files open with front matter of JSON literals

Every Ed thread and lesson file starts with `---`-fenced front matter for the
board and Lessons views to read (`app/src-tauri/src/sources/ed/front.rs`; the
frontend's reader is `app/src/lib/markdown/frontmatter.ts`). Each line is
`key: <json>`, or `key:` followed by `  - <json>` items for a non-empty list:
every value is a JSON literal, which is also valid YAML. Missing data is
`null`, never an omitted key, and no other YAML form appears. Web links go to
`https://edstem.org/<region>/…` from the profile's Ed region, and are `null`
(with no `source_url`) while it is unknown.

A thread, `Course/Discussion/NNNN-<slug>.md` (`NNNN` is Ed's per-course number), keeps its
Markdown below the front matter: `ed_thread_id`, `number`, `type`
(question, post, announcement), `answered` (a question's resolved state, the
same one its `**#46 · question · resolved …**` meta line shows; `null` for
other kinds), `category`, `subcategory`, `subsubcategory`, `category_color`
and `url` (`/courses/<c>/discussion/<t>`, also the file's `source_url`). A
top-level category takes Ed's colour for its position among the course's
`settings.discussion.categories`, from the `/api/user` enrolment; past Ed's 16
colours, or with no list, it is `null` (`app/src-tauri/src/sources/ed/palette.rs`).
When the URL is known, a thread's text carries `[Open in Ed](url)` under its
**By:** line, and a slide's under its title.

The sync reads threads and slides without `?view=1`, so a scrape never counts
as reading them in Ed, and never completes a slide. Opening a thread or a
lesson slide in the app sends what Ed's web app sends on open, once per app
session (`ed_mark_viewed`, `app/src-tauri/src/sources/ed/views.rs`;
`app/src/lib/ed/views.ts`): a thread gains the view
(`GET /threads/<t>?view=1&no_comments=1`), and a slide is marked seen
(`GET /lessons/slides/<s>?view=1`). A `document`, `pdf`, `video`, `html` or
`webpage` slide not yet `completed` is then completed with a bodyless
`PUT /lessons/slides/<s>/complete` (`completes_on_open`); a challenge
(`code`, `jupyter` …) completes through its attempts and a quiz through its
answers, so neither is sent one, nor is a type Oculus does not know. The
command answers with the status Ed now holds, which the lesson view shows at
once ([viewers.md](./viewers.md)).

The index's slide statuses are only as new as the last sync, so the Lessons
tab reads Ed's on open: `ed_slide_statuses`
(`app/src/lib/ed/views.ts` `refreshSlideStatuses`; `views.rs`, `Ed::slide_statuses`
in `lessons.rs`) takes the Ed lesson ids and answers `{id, status}` for every
slide, one `GET /lessons/<l>` each and no `?view=1`. A lesson Ed refuses is
logged and left out; the command fails only when every lesson failed. The
tab asks at most once per two minutes for the same set of lessons.

## Ed Lessons are an index per lesson and a file per slide

The Ed phase resolves the subject's Ed course once and runs lessons, threads or
both (`ed_lessons`, `ed`), so a course costs at most one LTI walk. One subject
resolves at a time (`Ed::resolve_course`): a launch replaces keyd's one Ed
session and saves the profile and `ed-courses.json`, so a subject that waited
finds the session the one before it made; the lock is held across the
resolve's Canvas requests, which wait at the governor like any other and
never for another subject. The rest of the Ed phase overlaps its own
subject's Canvas phases and other subjects' Ed phases, and shares the one
pacer. What it shares with the Canvas phases is behind their locks: the
manifest (a lesson PDF's `ed-slide-<id>` entry), the count of replaced
challenge edits, and the reporter; lesson PDFs are fetched on the Ed thread
itself, not on the download pool. Lessons run
first: they are a few dozen requests, where the board reads one detail per
thread with replies and is what fills Ed's rate limit, paced as in
[Ed requests are paced](#ed-requests-are-paced). The board lists its threads
newest first (`/courses/<c>/threads?sort=new`, 100 a page) and keeps each
page's `users`. A thread whose listing entry has `reply_count` 0, a body
(`content` or `document`), every field the file reads (`id`, `number`, `title`,
`type`, `created_at`, the three category levels, `is_anonymous`, a question's
`is_answered` and `is_staff_answered`) and an author it can name (anonymous, an
embedded `user`, or a `user_id` in the listing's `users`) is written from the
listing alone (`detail_from_listing`, `sources/ed/threads.rs`): Ed's
`/threads/<t>` is the same thread plus its answers and comments, so the file is
the same bytes. Every other thread's detail is fetched by four workers that
only make requests; the phase's own thread writes each file and reports
progress (`ed`, n of the board's threads) in the listing's order as its detail
arrives.

The board is incremental. Each written thread's `file-manifest.json` entry
`ed-thread-<id>` holds its version (`ed::thread_version`,
`sources/ed/threads.rs`): the file format, then the listing's `updated_at`,
`reply_count`, `is_answered` and `is_staff_answered`, the profile's Ed region,
the category colour and the student's Ed user id. A thread whose version
matches and whose file is on disk is neither fetched nor rewritten: it reports
`unchanged` with its listing's dates, the reply date left as last recorded. A
listing entry without `updated_at` is always fetched.

A thread file never names a classmate (`sources/ed/names.rs`). Its authors are
read from the thread's and the listing's `users`: the student is `You` (Ed's
`/api/user` id), staff keep their name with ` (staff)`, or read `Staff` when
Ed sends none (a course role of admin, staff, mentor, tutor, lecturer,
instructor, teacher or ta), an
anonymous post stays `Anonymous`, and every other author is `Student N`,
numbered by first appearance within that thread. The same numbering covers
the **By:** line and every answer and comment.

Lessons go
in sidebar order (module, then `index` with unset ones last, then id), each to
an index, `Course/Lessons/<lessonId>-<slug>.md`; the id leads so a renamed lesson
keeps its prefix. Progress reports the phase `ed_lessons`. A lesson's slides
are all fetched before any of its files is written, so a cancelled sync
leaves the last whole lesson.

- The index's front matter is `ed_lesson_id`, `title`, `lesson_type` (Ed's
  lesson `type`), `module`, `order` (the 0-based sidebar position),
  `state`, `available_at`, `due_at`, `locks_at` (Ed's timestamps verbatim),
  `url` (`/courses/<c>/lessons/<l>`) and `slides`: one object per slide in
  `index` order with `id`, `title`, `type`, `status` (Ed's `unseen`, `seen`
  or `completed`), `file`, `pdf`, `url` (`…/slides/<s>`) and `challenge_id`
  (a `code` or `jupyter` slide's Ed challenge, its workspace), paths relative
  to `Course/Lessons/`. Its body is the title, module, dates and Ed link, then a
  numbered link to each slide file (a PDF slide's PDF); it holds no slide
  content.
- Each slide is `Course/Lessons/<lessonId>-<slug>/<NN>-<slide-slug>.md` (`NN` is its
  position), with front matter `ed_slide_id`, `ed_lesson_id`,
  `ed_challenge_id` (as the index's `challenge_id`), `lesson`, `title`,
  `type`, `status`, `index` (`NN`), `pdf`, `url` and `challenge`, then
  `# <slide title>` and the slide's content. Its `source_url` is the slide's
  page in Ed. A PDF slide has no file (`file` is `null`): its stem's `.md` is
  where the parser writes the PDF's text ([parsing.md](./parsing.md)). The
  index links the PDF, or Ed's copy with a note when the download failed.
- A challenge slide's `challenge` is what its workspace needs, from
  `GET /challenges/<ch>` (one read per challenge slide): `{"type", "run_command", "features": {"run", "mark",
  "terminal", "feedback", "confirm_submit"}, "due_at"}`. `type` is Ed's
  (`pyunit`, `code`, `none` …); an empty `run_command` is `null`, and Ed's
  Run then does nothing; a feature Ed leaves out is `null`; `due_at` is the
  lesson's when the challenge has none of its own. The student's standing
  (`score`, `status`, `attempts_remaining`) is left out, since it goes
  stale. When the read fails the slide logs a warning and `challenge` is
  `null`; `ed_challenge_id` comes from the slide itself.
- A slide's assets share its stem: a PDF slide's `<NN>-<slide-slug>.pdf`, a
  challenge's files under `<NN>-<slide-slug>/`. The index's links are
  relative to its folder and percent-encoded.
- Every request is a read without `?view=1`, which would mark the slide seen.
  A challenge's workspace is fetched only by its Resync (below), which
  attaches a live workspace on Ed (`app/src-tauri/src/sources/ed/live.rs`):
  1. `POST /challenges/<ch>/connect` attaches the student's own workspace
     (what opening the slide does) and returns a session ticket.
  2. Ed only hands out a download for a live workspace, so Resync opens
     `wss://sahara.<region>.edstem.org/connect?ticket=…` directly over rustls, with
     the web app's `Origin`, and waits up to 30 s for the `init` frame.
  3. `POST /workspaces/<w>/download {"path": "."}` returns a one-shot ticket,
     and the zip comes from `sahara.<region>.edstem.org/download/<ticket>` with no
     credentials, through the same no-cookie fetch as a Canvas file CDN.
  4. The socket closes once the zip is in.

  Both tickets are credentials: neither goes through keyd, and no URL that
  carries one reaches a log.
- Zip entries are read with `enclosed_name` (an escaping path is refused and
  logged); directories, dotfiles, dot-directories and `__MACOSX` are dropped,
  and a file over 20 MB is skipped with a log line. Each file is stored at
  Ed's own workspace-relative path (no renaming, unlike other library files),
  through one guard (`workspace::resolve`: no empty, absolute, `.`/`..`,
  hidden, `\`, `:` or NUL component, and nothing a symlink takes outside the
  folder); a path it refuses is skipped with a log line. The slide's `.md`
  is the brief alone: the lesson view lists the folder's files itself
  ([viewers.md](./viewers.md)).
- The slide's folder is a read-only mirror of the student's workspace on Ed
  (`app/src-tauri/src/sync/phases/ed_workspace.rs`). A sync never fetches
  it: each fetch attaches a workspace container on Ed, so only the
  student's Resync does. Once the zip has downloaded and unpacked,
  every file in the folder that the zip lacks is deleted (an `info` line
  each), hidden files and symlinks too, then every folder left empty; then
  Ed's files are written, the byte compare keeping unchanged ones
  `unchanged`. Kept besides the zip's files: a skipped one's old copy and
  each file's parse artifacts. A deleted file's parse artifacts go with it.
  A failed connect, socket, download or unpack is a `warning` and leaves the
  folder untouched. An empty zip empties the folder, with an `info` line.
  Local edits are never uploaded: the next Resync replaces them.
- The mirror is fetched one challenge at a time, from the slide's Resync
  (`ed_resync_workspace` in `app/src-tauri/src/sync/scrape/workspace.rs`,
  `Engine::resync_workspace`). It takes the slide's `.md` path, gives back
  the slide's stem (only a slide two levels inside the
  subject's lessons folder; anything else is refused before a request),
  resolves the Ed course as the Ed phase does (`Ed::resolve_course`, which
  renews the token or mints one through Canvas), then runs the same fetch
  and mirror. It holds the sync's claim, so it is refused with "A sync is
  already running" while a sync or another Resync runs, and a sync started
  meanwhile is refused the same way. Each file is the same `scrape-file`
  event, and only that: log lines go to the app log, and no progress,
  `scrape-log` or `scrape-complete` is sent. The command answers the counts
  (`Mirrored`: added, updated, unchanged, removed) or the fetch's error.
  `resyncWorkspace` (`app/src/lib/ed/workspace.ts`) resolves with them as
  soon as Rust answers; once the listener has written every row under the
  folder (`FILE_SCRAPED_EVENT` carries the path, ten seconds at most) it
  raises `WORKSPACE_RESYNCED_EVENT`, on which `useSubjectFiles` reloads.
- Each deleted file is also a `scrape-file` event with action `removed`, the
  only phase that sends one, and its `files` row goes with it: the app's
  listener (`app/src/hooks/backend/useScrapeEvents.ts`) looks the row up by
  path and deletes it with its pages and page pictures, and `oculus run`
  deletes it the same way (`db::store::delete_file_row`). A file with no row
  is no error, and a `removed` file never enters the run's sync history.
- `ed-workspaces/<challenge_id>.json` in the data dir marks a challenge whose
  folder may hold local edits. Its Resync replaces them all the same, counts
  them (changed files and deleted ones, not hidden files or `*.ed-server*`
  copies), says so in one `info` line, and deletes that record, then the
  folder once none is left (`Engine::forget_edit_record`).
- A PDF slide's `file_url` names its content, so `file-manifest.json` keeps it
  under `ed-slide-<id>`, and a match with the file on disk skips the
  download. The PDF is an ordinary library file: parsed and embedded.
- A quiz lists each question's answers as `- [ ]` in Ed's order. Ed sends a
  question's `solution` only once the lesson's solutions are released, and
  only then does the file get a collapsed `<details>` naming the answer and
  the explanation.
- Slide bodies are Ed's `<document>` XML ([above](#ed-content-is-a-custom-xml-dialect)), except `html` slides,
  which go through `app/src-tauri/src/pages/md/` as they are. A slide's own
  headings are pushed two levels down (h1 → h3, capped at h6), below the
  file's `# <slide title>` and level with a quiz's `### Question` headings. Images stay remote, as in threads. An unknown slide type renders a one-line note.
- A lesson Ed refuses (a password-gated quiz answers 403) is a warning and the
  course carries on; a slide whose PDF, questions or workspace fails is a
  warning and a note in the slide's file (in the index, for a PDF).

## Echo360 is an LTI launch with up to two streams

The app's Echo360 commands run synchronous HTTP, file I/O and ffmpeg on
blocking workers, leaving async runtime threads available for other commands.
Workers share the course session cache and source-qualified cancellation flags.
A lecture sync's Echo360 requests (the launch, the syllabus, the classroom
page, the intro clip and the second-source probes) each hold one of four
slots shared by the process (`sources/echo360/slots.rs`), so courses syncing
side by side never have more than four in flight. Nothing else serialises a
lecture sync: it takes no sync claim, so the Lectures page's Sync lectures
works while a scrape runs.

- Canvas mints an OAuth-signed form on the course's external-tool page, which
  `echo360::connect` fetches through keyd; POSTing it to Echo360 (directly,
  with Echo360's own in-process cookies) creates the session, and the
  CloudFront cookies that come back are what the media CDN accepts.
- The tool is found per course: tabs labelled Echo360, "lecture recording" or
  "lecture capture" first, then the profile's `echo360_tool` (UniMelb's, since
  its tab can be hidden). The first page with an `action="https://echo360…"`
  form whose launch opens a `/section/…` is the session; a launch that opens
  none (a tab can launch Echo360 elsewhere) gives the next candidate its turn,
  and when every launch fails their errors surface together
  (`echo360::auth::first_launch`). A course with no form at all answers
  `echo360::NO_TOOL`, which `echo360_sync_lectures` turns into no lectures
  rather than an error. A tool page that answers 401, 403 or 404 is skipped;
  any other failure surfaces.
- The launch lands on the university's Echo360 region (`echo360.org`,
  `echo360.net.au`, …); `Session::base` keeps it for the syllabus,
  transcripts and downloads.
- A capture is one media id with the Presenter screen at `hd1.mp4` and the room
  camera at `hd2.mp4`. They land in the lecture's recording folder,
  `courses/<code>/Course/Recordings/<date>-<slug>/`, chosen once and kept on
  its row (`lectures.folder_rel`, see
  [architecture.md](./architecture.md#a-recordings-folder-is-chosen-once-and-kept-on-its-row)),
  with its `transcript.vtt`, as `source1.mp4`/`source2.mp4`. A recording is
  kept whole, with any copyright intro the university opens it with (see
  below), and the player runs both sources off one clock.
- Every download goes through ffmpeg once it is written
  (`compress_download` in `sources/echo360/ffmpeg.rs`): the video stream is
  copied unchanged and the audio is re-encoded to 64 kbps mono AAC. Echo360
  sends ~230 kbps stereo speech, so a lecture comes out a third to two thirds
  smaller with the picture untouched. The player shows "Compressing" for the
  ~10 s it takes.
- Older downloads had the intro cut off, on the keyframe at or before its
  end. When a lecture's other source is one of those (more than 2 s shorter
  than the new download), `sibling_cut` drops the difference from the new
  one, so the pair still shares a clock.
- A sync fetches only source 1; the camera downloads per lecture from the
  player, which offers it when the row's `has_source2` is set. The syllabus
  says so in `secondaryFiles` when it carries file lists; when it carries
  none, each such lecture's download endpoint is asked for `hd2.mp4` with
  redirects off (`syllabus::in_parallel`, four at a time): a redirect to the
  CDN means a camera, a 500 means none, and nothing is downloaded. A probe
  that fails any other way reads as no camera for that lecture alone. A
  `warn` line says the fallback is in use.
- A sync stores every lecture through `echo360::save_lectures`
  (`sources/echo360/store.rs`): the app's `echo360_sync_lectures` and the
  scrape's lecture pass through `cache::sync_lectures`, the CLI's
  `oculus run -l` directly, so the rows come out the same.
- A lecture's identity is its Echo360 media id, but Echo360 sometimes re-issues
  a recording under a new id and title at the same start (`GM15` becomes
  `W10 L2 - Recursion`). After the upsert, `echo360::merge_superseded`
  (`sources/echo360/superseded.rs`) finds each stored lecture of the subject
  that the sync no longer lists and has the same `date` (date and start time)
  as exactly one listed lecture, and folds it into that row, which has the
  current id and title. Two listed lectures in one slot (two lecturers) are two
  lectures, and a stale row beside them is left alone, as is a stale row with
  no listed lecture at its start; nothing is deleted on a guess. The fold, in
  one transaction (`store::merge_lecture`): the larger played position and the
  finished flag, the later last-watched time, the chapters, chapter status
  and found end (the new row's own when it has any), the intro with an adopted
  video, the video and transcript paths and the recording folder where the new
  row has none, `harness_threads.lecture_id`, and the old id written in saved
  chat text and in a revision note's or artifact's `source_ref`. When both
  rows have a folder, what is in the old one and not in the new moves across
  (never overwriting) and its paths are rewritten; two rows that both hold a
  video are left as they are and logged. Then the old row is deleted. The
  same pass repairs a library that already holds such pairs, on its next sync.
- After the folds, the same pass prunes (`prune_stale`): a stored lecture the
  listing no longer holds, with nothing attached, is deleted. Nothing attached
  means no video or transcript path, no progress, finished flag or last-watched
  time, no chapters, chapter status or found end, no chat thread, no file in its
  recording folder, and its id in no saved chat text and no revision note's or
  artifact's `source_ref`. An unlisted lecture with any of those is kept and
  logged. The guards: an empty listing prunes nothing, a failed listing is never
  saved, and when the rows to delete are more than half of what the subject
  holds, none is deleted and the sync logs it (a bad listing, not a clean-up).
- A lecture whose syllabus entry has a `restrictDownload` of `true` anywhere
  in it, whatever else nests elsewhere (`syllabus::download_restricted`), is
  stored with `lectures.restrict_download` 1 (migration 80), rewritten on
  every lecture sync. Its download endpoint is never probed for a camera. `echo360_download_video` refuses such a lecture before any request,
  with "Download is turned off for this video: the university's Echo360
  copyright settings restrict downloading this recording. Watch it on
  Echo360 instead." (`lectures::commands::restricted_error`); the app's
  `downloadLecture` refuses it first with the same sentence, and
  `oculus run --videos` skips it with a line saying why.
- `cache::sync_lectures` reports its steps (`SyncStep`): connecting,
  listing, saving with the lecture count, transcripts with how many of the
  missing ones have been asked for
  ([below](#a-lecture-sync-fetches-the-transcripts-it-is-missing)), then done
  with how many lectures were new, or failed. Both app callers emit them as
  `lecture-sync-progress` with the `courseId`, so the Lectures page's
  `LectureSyncControl` shows a sync of its subject whoever started it: a ring
  filled by the step and the step's name, then "3 new lectures" or "Up to
  date" for a few seconds.
- `echo360_download_video` records the stream's path and intro on the row
  itself, then queues the lecture's spans cut, which it never waits for
  ([retrieval.md](./retrieval.md#lecture-moments-rank-beside-pages)).
- `echo360_cancel_download` sets an `AtomicBool` in `DownloadCancels` that the
  read loop checks between chunks, returning `echo360::CANCELLED`; the error
  path deletes the partial. `echo360_delete_video` removes only the video
  files — transcripts, chapters, recaps and spans cost an agent turn or a
  billed embed to rebuild — and, once none is left, resets the intro (below).

## A lecture sync fetches the transcripts it is missing

Every lecture sync ends with one pass,
`echo360::transcripts::sync_transcripts`: the app's, through
`cache::sync_lectures` (the Lectures page's button, the app-wide sync's
lecture refresh, the scrape's lecture pass), and `oculus run -l`, which
prints its counts. Once the rows are saved, it asks Echo360 for the captions
of each synced lecture whose row has no `transcript_path` and saves each
through `timeline::save_transcript`, as `transcript.vtt` in lecture time. No
video is downloaded.

- A lecture with a transcript on record, Echo360's or our own
  transcription's, is skipped.
- One request at a time, with no timeout beyond the HTTP client's.
- **Not published yet is not an error.** The transcript call
  (`media::fetch_transcript`) answers 404, or an empty file. Nothing records
  it and the next sync asks again; no recording folder is chosen, since
  nothing is written.
- **One lecture's failure** (any other status, a body that is not a VTT, a
  save that fails) is a `warning` line in `sync_log`, under the run when the
  scrape's lecture pass ran it, and an `elog!`; the pass goes on.
- **A dead session stops the pass.** Three 401/403 answers in a row end it
  with an error, which is the lecture sync's error, and the course's cached
  session is dropped so the next sync signs in again. Fewer are each a
  lecture's failure: the syllabus was just read through the same session.
- A download that syncs its course first for the intro facts
  (`intro_facts`) asks for `Transcripts::Skip`: it is waiting on the rows
  alone.
- The step after saving is `transcripts` (`done` of `total`). The scrape's
  lecture pass emits `lectures-changed` after each course, and the Lectures
  page's button and the app-wide sync dispatch the window's
  `LECTURES_CHANGED_EVENT` once their syncs end, so open lists read the new
  transcripts.
- Captions published between syncs come with a video download
  (`downloadLecture`) or from the player's T key and dock button; their
  `echo360_download_transcript` reports not published yet as an error.

## A lecture's file opens with the institution's intro

Echo360's player streams the capture alone and plays the institution's
copyright intro (e.g. 14 s) as a separate clip; the `hd1`/`hd2` downloads
have that intro baked in. So a lecture has two timelines:

- **Lecture time** starts where the capture starts. Echo360's durations are
  lecture time: `duration_seconds` is the capture's whole seconds, from the
  syllabus's `captureStartedAt`/`captureEndedAt`.
- **File time** is a position in the downloaded file:
  `file time = lecture time + intro_secs`. Saved transcripts are in lecture
  time ([below](#saved-transcripts-are-in-lecture-time)); the saved
  position, chapter starts and the found end are in file time, and the
  player and the CLI show them in lecture time
  ([viewers.md](./viewers.md#a-lecture-plays-its-intro-then-counts-lecture-time)).

Three `lectures` columns carry it (`sources/echo360/intro.rs`). NULL in any
of them means not known yet, and a reader takes 0, which is how a lecture
with no intro reads.

- `echo_intro_secs` is the intro as Echo360 states it. A sync reads it once
  per course, from one lesson's classroom page
  (`{base}/lesson/{lesson_id}/classroom`, with the session cookie): an inline
  `Echo["echoPlayerV2FullApp"]("…")` call hands the player its config as a
  JSON string, and `playerBranding.branding[]`'s `Intro` entry gives an
  ISO-8601 `duration` in whole seconds and `variants[]` of the clip under
  `baseUri`. The smallest variant is public and a few hundred KB, so the sync
  downloads it and ffmpeg reads its exact length, once per process: the
  length is kept by the clip's URL and stated `duration`
  (`intro::measured_once`), and every other course of the institution plays
  the same clip, so it reuses it, waiting if one is being measured. A
  measurement that fails is not kept. Without ffmpeg or the clip, the stated
  `duration` stands. A player with no branding or no `Intro` entry
  gives 0. A page that fails to load or parse gives NULL with a `warn` line,
  and leaves a known value standing; the lecture sync carries on.
- `capture_secs` is the capture's length to the millisecond, from the same
  two stamps as `duration_seconds`.
- `intro_secs` is the seconds of intro in this lecture's file on disk, which
  both sources share. With nothing downloaded it is `echo_intro_secs`, what a
  whole download will have. A file on disk has the **leftover**:
  `file duration − capture_secs`, clamped at 0, which is the whole intro for
  a whole download (within a tenth of a second) and 0 to all of it for a file
  cut on a keyframe. A sync measures each downloaded lecture whose
  `intro_secs` is NULL once (`save_lectures`). A new download
  (`echo360::download_intro`) stores `echo_intro_secs` and logs a `warn` when
  its own leftover is more than 0.1 s off it; one `sibling_cut` cut to match
  an older source takes that source's leftover, the one the pair shares. A
  download in the app of a lecture with no `capture_secs` or
  `echo_intro_secs` (last synced before they were read) syncs its course
  first, so the intro is stored. Deleting a lecture's last file
  (`echo360_delete_video`) sets `intro_secs` back to `echo_intro_secs`, so a
  trimmed file deleted and downloaded again reads right throughout. A
  change from a known `intro_secs` moves the lecture's chapter starts, found
  end and saved position with it, in the same write
  ([chapters.md](./chapters.md#what-is-stored)).

## Saved transcripts are in lecture time

A lecture's transcript on disk, Echo360's `transcript.vtt` or our own
transcription's `source1.mp4.vtt`, has a cue at t spoken at file time
t + `intro_secs`. Each comes timed to something else, so it is converted
once, when it is saved or, for one already on disk, at the next lecture sync
(`sources/echo360/timeline/`). The file name says who wrote it:
`transcript.vtt` is Echo360's, `<video>.vtt` ours (`timeline::kind::writer_of`);
any other name is left alone.

- **Echo360's VTTs come two ways.** Some open with the intro's voice-over as
  cues and are timed to the whole download; others have no voice-over and
  are timed to the capture. The words of the cues that start before
  `echo_intro_secs` (tags dropped, lowercased, `[a-z0-9]+` only) are matched
  against the institution's voice-over by Jaccard similarity: at 0.5 or more
  the VTT is timed to the file. Measured on 13 lectures, voice-overs match
  each other at 0.63–1.0 (0.63 for one whose first lecture cue starts at
  14.079 s, inside the cut) and a capture-timed opening matches nothing above
  0.19; ASR spells the voice-over a little differently each time, which is
  why the match is fuzzy.
- **The voice-over is learned, then kept in the profile.** With none saved,
  the best-matching pair of unconverted Echo360 VTTs at 0.5 or more teaches
  it, as the words both heard, when they are at least 12 (`MIN_WORDS`: a
  notice runs to about 30 words, while two lectures opening on the same
  greeting share a handful), and it is saved as the institution profile's
  `echo360_intro_words` ([auth.md](./auth.md#one-institution-profile-says-which-university)).
  After that any single VTT is judged against it. With neither, a VTT is left
  unconverted, which reads as lecture time, and a later sync decides it.
- **A VTT timed to the file** loses the cues whose midpoint is before
  `echo_intro_secs` (the voice-over's last cue runs a little past the intro)
  and the rest move back by `echo_intro_secs`, clamped at 0. That is the
  whole intro, not `intro_secs`: Echo360 timed it to the whole download,
  whatever the file on disk holds. **A capture-timed VTT** keeps its cues.
- **Our own transcription** runs on `source1.mp4`, so it is timed to that
  file: the cues whose midpoint is before `intro_secs` go and the rest move
  back by `intro_secs`. The player's run records it through
  `lecture_record_transcription`, which converts it; library videos are not
  lectures and are never converted.
- **Not known yet waits.** An Echo360 VTT whose lecture has no
  `echo_intro_secs` yet, or our own one with no `intro_secs`, stays
  unconverted until a sync has them. `echo_intro_secs` = 0 (no intro) only
  marks the file.
- **A converted file is marked** with a `NOTE oculus: lecture time` block
  after the `WEBVTT` header, which every cue parser skips as it skips any
  NOTE, so converting never runs twice. A settle reads each file's first KB
  to find it, and the first 64 KB only of an unmarked one. A transcript
  fetched from Echo360 again arrives unmarked and is decided again.
- **Where it runs**: `echo360::save_lectures` settles every transcript on
  record after measuring the intros; `timeline::save_transcript` writes a
  fetched VTT, records it and settles it (a lecture sync's
  `transcripts::sync_transcripts` and the app's
  `echo360_download_transcript`). A file
  is rewritten through a sibling temporary file.

Chapters, the lecture-end job and `oculus lecture candidates` work on the
file's timeline, so each reads the transcript through
`timeline::transcript_in_file_time` (`lecture_jobs::Source`,
`lecture_end::prepare`, the CLI). The player counts lecture time and reads
cues as saved. Nothing else adds `intro_secs` to a cue.

`oculus lecture search` and `lecture read` cite moments from the text and may
run where the library is read-only, so they read through
`timeline::read_in_lecture_time`, which writes nothing: a marked file as it
is, an unmarked one as the next settle would leave it (the same `plan`, the
voice-over learned from every transcript on record when none is saved), and
an undecidable one as saved.

## Scrape and parse are decoupled

A scrape completes even when parsing is unavailable. Parsing is a separate,
idempotent pass — one detached thread per PDF, blocking in `parse_pdf` on the
seam in `app/src-tauri/src/parse/mod.rs` for as long as the engine takes
([parsing.md](./parsing.md)). A finished parse writes its page records via
`db::store::upsert_pages` so `oculus grep` never waits on the vector index, and
queues its embedding ([retrieval.md](./retrieval.md)). Hitting an
already-parsed file with no page rows folds its `.pages.json` in.

## Tracing a sync

Setting `OCULUS_SYNC_TRACE=<dir>` records a run to `<dir>/trace.ndjson` (newline-delimited JSON, appended under one `Mutex<BufWriter<File>>`, flushed at `end` and on drop). Setting `OCULUS_SYNC_RECORD=1` alongside it also writes response bodies and non-GET request bodies to `<dir>/bodies/<sha256>.bin`, deduplicated by hash through a temp file and atomic rename (streamed downloads tee to a temp file as they read and emit their event on EOF or drop). With `OCULUS_SYNC_TRACE` unset, every hook reads one `OnceLock` and returns with no allocations or behaviour change.

All timestamps are monotonic milliseconds since the trace opened:

- `{"kind":"start","wall":"<RFC 3339 UTC>","version":1,"record":true|false}` and `{"kind":"end","t":…}` bracket the run.
- `{"kind":"req","t":…,"route":"canvas"|"direct"|"ed"|"ed-direct","method":…,"url":…,"status":…,"ttfb_ms":…,"total_ms":…,"bytes":…,"attempt":…,"headers":{…},"body":"bodies/<sha256>.bin"|null,"error":null|…,"thread":…}` (plus `req_bytes` and, when recording, `req_body` on non-GET requests) records every HTTP attempt and redirect hop across Canvas, direct file hosts and Ed. `headers` retains only `content-type`, `content-length`, `link`, `location`, `retry-after`, `x-request-cost`, `x-rate-limit-remaining`, `x-runtime`, `etag`, `last-modified` and `content-disposition`. Workspace and socket tickets in URLs are replaced with `<ticket>`.
- `{"kind":"span","t":…,"dur_ms":…,"name":…,"course":…,"label":…,"thread":…}` records courses (each on the thread of the worker that ran it), phases (`list_courses`, `file_listing`, `home`, `announcements`, `assignments`, `modules`, `crawl_links`, `files`, `ed`, `ed_lessons`, `ed_threads`, `calendar`, `index_pdfs`), conversions (`office_convert` on the conversion worker thread, one per LibreOffice run: a batch is labelled `N files`, a file alone by its name, `office_wait` where the scrape waits for queued conversions to finish, `sheet_convert`, `html_to_md`), downloads (`download` on a download worker for one file or image, labelled with its library path; `downloads_wait` where a course waits for its own), disk and DB writes (`write`, `db_write`, `manifest_save`, `agent_docs`), Canvas throttle waits (`canvas_throttle_wait`), Ed pacer waits longer than 50 ms (`ed_pace_wait`), Ed 429 pauses (`ed_429_wait`), Ed workspace socket handshakes (`ed_ws_connect`), lecture syncs (`lectures`, labelled `connect`, `syllabus`, `probes`, `intro` and `save`, with the Canvas course id as their course), and the whole CLI run (`run`). `oculus run -l` traces too: its `run` is `oculus_run_lectures`, and each subject is a `course` span named by its code and labelled with its id.

Trace files hold course content and signed download URLs; they are written only under the directory named by `OCULUS_SYNC_TRACE` and never reach `elog!`. Summarise a trace with `bun app/scripts/sync-bench/summarise.ts <trace dir> [--json]`, which prints wall time, per-course and per-phase spans, per-route request time and bytes, unexplained wall time, top 20 endpoint patterns and slowest requests (query values stripped), Canvas request-cost and rate-limit headroom, time-weighted `direct` throughput, work-span totals, and lower bounds (longest single request, total request time divided by 4/8/16, and Canvas cost divided by 10 units/s).

## Replaying a recorded sync

`app/scripts/sync-bench/bench.ts` replays a recorded first sync offline so sync performance changes can be timed and checked for library equivalence without touching university servers. It runs a real `oculus` binary (`oculus run --no-parse`) against a debug `oculus-keyd` (`serve-local`, `--features dev`, `OCULUS_KEYD_TEST_KEY`, `OCULUS_KEYD_TEST_ROLE=cli`) in a fresh scratch `HOME` under `/tmp/ocb/`, with loopback fake Canvas, file-host, Ed API and blocked-origin guard servers (`app/scripts/sync-bench/replay/`).

Record a trace into a private directory outside the repo:

```sh
OCULUS_SYNC_TRACE=/path/to/private-trace OCULUS_SYNC_RECORD=1 oculus run --no-parse
```

Build the debug `oculus-keyd` (`cargo build --features dev` in `app/keyd`) and the `oculus` CLI (`cargo build --bin oculus` in `app/src-tauri`), then run the bench:

```sh
bun app/scripts/sync-bench/bench.ts \
  --trace /path/to/private-trace \
  --oculus app/src-tauri/target/debug/oculus \
  --keyd app/keyd/target/debug/oculus-keyd \
  [--runs 1] [--latency real|none] [--scale 1] \
  [--out /tmp/ocb/out] [--write-golden /tmp/ocb/golden.json | --golden /tmp/ocb/golden.json]
```

The CLI binary may come from another worktree, and its file name must be `oculus`. Every external route keyd can reach (`canvas`, `ed`, `sso`, `voyage`, `mineru`, `groq`) is pointed at loopback; unrecorded requests and guard hits answer HTTP `599` and fail the run (pass `--allow-unrecorded` to continue past unrecorded hits), and the runner verifies that every `direct` and `ed-direct` URL in the replayed trace is loopback.

- **Latency model** (`--latency real|none`, default `real`; `--scale <f>`, default `1`): each file-host TCP connection pays `--connect-ms` (default `50`) once on first use, and each request pays `max(5, recorded_ttfb - connect_ms)` plus its recorded body transfer time under a shared `--bandwidth-mbps` cap (default `240`, i.e. 30 MB/s). Canvas and Ed requests pay `max(0, recorded_ttfb - keyd_overhead_ms)` (`--keyd-overhead-ms`, default `2`).
- **Canvas rate limit** (`--canvas-limit on|off`, default `on` for `real` and `off` for `none`): leaky bucket with high-water mark `700`, leak rate `10` units/s, `50` added on arrival and replaced by the recorded `x-request-cost` on completion; arrivals at `>= 700` answer `403 Forbidden (Rate Limit Exceeded)` with `X-Rate-Limit-Remaining` and `X-Request-Cost`.
- **Ed rate limit** (`--ed-limit on|off`, default `on` for `real` and `off` for `none`): token bucket with capacity `240` refilling at `4.0` tokens/s; an empty bucket answers `429` with a 61-byte JSON body and no `Retry-After`.
- **Library digest** (`app/scripts/sync-bench/digest.ts`): hashes every file under `courses/**` (and records symlink targets) plus sorted-key `.oculus/file-manifest.json` and `.oculus/file-paths.json`. LibreOffice-derived sibling PDFs (`<name>.<office-ext>.pdf`) embed per-run timestamps and IDs, so they are compared by existence and power-of-two size class; loopback replay ports in rewritten URLs are normalised before hashing.
- **Known gaps**: a sync fetches no Ed challenge workspace, and Resync's live `sahara` websocket cannot be replayed, so `POST /api/challenges/:id/connect` answers `501`. Runs execute without `oculus.db`, so SQLite writes and calendar sync are not exercised; LibreOffice conversion runs for real when `soffice` is installed.
- **Privacy**: recordings and golden digests contain private course content, filenames and signed URLs — keep them outside the repo and never commit them.

## Gotchas

- An office file whose conversion fails is still stored but kept out of `file-manifest.json`, so the next sync downloads and converts it again. A derived PDF from older bytes is deleted with its parse artifacts, and the row gets a `document` parse failure (`parse::CONVERSION_FAILED`, or `parse::NO_LIBREOFFICE` with its own `no_libreoffice` kind when there was no LibreOffice), not an endless "waiting to parse". Nothing remembers the failure in Rust: once LibreOffice is installed or downloaded, the next sync converts and parses the file, and opening it converts it; nothing converts in bulk behind the student's back.
- A delete cancels an in-flight download of the same lecture first, or the writer recreates the file just after it is removed.
- A video download merges its entry into `file-manifest.json` as it is on disk (`record_manifest`), or it would drop what a sync saved during the download.
- Don't add a parse deadline or worker pool here — concurrency and timeouts belong to the parse backend ([parsing.md](./parsing.md)).
