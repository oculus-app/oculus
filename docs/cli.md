# The `oculus` CLI

A second binary in `app/src-tauri` that drives the same engine as the app with
no window: terminal syncs and the tool surface a coding
agent queries and plans through. Flags are in
[cli-reference.md](./cli-reference.md); this page is how the CLI fits.

## Where

| Piece | Location |
| --- | --- |
| The binary (`main.rs` dispatches, `args/` is the clap tree, `commands/` the handlers) | `app/src-tauri/src/bin/oculus/` |
| Query commands, category filter, file lookup | `app/src-tauri/src/bin/oculus/commands/query/` (`subjects.rs` for scope and `filter_categories`, `files.rs`), `app/src-tauri/src/bin/oculus/args/query.rs` |
| `project`, `task` and `tag` | `app/src-tauri/src/bin/oculus/commands/planning/`, `app/src-tauri/src/bin/oculus/args/planning.rs`, `app/src-tauri/src/db/projects/` |
| `lecture` | `app/src-tauri/src/bin/oculus/commands/lecture.rs`, `app/src-tauri/src/bin/oculus/args/lecture.rs`; `search` and `read` in `commands/lecture_text.rs` over `app/src-tauri/src/lectures/search/` (`library.rs` loads the windows and shapes the hits); `spans` in `commands/lecture_spans.rs` over `app/src-tauri/src/lectures/spans/` |
| `transcribe` | `app/src-tauri/src/bin/oculus/commands/transcribe.rs`, `app/src-tauri/src/transcribe/` |
| `studio` | `app/src-tauri/src/bin/oculus/commands/studio/` (`mod.rs` resolves a slug and dispatches; `videos.rs` for `new` and `list`, `lint.rs`, `brief.rs`, `beats.rs`, `components.rs`, `themes.rs`, `gallery.rs`, `render.rs`, `narrate.rs` for `narrate` and `tts`, `aligner.rs`, `slide.rs` for `slide` and `blocks`), `app/src-tauri/src/bin/oculus/args/studio.rs`, `app/studio-core/`, `app/src-tauri/src/studio/` (`videos/`, `libraries/`, `brief/`) |
| `widget check` | `app/src-tauri/src/bin/oculus/commands/widget.rs`, `app/src-tauri/src/bin/oculus/args/widget.rs`, `app/src-tauri/src/widgets/check/` ([widgets.md](./widgets.md#checking-a-widget-before-it-is-sent)) |
| `docs`: help rendering; agent docs, stubs and links | `app/src-tauri/src/bin/oculus/commands/docs.rs`, `app/src-tauri/src/agents/` (`docs.rs`, `links.rs`) |
| The memory store | `app/src-tauri/src/agents/memory/`, `app/src-tauri/src/bin/oculus/commands/memory.rs` |
| `keyd` and the app's startup install | `app/src-tauri/src/bin/oculus/commands/keyd.rs`, `app/src-tauri/src/auth/keyd/`; the platform registrations in `app/keyd/core/src/platform/macos/registrar.rs` and `app/keyd/core/src/platform/windows/registrar.rs` |
| Headless writes to the scrape tables | `app/src-tauri/src/db/store/` |
| Repo copy of the reference | `app/scripts/gen-cli-docs.mjs` |
| Chat row coverage check | `app/scripts/check-cli-rows.ts`, `app/tests/repo/oculusCliRows.test.ts` |

## Every command gets a chat row

A new command path gets its own entry in `app/src/lib/harness/oculusCli.ts`,
which words its row in chat, or a place in that file's `cliExclusions` with the
reason it never runs from chat. Nested verbs need exact entries too: a
family's entry (`studio voices`, `memory`) covers only its own path, and must be
marked `group` so the lookup walks on to its verbs; otherwise an unknown verb
would borrow the family's wording.

`app/scripts/check-cli-rows.ts` reads the paths from the generated
[cli-reference.md](./cli-reference.md) and prints one warning block naming
missing rows, stale keys, stale exclusions and wrong `group` flags. Dev
preflight runs it after regenerating the reference; `tests/repo/oculusCliRows.test.ts`
runs it in CI, where the block is a warning annotation on `oculusCli.ts`.
A gap never fails either. A missing reference, one that doesn't parse as clap
help, or one with fewer than 110 command paths fails the test; preflight
reports it and carries on. How chat uses the registry is in
[harness.md](./harness.md#the-timeline-never-re-renders-per-token).

## What a command writes decides how careful it is

| Commands | Write | Consequence |
| --- | --- | --- |
| `run`, `index`, `auth` | Copies of what the university has | A bad run is repaired by running it again |
| `search`, `grep`, `read`, `files`, `calendar`, `list`, `status` | Nothing | Safe for any caller |
| `project`, `task`, `tag` | The student's own plans | No upstream copy: unknown columns are refused, batches are one transaction, `task rm` and `tag rm` say in `--help` there is no undo |
| `memory` | Agents' notes in `.oculus/agents/memories/` | A bucket keeps 12 pages. `write` protects existing text, and `append` and `fold` let agents work within the cap ([harness.md](./harness.md#memory)) |
| `lecture search`, `lecture read` | Nothing | Read the transcripts on disk; `search` ranks them in memory, every call |
| `lecture chapters`, `lecture end` | Derived rows, regenerable from the recording | They spend model quota, so an existing result is kept unless `--force` |
| `lecture spans` | `lecture_spans` rows and `span-frames/`, regenerable from the recording | Cutting is local; only `--embed` sends frames (billed, Voyage). Existing spans are kept unless `--recut` ([retrieval.md](./retrieval.md#lecture-moments-rank-beside-pages)) |
| `transcribe` | `<video>.vtt` beside a library video, nothing in the database | Tries the engines in the order set in Settings → Transcription (Groq, local Whisper, on-device speech by default); Groq spends the free-tier audio allowance, the other two run on this Mac. An existing `.vtt` is kept unless `--force` ([viewers.md](./viewers.md#videos-without-captions-are-transcribed)) |
| `studio new` | A video folder, `<app data>/studio/videos/<slug>/` | Takes `--theme NAME`, otherwise the subject default; refuses an existing slug, or unconfigured narration unless `--scratch` (a scratch video, never linked to a chat) ([studio.md](./studio.md#videos-live-in-the-data-directory)) |
| `studio series new`, `add`, `show`, `recap` | `new` and `add` write the outline, `show` and `recap` read it | Part numbers come from outline order. `studio new --series` scaffolds an entry with its shared subject and theme. `recap` also prints the script of the part before, for a part's own chat ([studio.md](./studio.md#a-series-keeps-its-parts-in-order)) |
| `studio list` | Nothing | Reads each video's folder and its position in any series |
| `studio frame`, `studio strip`, `studio gallery` | PNGs, in the video folder's `out/` unless `-o`/`--out` says elsewhere | Read the video and the libraries: no database, no network ([studio.md](./studio.md)) |
| `studio lint`, `studio brief`, `studio beats`, `studio components list`, `studio components show` | Nothing in the video folder | `lint` renders and lays out every scene (or `--scene`'s) in memory and exits 1 on any error, never on a warning or note |
| `studio components promote`, `studio themes promote`, `studio components seed` | A file in the global or a subject's library under `<app data>/studio/` | The library's previous text goes to its `.history/` first; nothing prunes it ([studio.md](./studio.md#libraries-cascade-project-subject-global)) |
| `studio render` | `renders/<preset>.mp4` in the video folder unless `-o` says elsewhere (the `.vtt` captions beside it, when the video is narrated), and segments, the narration track and `renders.json` under its `.cache/`; a final or small render of a Studio video (no `-o`) also into Drive: over its linked file, else in `--to` or `Videos` in its subject (made if missing), with its `files` rows and the `studio_exports` link | Asks ffmpeg for its encoders, decoders and demuxers, runs it once per segment it renders and once to join; no network; deletes cache files no preset's last render uses ([studio.md](./studio.md#rendering-a-video)) |
| `studio narrate` | `narration/manifest.json` and `narration/<key>.wav` in the video folder; reads the `voice` settings row | Runs Kokoro or calls the TTS server for each scene whose text, voice or phonemes changed, and saves the manifest after each; deletes clips nothing names ([studio.md](./studio.md#narration-makes-clips-and-word-times)) |
| `studio tts` | One WAV, `tts.wav` unless `-o` says elsewhere | One clip; nothing else |
| `studio slide` | `assets/slides/<name>.png`, `<name>.page.png` and `<name>.json` in the video folder | Reads the database for FILE, the PDF and its parse record; renders with hayro ([studio.md](./studio.md#slides-crop-a-library-pdf-page)) |
| `studio blocks` | Nothing, or the `--png` file | Reads the database for FILE, the PDF and its parse record |
| `studio g2p` | Nothing | Reads the G2P pack and the lexicon files only ([studio.md](./studio.md#kokoro-reads-text-through-the-g2p)) |
| `studio pronounce suggest` | One file under `<app data>/studio/pronunciations/<CODE or _library>/` | Replaces an earlier suggestion for the same word; never writes a lexicon, which only the student's decision or edit in the app does ([studio.md](./studio.md#the-student-reviews-the-agents-suggested-readings)) |
| `studio pronounce list` | Nothing | Reads the suggestion files |
| `studio voices download`, `studio voices delete` | Kokoro's `voice-kokoro` and `g2p-en-us` packs (101 MB) and its 20 voices (510 KB each) in `<app data>/models/voice/`; named voices or `--all` touch only voices | Checked against their pinned sha256 before they get their names; `voices` alone writes nothing |
| `studio aligner download`, `studio aligner delete` | The aligner model in `<app data>/models/align/` (378 MB) | Checked against its pinned sha256 before it gets its name; `status` writes nothing |
| `widget check` | Nothing | Reads one TSX file or stdin; exits 1 on any finding ([widgets.md](./widgets.md#checking-a-widget-before-it-is-sent)) |
| `library migrate` | Moves an old library into the Drive tree and rewrites its paths; `--dry-run` writes nothing | Every command that reads or writes the library runs the same move first when it finds the old layout (not `keyd` or `docs`), and exits 1 if it fails ([library-move.md](./library-move.md)) |
| `docs` | The library's `.oculus/agents/` folder | [Below](#oculus-docs-writes-the-agents-folder) |
| `keyd install`, `keyd uninstall` | macOS: the LaunchAgent, copied helper app and stamp; Windows: uninstall stops the verified resident broker and removes its registration and stamp, while CLI install cannot start it | Keeps the vault and its master key ([below](#keyd-lifetime-follows-the-platform)) |
| `keyd status` | Nothing | Pings keyd; macOS launchd can activate it, while Windows only checks an existing broker. Prints no secret |
| `agent` | Nothing recorded | One turn through the app's own bridges; `--subject` appends the picker's scope ([harness.md](./harness.md)) |

Every `studio` command that loads a video first copies each starter
component and theme the global library lacks into
`<app data>/studio/library/`, never replacing a file, so even `lint` can
write there; a command that takes a video folder also takes a bare slug
under `<app data>/studio/videos/`.

`lecture candidates` only decodes a recording on disk, so re-running it is the
whole story ([chapters.md](./chapters.md)). `--json` is the only global flag.

## The CLI shares the app's session and database, but never creates the database

A CLI sync shows up in the app and vice versa. Schema belongs to the app's
migrations, so on a fresh machine the app must open once first; until then
`run` scrapes to disk and says so. The one exception is the library move,
which brings an existing database's schema up before rewriting its paths
([library-move.md](./library-move.md)).

- `auth login` launches the app for the SAML browser step, because a push or
  biometric challenge needs a human, and waits for keyd to report the sign-in
  ([auth.md](./auth.md#every-sign-in-ends-in-one-place)). `auth logout` is keyd's
  `sign_out`; `auth ed <TOKEN>` stores a checked token in keyd. `auth setup`,
  `auth auto`, `auth forget` and `auth diagnose` exist only in an internal
  build (`bun run dev:internal`,
  [auth.md](./auth.md#okta-automated-sign-in-is-internal-only)), so
  `docs/cli-reference.md`, generated from the published CLI, lists none of
  them. `auth setup` stores what `auth auto` needs
  to sign in headlessly, in keyd's vault (the keychain when keyd is absent),
  then prints the code for the setup key just typed — nothing reads a stored
  password or key back; `auth forget` clears it
  ([auth.md](./auth.md#with-keyd-installed-keyd-holds-the-credentials-and-runs-the-sign-in)).
  `auth auto` is a manual sign-in under the
  [attempt guard](./auth.md#every-sign-in-attempt-goes-through-one-guard): it
  skips the back-off between automatic attempts but not the minute between any
  two, and it cannot lift a lockout or rejected-password pause (the app's
  Connect or a new `auth setup` does).
- `run -s` scrapes and refreshes each subject's
  [calendar](./calendar.md), then processes files written during that scrape.
  It uses `index`'s PDF-backed file list, which excludes files marked skipped.
  It parses files serially, using the converted sibling PDF for Office
  documents (made first when it is missing) and keeping the Office file as
  the library row. `--no-embed`
  leaves the parse step enabled. `--no-parse` ends the run after the scrape
  and calendar refresh. Subjects scrape up to four at once
  ([sync.md](./sync.md)): each prints its name when it starts, and a file line
  names its phase and, while another subject runs beside it, its subject's
  short code.
- `run -l` syncs each subject's lecture list, then fetches the transcripts
  its lectures are missing through the app's own pass and prints how many
  came, how many Echo360 has not published yet and how many failed
  ([sync.md](./sync.md#a-lecture-sync-fetches-the-transcripts-it-is-missing)).
  `--videos` also downloads each lecture's Presenter screen.
- Subject codes match on prefix (`MULT20015` finds `MULT20015_2026_SM2`),
  with space, `-` and `_` alike (`paths::fold_code`), so `cs-101` finds
  `CS 101 Fall 2026` and its `CS_101_Fall_2026` folder; lecture ids match on a
  unique prefix as `oculus list -l` prints them.
- `list -l` and `lecture list` name each lecture's recording folder
  (`lectures.folder_rel`, `courses/<code>/Course/Recordings/<date>-<slug>`,
  `folder` in `--json`) once anything of it is on disk; it is how an agent
  finds a transcript by path ([architecture.md](./architecture.md#a-recordings-folder-is-chosen-once-and-kept-on-its-row)).

## keyd lifetime follows the platform

On macOS, `keyd install` registers a LaunchAgent. A keyd whose signed helper
app is nested in Oculus runs in place; any other has its whole helper app
copied to `.oculus/bin/Oculus Helper.app` in the data dir and swapped in with one
rename. `--from` takes the helper app or the keyd inside it, and refuses a
keyd outside a helper app. Without `--from` it takes the keyd in the CLI's
bundle, or in a debug CLI the output of `bun run keyd` in its checkout
([development.md](./development.md#oculus-keyd-is-built-apart-so-its-signature-only-changes-with-its-source)).

- macOS install and uninstall wait until `launchctl print` stops finding the
  old label before proceeding; `bootout` returns before launchd releases it.
- The stamp is written last, so a failed load is retried at the next startup.
- `--if-changed` installs nothing when the stamp holds the candidate's source
  hash and the registration already runs the expected program.

On Windows, the GUI starts the bundled resident broker and updates its
registration and stamp. `keyd install` cannot start it from the CLI: open
Oculus. `keyd status` only connects to an existing broker and never activates
one. `keyd uninstall` stops the verified broker before removing its
registration; the vault and DPAPI-protected master key remain. The release
broker requires the MSIX installation ([windows.md](./windows.md)).

On both platforms, `status` compares the installed stamp, the candidate's
source hash and the running keyd's reply. A release CLI with no keyd beside
it reports a broken installation.

## `run` and `index` take minutes per file, and that is not a hang

Parse and embed run in-process with no timeout from above
([parsing.md](./parsing.md), [retrieval.md](./retrieval.md)); a page counter
rewriting itself in place is how a long run is told from a stuck one.

- Embedding is the slower half: without a payment method Voyage allows under
  three pages a minute, so a large deck takes an hour.
- `index` re-embeds any file whose vectors came from another model, dim or
  instruction, or cover too few pages (`embed::is_embedded`). There is no
  migration between embedding spaces.
- `index --reparse` also parses again every file whose record predates
  `PARSER_VERSION`. It spends MinerU allowance and keeps the embeddings
  ([parsing.md](./parsing.md#pagesjson-is-the-only-evidence-a-parse-finished)).
- `index` obeys the spend guard Settings sets, because both processes read
  `voyage-usage.json`. Past it the client returns `BudgetReached`, which names
  the setting; waiting will not clear it.
- `status` reports the selected parser through `preflight`, so it never spends
  cloud quota; on the local engine it probes the loopback address with a
  three-second timeout.
- `run`'s sync prints a line per file, with the phase's count for modules,
  Ed lessons and Ed threads, and a line per subject that completes with the
  run's count, so a board of 400 threads counts up rather than going quiet
  ([sync.md](./sync.md#scraping-lives-in-rust-never-in-a-webview)).
- `lecture end` takes several ids or `--all` (lectures with a transcript whose
  end was never looked for; every one with `--force`) and prints a line, or a
  JSON object per line with `--json`, per lecture. `--dry-run` asks the model
  but writes nothing and never reads the columns migration 42 adds, so it runs
  against a database without them; the hidden `--print-prompt` prints the
  brief and the prompt and asks nothing
  ([chapters.md](./chapters.md#where-the-lecture-ends)).
- `lecture candidates`, `chapters` and `end` print their seconds in lecture
  time, as `transcript.vtt` counts, though the rows are stored on the file's
  timeline ([chapters.md](./chapters.md#what-is-stored)).

## Read commands fail loudly rather than return nothing

- `search` embeds the query with the same cloud model as the pages, so it
  needs a Voyage key and a network, and spends a few tokens. With no vectors in
  the current model's space it exits 1 and names `oculus index` — separately
  for "nothing indexed" and "indexed by a retired model" — because a caller
  given an empty result concludes the library has no answer. `status` prints
  the same split as `index` and `stale` lines. It takes a *set* of subject ids,
  since a prefix can match one course in two terms (`pages::retrieval::search_in`).
  Its hits are pages and, for lectures cut (by the app after a download, or
  by `lecture spans`) and embedded,
  lecture moments, in one ranking by score: a moment prints its date, title,
  range in lecture time and the `<recording folder>#t=<from>-<to>` reference
  that `lecture search` prints; `--json` tags each hit `"kind": "page"` or
  `"moment"`.
- `grep` covers both halves of the library: markdown on disk, and PDF page
  text that exists only in `pages`. Ripgrep over `courses/` misses every slide
  deck. It scans in subject-then-path order and stops at its limit, so a
  truncated result is biased; `-c` narrows before the limit applies. Under
  `-l` the limit counts files, as grep's does.
- No list command cuts a result short silently, since a caller reads a short
  list as everything there is: `grep` prints `stopped at N` and `files`
  prints `listed N of M`, on stderr under `--json` or `grep -l` so stdout
  stays a bare list. `files` and `search` print whole library paths, the
  spelling `read` and attachments take.
- `--in <path>` (repeatable) narrows `search` and `grep` to named files, and to
  folders when the path ends in `/` (`commands/query/within.rs`). A path may be
  spelt `courses/…`, `../courses/…` or absolute, in any case if nothing matches
  as spelt, and a document also goes by its parsed `.md` and an Office file's
  converted PDF. A path that names nothing is an error, before `search` embeds
  the query. Unparsed documents are named on stderr, and a call left with
  nothing it can read exits 1; `search` decides that before embedding too.
- `-c/--category` is one filter (`filter_categories`) behind `grep` and
  `files`, validated against `library::paths::CATEGORIES`. An unknown word is refused
  with the real list; a real category a subject lacks returns nothing.
- `read` uses the page numbers `search` reports and the viewer shows — all
  three key `pages.markdown` on `(file_id, page_no)`. An Office document's
  pages are its derived PDF's (`library::paths::doc_pdf_rel`); a spreadsheet's are its
  sheets, and with no rows yet `read` prints its `.md` from disk.
- `read` on a Jupyter notebook (`.ipynb`) prints its cells as markdown
  (`pages::jupyter`, shared with the app): markdown cells as written, code
  fenced in the kernel's language under `In [n]:`, streams, results'
  `text/plain` and error tracebacks (ANSI colours stripped) in plain fences,
  `[figure: image/png]` for a picture, and an HTML output by its
  `text/plain` alternative or not at all. A notebook older than nbformat 4
  is refused with a sentence that says to upgrade it in Jupyter.
- `read` on a notebook (a `notebook` row) prints page-picture paths, not text:
  `commands/query/notebook.rs` reads the manifest the app writes under
  `.oculus/whiteboard-pages/<file id>/` (`library::paths::notebook`) and lists each page's
  PNG with its age. A page whose picture is missing from disk is left out; with
  none left, or none ever written, it fails and says how to get them. A
  `whiteboard` row is not text and has no pictures, and `read` says so.
- `lecture search` is the lecture-recall eval's prototype ported as it is
  (`lectures/search/`): each transcript cut into windows of 30 s of cues, the
  query's `[a-z0-9]+` words less a stop list and single characters matched
  with OR, bm25 over an FTS5 table (`porter unicode61`) built in memory for
  the call, the best 60 windows merged into a passage when one recording's
  hits are within 45 s (the passage gains 0.3 of each merged score), then the
  best `-n`. No index is stored, so nothing goes stale and a read-only
  library is enough; the price is the build, paid on every call: about 0.3 s for a subject of
  140 recordings and 1.4 s for a library of 974 (release build). Times are
  lecture time, through `timeline::read_in_lecture_time`
  ([sync.md](./sync.md#saved-transcripts-are-in-lecture-time)), and each hit
  carries its citation, `<folder_rel>#t=<from>-<to>` in whole seconds. A
  subject that records each lecture twice returns both recordings. A query
  with no word left after the stop list, and a scope with no transcript on
  disk, exit 1; no matching passage is an empty result.
- The app calls the same search as the `search_lecture_text` command
  (`lectures/commands.rs`, typed by `searchLectureText` in
  `app/src/lib/search/lectureText.ts`; `subject_id` scopes it). It returns
  the hits as `--json` prints them, and where the CLI exits 1 for a query
  with no word left or a scope with no transcript on disk it returns an empty
  list, since as-you-type input is often only stop words. Unlike the CLI
  (any word), the app's search needs every word in one stretch, as the other
  Course content groups do. A database or
  ranking failure rejects. The app keeps one table of the whole library in
  memory (`search/cache.rs`) and filters a scope at query time, so a repeat
  search runs only the bm25 query and a subject's scores use the whole
  library's word counts. Each search first compares the library's stamp (the
  transcript rows, each file's modification time and size, and the saved
  voice-over) with the table's and rebuilds on any difference, so a saved,
  replaced, cleared or deleted transcript shows in the next search with no
  writer having to say so. Searches that start together build it once.
- `lecture read <id> [--from T] [--to T]` prints the cues that overlap the
  stretch as `[mm:ss] text`, in the same lecture time; `T` is seconds or a
  clock (`24:05`, `1:02:10`, `search::parse_clock`), and neither flag prints
  the whole transcript. It ends by naming the recording's `#t=` reference.
  A lecture with no transcript, a file gone from disk, `--to` before
  `--from`, and a stretch past the transcript's end exit 1, each saying why
  (the first, that a lecture sync fetches it).
- Read commands share subject-ID resolution in `commands/query/subjects.rs`: an omitted scope
  means every subject, while a prefix keeps every matching term and an unknown
  code fails before querying files.
- File lookup is tiered, not fuzzy: exact path, exact filename,
  case-insensitive filename, path substring. Only the best tier that matched
  counts, and a tie in it is reported, never guessed.
- With `--json`, success is one document on stdout and failure is
  `{"error": "..."}` on stderr with exit 1.

## Terminal writes and chat proposals share the board

The app's board reads these rows live, so no agent opens `oculus.db`. Chat
agents propose editable confirmation cards; the student's terminal retains
the write commands below. The rules
are in [projects.md](./projects.md); the CLI-shaped parts:

- `task add` with no `-p` writes an **unfiled** task, belonging to no project,
  so "write this down" does not first need a project id. `task list` with no
  `-p` spans every board, unfiled first; `--unfiled` shows only those;
  `--column` requires `-p`.
- `task add --batch` reads a JSON array and writes it in one transaction. An
  item names its parent by task id or by the `key` of an earlier item in the
  same array; `key` is never stored. The contract is spelled out in
  `task add --help`, and a test parses that documented JSON.
- An unknown `--column` is refused with the board's real ids: a task in a
  column the board lacks is invisible, not misfiled.
- `task move` alone changes a task's column, order and done-ness — they are one
  fact. `task refile` alone changes its project, carrying subtasks with it and
  mapping the column by kind; a lone subtask is refused.
- `-s` resolves a code matching two terms to the current term, and reports a
  tie that survives that. Omitting `-s` makes a personal project.
- `project update -s CODE` changes the subject and `--personal` clears it,
  keeping every task on the project. `project events [-s CODE]` lists the
  app's linkable calendar ids, including personal notes and fallback lectures;
  tasks and recordings hidden by a Canvas timetable are excluded. Project
  create/update takes `--event ID`; update with `--event ""` unpins. A missing
  id rejects the whole write. Pins are pointers, never foreign keys.
- Project create/update accepts `--brief-file FILE`, and task add/update
  accepts `--body-file FILE`; `-` reads stdin. These preserve UTF-8 Markdown
  verbatim and avoid multiline shell argument permission failures. Inline
  text and file input conflict; on update an empty file clears the field.
- `--tags "A,B"` (a `tags` array of names in a batch item) tags a task by name,
  ignoring case, and creates a name the registry lacks in the default colour,
  so an agent needs no separate step; on `task update` it replaces the set and
  `""` clears it. `--file PATH` / `--attach` / `--detach` link library files
  by the `relative_path` `oculus files` prints; a path matching no file, or
  several subjects' files, is refused and a batch with one rolls back whole.
  `task list` prints `#Tag` names after a title, `N files` as a count, and
  `--tag NAME` filters. `oculus tag` edits the shared registry (add, rename,
  recolour with a palette key, rm).
- `task show ID` reads the full notes, properties, effective tags, subtasks
  and related library paths. Its JSON has `task`, `tags`, `files` and
  `subtasks`, so agents can verify attachments rather than only a count.
- Planning Markdown, batch task input and memory bodies share the UTF-8
  file/stdin reader in `main.rs`; `-` is stdin and each command retains its
  own input validation.
- Every project and task it writes is marked `source: agent`.
- `calendar` combines Canvas events and the student's `local_events`, prints
  each id in text and JSON, and keeps personal events in an unscoped query.
  JSON includes end times, all-day state and the student's notes so change
  proposals can name the fields they read. Personal subjects are null.
  Only `local_<id>` events can be changed by a proposal. Timed events filter
  by their instant; an all-day local event stays visible on its local day.

Chat provider children carry `OCULUS_AGENT=1`. Before opening the database,
the CLI refuses project create/update; task add/update/move/refile/rm; tag
add/rename/color/rm; run, index, transcribe; lecture chapters/end; and Studio
voice/aligner downloads. Its error names the corresponding card. Auth and
keyd commands must be run by the student. Reads, memory, tooling and Studio
video work remain available. This gate is a confirmation rule, not a sandbox
security boundary: [harness.md](./harness.md) describes the containment and
how shared provider servers propagate it.

## Memory writes protect existing text

`oculus memory append` adds a line, or changes the line identified by
`--replace <fragment>`. A whole-page rewrite uses
`oculus memory write NAME --replace --body FILE` with the complete body. Use
`-s CODE` on either command to work in a subject's bucket.

`write` compares the final body after adding `--why`, `--how`, and
`--link`. It trims leading and trailing whitespace on both sides for
comparison. Interior whitespace, including line endings, is significant.
Creating a memory, filling an empty body, and editing front matter alone
work without `--replace`. Metadata-only edits preserve the body bytes.

Successful `write --json` emits one object on stdout.

```json
{"name":"gaps","path":"/path/to/gaps.md","subject":"CODE","created":false,"indexed":3,"outcome":"metadata_updated"}
```

`subject` is omitted for the cross-subject bucket. `indexed` counts the
memories in the bucket. `created` is true only for the `created` outcome.

| `outcome` | Meaning |
| --- | --- |
| `created` | A new memory file was written |
| `metadata_updated` | The front matter changed and the body stayed the same |
| `body_replaced` | An existing file's body changed, including a fill of an empty body |
| `unchanged` | The front matter and body match the existing file. The derived index is refreshed if needed |

A refusal exits 1, leaves stdout empty, and preserves the file and
`MEMORY.md` byte for byte. In human output it prints the current body and
the commands for adding a line or replacing the whole body. With `--json`
it writes one object to stderr.

```json
{"error":"This memory already has text. Use `oculus memory append` to add a line or `oculus memory write --replace` to rewrite the whole body.","code":"body_replacement_required","current_body":"- Existing line.\n"}
```

A malformed or invalid UTF-8 file is refused even with `--replace`.
The JSON error contains `error`, `code: "invalid_existing_memory"`, and
`path`. Other errors use the CLI's `{"error":"..."}` shape.

## `oculus docs` writes the agents folder

It fills `.oculus/agents/` in the data directory, the workspace every chat
thread runs in and where a terminal agent starts, so an agent there needs
no explanation of Oculus. Like every command it runs the launch moves first
([library-move.md](./library-move.md#they-run-before-anything-touches-the-data-dir)). Everything but the CLI reference is written by
`app/src-tauri/src/agents/`, which every sync also calls ([sync.md](./sync.md)).

```
<data>/.oculus/agents/
  AGENTS.md  OCULUS-CLI.md  OCULUS.md  TASTE.md
  memories/MEMORY.md             cross-subject bucket
  memories/<code>/MEMORY.md      one subject's bucket
  skills/<name>/SKILL.md          and any other files the skill ships
  skills-installed/<name>/        a skill installed from a link
  skills-installed/lock.json      where each installed skill came from
  .claude/skills/<name> → ../../skills/<name>   or ../../skills-installed/<name>;
  .agents/skills/<name> → ../../skills/<name>   none for a skill switched off
  .agents/skills.json            Antigravity's exclude list; the app writes it
<data>/courses/<code>/
  .oculus/agents/INSTRUCTIONS.md hand-written; nothing writes it
  .oculus/agents/memories → ../../../../.oculus/agents/memories/<code>
```

Each file has one of four lifetimes:

- **Generated, always overwritten**: `OCULUS-CLI.md` (walked from clap's tree,
  with a test asserting coverage), `AGENTS.md` and `skills/`, where a file a
  skill does not ship is deleted. An agent trusts these over `--help` and
  follows a skill as a procedure, so a stale one is worse than none.
- **Stubbed once**: `OCULUS.md`, which a human authors.
- **Merged**: `TASTE.md`'s guidance is re-rendered with the user's bullets
  carried under their headings, and each `MEMORY.md` is rebuilt from the
  memories beside it. Prose under a heading, or missing headings, is reported
  and left alone rather than guessed at.
- **Linked, never clobbered**: Unix links are relative, so the library can
  move. Windows copies skills with a content-hash sidecar: a
  managed copy refreshes with the generated source, while a user edit is
  preserved. Subject memory directories use Windows junctions. A memories
  link that aims elsewhere is relinked. A real
  `agents/memories/` folder in a course has its files moved into the bucket
  before it becomes a link. A subject's root holds no `AGENTS.md` of the
  app's: every thread starts in the workspace, and the sweep removes a link
  (or Windows managed copy) an earlier layout left there, never a file or
  link of the student's.

Skills are two folders (the built-ins and those installed from a link,
which `oculus docs` relinks but never writes) reached three ways: Claude Code scans
`.claude/skills` and Codex and Antigravity `.agents/skills`, walking up from
the working directory, and opencode reads a `skills.paths` config key. A
built-in skill switched off in Settings → Skills and MCP (the `agent_extras`
row in the library's database) is written but not linked, by `oculus docs`
as by a sync ([harness.md](./harness.md#every-thread-runs-from-agents-it-writes-there-and-in-the-students-own-files)). Nothing is written
to a home directory. Both memory buckets sit under the workspace because a chat
thread may write it, and a subject's `.oculus/` is protected
([harness.md](./harness.md)).

Generated docs and skills are rewritten by every sync, `oculus docs` and each
chat thread's start (`manager/session.rs`), so a thread reads this build's
skills. A sync links only the course folders it scraped (`link_course`); `oculus docs`
sweeps them all (`link_all`) and is the only writer of `OCULUS-CLI.md`. Help is rendered at 88 columns with colour off (clap's `wrap_help`), so output
depends on the binary, not the terminal; the global `--json` is hidden below
the root so it is not repeated under every subcommand. `OCULUS-CLI.md` is a
pull document that `AGENTS.md` says when to open.
[cli-reference.md](./cli-reference.md) is the same rendering, written by
`app/scripts/gen-cli-docs.mjs` only when the help changed
([development.md](./development.md#predev-is-the-whole-preflight-and-it-is-idempotent)).

## Gotchas

- An empty `search` result would read as "no answer" — keep failing loudly with the next command to run.
- Ripgrep over `courses/` misses PDF text — use `oculus grep`.
- A stale `oculus` documents and runs the wrong build — `bun run cli` deletes the binary before building ([development.md](./development.md#the-dev-cli-is-built-by-the-preflight-not-by-tauri-dev)).

The app and CLI share `%USERPROFILE%/Oculus` on Windows. Database and IPC
relative paths use `/`, filenames avoid Windows device names and trailing
dots, and authentication prompts use hidden terminal input on both platforms.

Revision commands (`cheat`, `quiz`, `artifact`) share validated database writers; draft acceptance and review scheduling belong to the frontend. See [revision.md](./revision.md#cli-writes-refresh-open-revision-views).
