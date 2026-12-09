# Parsing — PDFs into per-page markdown

Every PDF (and every Office document, as its LibreOffice-converted PDF) is
read by **MinerU** — its cloud service, or a MinerU server the
user runs on their own Mac over loopback — chosen in Settings → Parsing. Both
are HTTP calls made in-process from Rust; Oculus never starts or supervises
either. MinerU is ~100× faster than docling with formula enrichment, with 1% vs
18% of formulas failing to render in the maths engine on the benchmark deck.

## Where

| Piece | Location |
| --- | --- |
| The seam: trait, artifact contract, `ParseError`, `PARSER_VERSION` | `app/src-tauri/src/parse/mod.rs`, `app/src-tauri/src/parse/parser.rs`, `app/src-tauri/src/parse/record.rs`, `app/src-tauri/src/parse/error.rs` |
| MinerU cloud protocol + its `Parser` | `app/src-tauri/src/parse/mineru/client/` |
| Local MinerU server: its `Parser` and the probe | `app/src-tauri/src/parse/mineru/local/` |
| Result content-list loading; page rendering (shared by both engines) | `app/src-tauri/src/parse/mineru/mod.rs`, `app/src-tauri/src/parse/mineru/render/` |
| Cloud submission queue (window, in-flight cap) | `app/src-tauri/src/parse/mineru/batch.rs` |
| Cloud daily allowance + the two rate limiters | `app/src-tauri/src/parse/mineru/ledger.rs` |
| Result-download TLS: the expired-certificate exception and its state | `app/src-tauri/src/parse/mineru/result_tls.rs`, `app/src/lib/pipeline/resultCert.ts`, `app/src/components/sync/ResultCertWarning.tsx` |
| Token bucket, semaphore, retry ladder (shared with Voyage) | `app/src-tauri/src/providers/ratelimit/` |
| The `parse-status` event and shared wire payload | `app/src-tauri/src/parse/events.rs`, `app/src-tauri/src/runtime/pipeline_events.rs` |
| Call site; one thread per PDF | `app/src-tauri/src/sync/parse.rs`, `app/src-tauri/src/sync/phases/output.rs` |
| LibreOffice: the conversion and its queue, finding it, the managed copy, its commands | `app/src-tauri/src/sync/office/` (`convert.rs`, `find.rs`, `managed/`, `commands.rs`) |
| An Office file's PDF, made before its parse when missing or older than the original | `app/src-tauri/src/sync/doc_pdf.rs` |
| Opening any file by path (`file_view`): the guard, an Office file's PDF, a spreadsheet's text, the view cache | `app/src-tauri/src/library/files/view/` |
| Spreadsheets to text: conversion, page rows, startup reconcile | `app/src-tauri/src/pages/sheets/` |
| Skipping a file: the `parse_skip` command and its marks | `app/src-tauri/src/sync/scrape/mod.rs`, `app/src-tauri/src/parse/skips.rs` (`Skips`) |
| Prioritising a waiting file: `parse_prioritise` and `parse_set_viewed`, the two-tier ranks, the local engine's gate | `app/src-tauri/src/sync/scrape/mod.rs`, `app/src-tauri/src/parse/priority.rs` (`Priority`), `app/src-tauri/src/parse/mineru/local/gate.rs`, `app/src/hooks/sync/useViewedPriority.ts` |
| Artifact names and purging | `app/src-tauri/src/library/layout/derived.rs`, `app/src-tauri/src/library/paths/course.rs` |
| MinerU token commands (through `oculus-keyd`, else the keychain) + the pre-store token probe | `app/src-tauri/src/providers/mineru.rs`, `app/src-tauri/src/providers/credentials/` (`CloudKey`) |
| Engine selection, endpoint override, local probe | `app/src-tauri/src/parse/commands.rs` |
| Failure vocabulary, rendered | `app/src/lib/pipeline/parseState.ts` |
| Live job state, per-file failures, the app-wide latch | `app/src/stores/sync/parseStore.ts` |
| Background recovery sweep | `app/src/hooks/sync/useQualitySweep.ts` |
| Settings UI (engine, token, expired-certificate switch, endpoint, server status) | `app/src/components/settings/library/ParserSection.tsx` |
| The token field, shared by Settings and onboarding's Library step | `app/src/hooks/keys/useMineruKey.ts` (on `app/src/hooks/keys/useCloudKey.ts`) |

## MinerU's result CDN and its expired certificate

Results download from `cdn-mineru.openxlab.org.cn`, whose certificate has
expired. Settings → Parsing's "Accept an expired download certificate" is off
unless the student turns it on (`StoredParseSettings::accepts_expired_result_cert`:
only a stored `true` counts). On, `result_tls` re-verifies that host's expired
certificate as of its last valid second: chain, signatures and host name are
still checked, only the clock is excused. Any other host or certificate error
is refused, and a renewed certificate passes the ordinary check, so the
exception lapses on its own. Each handshake records what it found.

- Off, a download whose handshake rustls refused for an expired certificate
  fails at once, without the other two attempts, as `Offline` with
  `EXPIRED_REFUSED` (`result_transport_failure`,
  `parse/mineru/client/protocol.rs`), which names the setting and local
  MinerU as the two ways on. Any other transport failure — DNS, a timeout,
  a reset — keeps its own detail and is retried, whatever the last handshake
  recorded, and on, no failure is called the certificate; the Sync pipeline's
  `ResultCertWarning` reads "Parse results blocked", and Settings → Parsing
  says the same under the switch.
- On and in use, the warning reads "Expired certificate" and Settings says
  results are downloading anyway.

## Nothing falls back, so a failed parse must surface

The engine setting chooses *which* MinerU runs; it does not stack them, and a
parse that fails is never re-tried on the other engine. A failure means that
file has no markdown — no search, no `@`-mention, no Markdown view — and the UI
must say so. `ParseError` keeps the answers distinguishable:

| Variant | `kind()` | Retryable | Latching |
| --- | --- | --- | --- |
| `MissingCredentials` | `missing_credentials` | no | yes |
| `UnreadableCredentials` | `unreadable_credentials` | yes | yes |
| `Broker` | `credential_broker` | yes | yes |
| `RejectedCredentials` | `rejected_credentials` | no | yes |
| `QuotaExhausted` | `quota_exhausted` | yes, later | yes |
| `Offline` | `offline` | yes | no |
| `TooLarge` | `too_large` | no | no |
| `Document` | `document` | no | no |
| `VersionMismatch` | `version_mismatch` | no | yes |
| `NotReady` | `not_ready` | yes | no |
| `Io` | `io` | yes | no |
| `Cancelled` | `cancelled` | no | no |

- **`kind()` is a frozen vocabulary**; `Display` is prose and may change.
  `parseState.ts` matches `/credential|token/i` on `kind` to decide whether to
  point at Settings, which is why every credential variant carries that word.
- **`UnreadableCredentials` is not a missing token**: the keychain refused to
  hand one over (a denied prompt, or `oculus` inside an agent sandbox), so
  retrying can work once the prompt is allowed. `Broker` is `oculus-keyd`
  refusing this process or failing to use its vault
  ([below](#with-oculus-keyd-installed-no-oculus-process-holds-the-mineru-token)).
- **`latching` separates "this file is broken" from "parsing is down for
  everything"**. Both discriminants are optional — a failure from a previous
  session is only `error` in the DB — and unknown is never coerced into either.
- **The sweep reads the same discriminants**: `retryable === false` is never
  re-kicked, and a latch stands it down (one probe file after
  `LATCH_PROBE_AFTER_MS`).
- **Saving a token re-queues what only the token failed.**
  `useMineruKey` calls `parseStore.tokenSaved()`, which lifts the latch and
  drops this session's `missing_credentials` and `rejected_credentials`
  failures (and only those — a file MinerU couldn't read stays failed), then `sweepNow()` runs the sweep at once
  instead of at its next 15-minute tick. The sweep's usual budget applies, so
  a large backlog drains a few files per sweep.
- **An Office file LibreOffice could not convert is `Document`** with code
  `parse::CONVERSION_FAILED`, whose sentence names the conversion, not MinerU
  ([below](#an-office-file-without-its-pdf-is-converted-first)). One with no
  LibreOffice to run is `Document` with `parse::NO_LIBREOFFICE`, the one
  `Document` code with a `kind` of its own (`no_libreoffice`):
  `parseStore.libreOfficeArrived()` drops those failures whenever a
  LibreOffice status says found (after a download, or once installed), so
  the sweep may take them again; unlike `tokenSaved` it runs no sweep. An
  unreadable spreadsheet is `Document` with `parse::SHEET_UNREADABLE`.
- **`NotReady` is retryable and non-latching on purpose**: a local server that
  is stopped or still loading must not mark any file permanently broken.
- **`Offline` names its cause**: `providers::ratelimit::transport_detail` keeps ureq's
  source chain ("certificate expired", "connection refused") and drops the URL,
  and the sentence shows it. Every failure is also printed to stderr as
  `[oculus] parse failed: <path>: <sentence>`, since the DB keeps only `error`.
- **`Cancelled` is a skip, not a failure**: it reaches the UI as the terminal
  status `skipped` with no error fields, and stderr says
  `[oculus] parse skipped: <path>`. See below.

## A parse takes minutes, and only the engine bounds it

`parse_pdf` blocks for the whole round trip; every caller must be able to wait.
Nothing above the client imposes a deadline — it could only abandon work that
was still progressing.

- **Cloud**: `POLL_DEADLINE` (60 min) in `mineru/client/mod.rs` is the only one.
- **Local**: a connect timeout and no read timeout. `/file_parse` is minutes of
  silence on this machine's CPU, not a hang; connecting is instant or the
  server is not running.
- **Progress is counted, never inferred**: cloud sums per-task page counts;
  local reports a page count and then a finish, with no estimated bar between.
- **A running parse names its phase** (`parse::Phase`, the `phase` field of a
  `running` event): `converting` first, for an Office file converting during a
  sync or before a parse when its PDF is missing or older than the original
  (`parse::events::converting`), then `upload_wait` (its batch is submitted, another file is
  uploading first; carries `bytes_total`), `uploading` (`bytes_done` and
  `bytes_total`, at most two events a second plus the final 100%), then
  `processing`. A document over several tasks uploads its file once per task,
  so its byte total is the sum. Only the cloud uploads; the local engine
  reports `processing` alone, and an absent `phase` means `processing`.

**Concurrency belongs to each engine.** `sync/phases/output.rs` spawns one
detached thread per PDF. Cloud threads wait on the batcher's condition
variable. The local client's `PARSE_GATE` grants one permit because
`mineru-api` serves one request at a time. The client holds the permit from
before its first progress report until the result ZIP is off the socket.
Waiters stay queued in File Activity and consume no server connection.

**One parse per PDF.** A sync, the sweep and "Parse now" can ask for the same
file at once. `parse::InFlight` holds each PDF path while its parse runs; a
second caller waits (no timeout) and then takes the already-parsed path, which
emits `quality` without a second billed call.

**Every parse ends in `quality`, `error` or `skipped`.** `parse_pdf_reporting` catches a
panic on the parse thread (rendering, writing) as `Io` "the parser crashed on
this file", and a panic inside hayro while counting pages reads the same. The
cloud client counts pages on the caller's thread before submitting, so a PDF
that crashes hayro fails alone rather than through its batch.

**Pages are counted by the renderer** (`client::page_count`, used by both
engines, over `pdf_render::page_count`), the same count the embedder
rasterises against, since `page_no` is the join key. At most
`PAGE_COUNT_PERMITS` (2) PDFs are read and parsed by hayro concurrently so a
burst of downloaded PDFs does not spike memory and CPU. It opens a PDF encrypted
with an empty user password; a real password fails as `Document`
`encrypted-pdf`. `parse_file` reports its own refusals (not a parseable file,
not on disk) as `Io` too, so a sweep kick never vanishes.

## Office documents and LibreOffice

Every Office conversion (an import, a sync, a parse, `file_view` in the
library and in the agents' workspace) goes through `sync/office/convert.rs`:
headless `soffice --convert-to pdf` on copies in a scratch folder, with a
private `-env:UserInstallation` per run, so it runs while the student has
LibreOffice open and no copy writes a profile into their home.
`office_to_pdf` converts one document; a sync's queue hands
`office_files_to_pdf` several in one run, since starting LibreOffice is most
of a small document's conversion time. Each input is copied in as
`<index>.<ext>`, so two `notes.docx` from different courses cannot overwrite
each other's PDF. LibreOffice skips a file it cannot load and still exits 0,
so a missing PDF is that file's failure; a run that fails leaves every input
without one, and the sync converts each such file again alone
([sync.md](./sync.md#office-documents-are-stored-as-themselves-plus-a-derived-pdf)).

- **One run at a time.** Each call waits its turn on one process-wide
  lock (`convert::in_turn`); `soffice` holds several hundred MB, which
  levels off a few documents into a batch. A viewer is told `converting` before it waits
  (`doc_pdf::ensure`, `view/cache.rs`), so a document queued behind another
  still says "Converting…". `OFFICE_CONVERT_TIMEOUT` (180 s) per document
  covers the run, not the wait: a batch of N gets N times that.
- **Which LibreOffice** (`find.rs`), looked for when the turn comes: the copy
  Oculus manages, then `OCULUS_SOFFICE`, then the places installers use
  (`/Applications` and `~/Applications/LibreOffice.app`, Homebrew's
  `/opt/homebrew/bin` and `/usr/local/bin`; `Program Files\LibreOffice` on
  Windows; `/usr/bin`, `/usr/lib/libreoffice/program`,
  `/opt/libreoffice/program`, `/snap/bin` on Linux), then each `PATH` folder
  for `soffice` or `libreoffice` (`soffice.exe` on Windows). The first
  executable wins. Its version is `soffice --version`'s number, asked once per
  binary and modified time and kept in memory; `--version` makes no profile.
- **None found** is `NOT_INSTALLED`, which every caller words as itself: the
  viewer's `no-libreoffice`, the parse's `NO_LIBREOFFICE`, a sync's warning, an
  import's "added, but not converted". Nothing falls back to another converter.

### The copy Oculus manages

Where none is installed, Settings → Parsing and the viewer's card offer a
download, and nothing is fetched until the student presses it
(`managed/`; the screens are in [viewers.md](./viewers.md) and
[frontend.md](./frontend.md#settings--parsing-and-embeddings-switching-parser-is-free-switching-embedder-is-not)). macOS only: one pinned release (`managed/release.rs`, 26.8.3),
the `.dmg` for this Mac's architecture from The Document Foundation's archive
(299,927,705 bytes on Apple silicon, 309,939,485 on Intel), checked against
the size and SHA-256 TDF publishes. It goes to the state folder's
`bin/libreoffice/` (`keyd_core::paths::bin_dir`), which agents may not touch
and Start over keeps:

1. The image streams into `bin/libreoffice/.partial/`, hashed as it arrives;
   a wrong size or hash fails.
2. `hdiutil attach -nobrowse -readonly -noautoopen -noverify` mounts it inside
   `.partial/` (no Finder window, no admin rights), `ditto` copies
   `LibreOffice.app` out with its signature and resources, and the image is
   detached and deleted.
3. The copy's `soffice --version` must answer, and only then is
   `LibreOffice.app` moved to `bin/libreoffice/LibreOffice.app`, so a
   conversion never finds half a copy.

A failure or a cancel removes `.partial/`. One download runs at a time; a
second start joins it and gets its result (`managed/job.rs`). Remove deletes
`bin/libreoffice/` alone, after stopping a download and waiting for a
conversion that may be running it; an installed LibreOffice is never touched.
The app carries LibreOffice's licence and notices in
`LibreOffice.app/Contents/Resources/` (`LICENSE`, `LICENSE.html`, `NOTICE`).

Measured once into a scratch data dir (the ignored test in
`sync/office/tests/live.rs`): the 300 MB image took 193 s to download and
check on a ~1.5 MB/s mirror, unpacking and starting it 7 s; the app is 806 MB
on disk; a `.docx` then converted in 1.3 s. The copy is signed by The
Document Foundation's Developer ID, notarised and hardened, and a file our own
HTTP client writes carries no quarantine attribute, so Gatekeeper does not
assess it on first launch on the dev machine. **Unverified**: that a signed,
hardened-runtime Oculus launches it on a clean macOS account the same way.

Windows and Linux find an installed copy only; [windows.md](./windows.md)
says why Windows has no download.

The commands (`sync/office/commands.rs`): `libreoffice_status` (where it is,
its version, whether it is managed, the download's progress and size),
`libreoffice_download` (starts or joins; resolves with the status, rejects
with the failure's sentence or `cancelled`), `libreoffice_cancel`,
`libreoffice_remove`. Progress is the `libreoffice-progress` event:
`{ phase, received, total, error? }`, `phase` one of `downloading`,
`installing`, `complete`, `cancelled`, `error`. None of them makes a network
call but the download.

### Which formats convert

`paths::OFFICE_EXTS` (and the frontend's `office` kind) is `pptx`, `docx`,
`ppt`, `doc`, `ppsx`, `pps`, `odt`, `odp` and `rtf`: each converted to a PDF
like a `.docx`, parsed and embedded through it, and synced from Canvas by its
type (`sync::OFFICE_TYPES`) or, untyped, by its name. Tried with LibreOffice
26.2.5 and 26.8.3 on a real course `.docx` and `.pptx` and the `odt`, `rtf`,
`odp`, `ppsx` and `pps` LibreOffice made of them: each gave the original's
page count (19 pages, 10 slides), and the first pages, checked by eye,
matched it.

Apple's formats stay on the no-viewer page (the `office-other` kind):

- **`.numbers`**: Numbers' own sample document made no PDF (soffice exits 1).
- **`.key`**: a Keynote theme saved as `.key` converted to one black page with
  none of its content.
- **`.pages`**: a Pages template converted with its pictures but its text
  boxes misplaced.

No `.key` or `.pages` a student wrote was on hand; those were Apple's own
templates, so the two are not tested on a real course file.

## An Office file without its PDF is converted first

An import converts an Office file at once (`office_to_pdf`), and a sync queues
it on its background FIFO worker (`app/src-tauri/src/sync/phases/office_queue.rs`),
which converts what is queued together in one LibreOffice run, and waits for
it before returning. One
that arrives any other way — dropped in with Finder, written by a chat agent,
carried by the library move — gets a row from `reconcile_own_files` but no
`<name>.docx.pdf`. So `run_parse` converts a missing PDF itself
(`sync::doc_pdf::convert_due`), under the file's `InFlight` claim and
after the Trash hold and the skip check, before anything else; every caller
(the reconcile's kick, the sweep, Retry, `oculus index`) is covered.

- **A failure is `CONVERSION_FAILED`**, or `NO_LIBREOFFICE` when there was
  none to run (`doc_pdf::conversion_failure` tells them apart by the
  converter's `NOT_INSTALLED` answer), the same `Document` failure a sync's
  conversion ends in, and leaves no PDF. It is not retryable this session; a
  failure from an earlier session is unknown, so the sweep tries it once a
  launch. That is how rows stuck at `error` because the PDF was "not on
  disk" are picked up: the sweep's query takes `error` rows, and `parse_file`
  now accepts an Office original whose PDF is missing.
- **The PDF lands whole**: written to a dot-named temp beside it and renamed,
  so no viewer opens half a file and reconcile never rows the temp. It is
  hidden from Drive like any converted PDF (`paths::parse_artifacts`), and
  `doc-pdf-ready` tells the frontend, which redraws the file's Drive card.
- **A record that outlived its PDF stands**: with a `quality` record on disk
  the parse takes the already-parsed path after converting.
- **An original saved after its PDF converts again** (`doc_pdf::due`): a
  PDF whose modified time is older than the original's is stale, one as
  new or newer is current. A file in the library edited in place (Word
  saving `lab-report.docx`) keeps its old `.docx.pdf` until something asks
  for it: the viewer's `ensure` or a parse converts it again, under the same
  claim, so one conversion runs at a time. The new PDF lands whole like a
  missing one, and the file's parse artifacts are purged with the old one, so
  the parse after it is a full one, not the already-parsed path. A failed
  reconversion is the same failure and changes nothing on disk: the old PDF
  and its record stay.
- **A replaced PDF is parsed again**: `doc-pdf-ready` carries `replaced`,
  and the frontend (`reparseReplaced` in
  `app/src/hooks/backend/pipelineEvents.ts`) does what a sync's changed bytes
  do: both pipeline stages back to pending, the row's pages and its parse and
  embed statuses cleared (`resetFilePipeline`), then `parse_file`, whose
  `quality` queues the embed. A file with no row is left to the reconcile
  that rows it; a skipped one stays skipped. The CLI has no frontend, so an
  `oculus index` that converts a stale PDF re-parses it but leaves the
  file's page rows to that parse's upsert.
- **The viewer converts without parsing** (`file_view`, below): it tries the
  same claim without waiting, and while a parse holds it, looks for the PDF
  every 300 ms rather than wait minutes for the parse to end.
- `OFFICE_CONVERT_TIMEOUT` (180 s per document in the run) bounds
  LibreOffice, and nothing else is layered on it.

## `file_view` opens any file by its path

`file_view(relativePath, converting)` is what a viewer asks before it opens a
file, with a `files` row or without one
(`app/src-tauri/src/library/files/view/`). The path is model output (a chat
cites it), so `guard` checks it by its spelling and again once the disk has
resolved its links: the library (`layout::in_library`, but not a subject's
hidden `.oculus/`), the agents' workspace's `outputs/` and `attachments/`
(`agents::OUTPUTS_DIR`, `agents::ATTACHMENTS_DIR`), with no dot-name below
them, and what the viewers wrote into the view cache, with no link on the
way ([viewers.md](./viewers.md#archives-and-e-books-are-read-in-rust)).
Anything else is `outside-library`: the vault, memories, skills, `..`,
an absolute path, a link out of an allowed folder.

It answers `{ size, modified, face }` (`modified` in Unix milliseconds, as
Drive's entries carry it), and `face` is what Rust derived:

- **An Office file** is `{ type: "pdf", path }`, the PDF to hand `pdf_open`.
  In the library it is the sibling `<name>.docx.pdf` through
  `sync::doc_pdf::ensure`, made again when it is older than the original
  (joining a parse's conversion, refusing a file in the Trash, telling
  Drive with `doc-pdf-ready`). In the workspace nothing is
  written beside it, since the agent would see a second file: the PDF goes
  to the state folder's `view-cache/` (`paths::view_cache_dir`), named by the
  hash of the source path and of its size and modified time, so an edit
  converts again and replaces the stale entry; two opens at once convert
  once. A file the cache itself holds (an archive's entry) converts the
  same way. `pdf_view` opens a PDF in that folder and nothing else of the
  state folder (`files::view::cache_file`).
- **A spreadsheet** is `{ type: "markdown", text }`: a library sheet's
  `<name>.xlsx.md` when it is no older than the sheet, else the same text
  built in memory by `pages::sheets::text`, which `convert` writes. Nothing is
  written, no row is touched, nothing is purged.
- **Anything else** is `{ type: "text" }` when it is at most 1 MiB of valid
  UTF-8 with no NUL (a PDF never is), read with `read_course_file`; otherwise
  `{ type: "none" }`, and the frontend's kinds table decides.

`converting` hears `"converting"` once, when a conversion runs or is waited
on. Refusals are codes the viewer words: `outside-library`, `not-found`,
`no-libreoffice`, `office-conversion`, `sheet-unreadable`, else the sentence
([viewers.md](./viewers.md)).

## A skip ends a parse without failing it

`parse_skip(relativePath, subjectId, skip)` marks the PDF in `parse::Skips`,
keyed like `InFlight` (`sync::parse::parse_key`), and emits `skipped` at once, so the
row settles whether or not a parse is running. `skip: false` clears the mark
and emits nothing; the frontend then calls `parse_file`. The mark lives only in
memory; across restarts the skip is the row's `files.parse_status = 'skipped'`,
which the frontend writes, and which `oculus index` (`db::store::pdf_files`) and
the background sweep both pass over.

Every engine ends a marked file as `Cancelled`, without billed work where it
can and without artifacts always:

- **`run_parse`** returns `Cancelled` before calling the backend, and discards
  a result that lands after a skip. An already-parsed file still takes the
  already-parsed path.
- **Cloud**: a marked document leaves its batch before the ledger reservation
  and the submit, is checked again before each `PUT`, and fails its upload
  body's next read mid-`PUT`. A skip while its batch polls drops it, and its
  result is never fetched. `CloudDocument::wait` registers a waiter with
  `Skips::watch`, so `Skips::mark` wakes the waiting thread directly without
  periodic polling; the document is then abandoned, so clearing the mark
  for a fresh parse cannot revive it.
- **Local**: a blocking `/file_parse` cannot be aborted cleanly, so the mark is
  checked before and after taking `PARSE_GATE` and after the request returns.

## A waiting parse can be pushed to the front

`Priority` (`app/src-tauri/src/parse/priority.rs`) ranks waiting parses in two
tiers ahead of arrival order, keyed by the same PDF path used by `InFlight` and
`Skips`:

1. **Manual (`parse_prioritise`)**: explicit student presses, kept in press
   order.
2. **Viewed (`parse_set_viewed`)**: a single replaceable slot for the
   PDF-backed file currently open in a viewer (`useViewedPriority`), so
   browsing replaces the viewed slot without accumulating a queue or burying
   manual presses.

Either rank is cleared when the parse ends. Active work continues while rank
determines which waiter goes next.

- **Cloud batches** are selected when an in-flight slot frees. Files above
  the solo-upload threshold go first, ranked within that group. For a
  regular batch, the best-ranked job determines the compatibility key.
  Compatible jobs fill the batch by rank, then arrival order.
- **Cloud uploads** are picked individually as each PUT finishes. Ranked
  files go first, followed by the smallest waiting files, so **Prioritise**
  still affects a file waiting to upload inside a submitted batch.
- **Local requests** get the permit in rank order, with arrival order as
  the tie-breaker. The gate reads the ranks when it chooses the next
  waiter.

## `.pages.json` is the only evidence a parse finished

The seam owns the contract, not the parsing: nothing in the `parse/` seam may
assume the cloud. Where each artifact lives is `library::layout::derived`'s
([architecture.md](./architecture.md#one-module-owns-every-path-shape-in-the-library)):

- `<stem>.md` — full-document markdown, derived from the record, beside the
  PDF.
- `<stem>.pages.json` — `{pdf, mode, parser_version, page_count, pages:
  [{page_no, markdown, blocks?}]}`, keyed by 1-based `page_no`: **the join key
  retrieval rests on** ([retrieval.md](./retrieval.md)). `blocks` is below.
  It is a machine record, so it sits in the subject's hidden
  `.oculus/derived/`, at the PDF's own folder path
  (`courses/<code>/.oculus/derived/Course/Files/<stem>.pages.json`); a
  top-level PDF's sits in the data folder's own
  (`.oculus/derived/Videos/<stem>.pages.json`), and a PDF under a dot-name
  keeps it beside itself.
- `<stem>_images/` — beside the PDF; its *name* is the link prefix written
  into the markdown, so both are computed in `parse/record.rs`, never by a
  backend.

**The record is written last, via temp+rename** (a temp name unique per
write), so an interrupted parse cannot look finished. `parse_mode` reads only `mode`: `"quality"` means done,
anything else (missing, unreadable, another mode) means parse it. The string
is frozen, and there is one tier.

The `.md` is derived from the record: the already-parsed path rebuilds a
missing one (`ParseOutput::restore_markdown`) before it emits `quality`, with
no re-parse.

`oculus index` reconciles `files.parse_status` with the disk
(`db::store::reconcile_parse_status`): a record means `quality`; without one a
stale `queued`/`running`/`quality` is cleared, but `error` and `skipped` stay.

`PARSER_VERSION` moves only when the artifacts change shape. `parse_mode` does
**not** check it, so a bump never re-parses the library; it is enforced by the
`Health` handshake, which refuses a backend with another version, naming both.
Older records keep reading: every field added since is optional.

`oculus index --reparse` is the one way to bring old records up to date. A
file whose record is `quality` but whose `parser_version` is missing or below
`PARSER_VERSION` (`parse::is_outdated`, an untyped read like `parse_mode`) skips
the already-parsed short-circuit and runs the ordinary parse path; every other
file behaves as plain `index`. It spends MinerU allowance and **keeps the
embeddings**: nothing is purged, the old record stands until the new one lands,
`record_pages` rewrites `pages.markdown`, and `.emb.json` — keyed on page
images and page count — stays current, so ingest skips the file. The app's
parse path never re-parses on version.

### `blocks`: where each rendered item sits

Each page lists one block per **rendered** content-list item, in markdown
order (after the header sort): `{kind, bbox, start, end}`.

- `kind` is MinerU's raw `type` (`text`, `header`, `equation`, `image`,
  `table`, `chart`, …); a `text_level` heading stays `text`.
- `bbox` is `[x0, y0, x1, y1]` as **fractions of the page**, top-left origin,
  y down: MinerU's content list gives 0–1000 integers, divided by 1000 and
  clamped to [0, 1]. Multiply by the page size in points to place it.
- `start..end` are **UTF-16 code-unit** offsets into that page's `markdown`
  (the consumer is JS `String.slice`), covering exactly the item's text — the
  `"\n\n"` between items is outside every block. An image or table and its
  footnote are one item, so one block.
- Items the renderer drops (boilerplate, footers, size-filtered crops,
  empties) have no block; neither does a rendered item without four finite
  numbers spanning a non-empty box — never a zero box. Blank pages, pages
  `ParseOutput::new` gap-fills, spreadsheets and records written before
  version 3 have none, and the key is omitted when empty.
- Tracking blocks never changes the markdown; `render.rs`'s tests pin it.
- Readers: the PDF↔Markdown sync ([viewers.md](./viewers.md)) and Studio's
  slides, which crop a block's box from the page
  ([studio.md](./studio.md#slides-crop-a-library-pdf-page)).

A result with no content list writes **nothing**. Changed bytes purge the
artifacts (`library::paths::purge_parse_artifacts`) before re-parsing, or a stale
record would serve old markdown forever.

## Both engines produce the same artifact, so switching costs nothing

`mineru/render/` is shared: both engines hand it a MinerU content list. The local
client's form fields (`backend=pipeline`, `lang_list=ch`, `formula_enable`,
`return_content_list`) match the cloud client's hardcoded parameters — **pins,
not settings**; changing the first two is a re-parse of everything.

So the engine select has **no confirmation, and none should be added** for
symmetry with the embedding select, whose engines are different vector spaces
([retrieval.md](./retrieval.md#one-space-or-the-ranking-is-noise)).
`parse_config()` reads the `parse` settings row — `engine` (`cloud` | `local`)
and an optional `engineUrl` — and caches it in memory per database path
(invalidated by the `parse_set_*` commands); anything missing means `Cloud`.
`parse::backend()` hands the resolved `ParseConfig` directly to the chosen
engine.

- **Both engines are always offered**: someone must be able to select Local and
  *then* start their server. Reachability is a status line, not a gate.
- **Switching engine drops the `engineUrl` override**, which would otherwise
  aim the new engine at the old one's address. Empty means the default.
- **The token row renders only under Cloud** — a key field under a backend that
  cannot use it invites pasted secrets.
- **Settings states the privacy boundary for the selected engine**: Cloud sends
  every PDF to MinerU's PRC-hosted service (`mineru.net`,
  `cdn-mineru.openxlab.org.cn`), which gives no guarantee that uploads or
  results are deleted; Local sends nothing off the machine. Onboarding's
  MinerU card says the same before a token is asked for.

## The local engine is one request per PDF to a server the user runs

MinerU's own server offers `POST /file_parse`: one multipart request in, one
result ZIP out — no batching, quota, token or keychain. The default origin is
`http://127.0.0.1:8000` (`LOCAL_BASE_URL`), where MinerU binds. Users install
and start it themselves:

```bash
uv tool install -U "mineru[core]>=3.4,<4"
MINERU_API_OUTPUT_ROOT="$HOME/.cache/mineru-api" \
  mineru-api --host 127.0.0.1 --port 8000
```

- **The `<4` pin is load-bearing.** MinerU 4 removes `/file_parse` for a
  `/v1/...` API, so every parse would 404, and replaces `pipeline` with
  quality tiers whose markdown would not match the cloud's.
- **`MINERU_API_OUTPUT_ROOT` keeps parses out of the user's folders.**
  `mineru-api` writes each parse under `./output` in its working directory and
  `/file_parse` takes no `output_dir`; the server sweeps them only while it
  keeps running.
- **Install directly, not in Docker**: a macOS container cannot reach MPS/MLX.

`mineru::local::probe` returns `reachable` (`/health` said `healthy`), `unreachable`
(nothing answered, or it is still loading models) or `version_mismatch`
(`/health` 404s but `/v1/health` answers: a MinerU 4); Settings prints Rust's
sentence, which alone tells the `unreachable` causes apart.
`parse_probe_local`'s optional URL tests the endpoint field before it is saved.

The ignored test `a_real_mineru_answers_the_way_this_client_expects` in
`mineru/local/tests.rs` is the only check that the form fields match a real server.

## The cloud engine batches because the API has no per-file endpoint

A batch is a list of names; MinerU returns one signed upload URL each, every
file is `PUT`, and one endpoint is polled until each task has a result ZIP.
The window is **5 s or 20 files**, with **8 batches in flight**.

- **Polling starts only after every `PUT`**, so a slow upload holds back its
  whole batch. A file over `SOLO_UPLOAD_BYTES` (8 MiB, `mineru/batch.rs`)
  therefore never shares one: it leaves at once as a batch of one, and the
  window gathers only smaller files.
- **Within a batch, the smallest file is `PUT` first.**
- **Uploads and result downloads end on a stall, never a deadline**
  (`TRANSFER_STALL`, 120 s without a byte, in `mineru/client/mod.rs` and
  `result_tls::agent`). ureq's overall `timeout` would fail a slow but moving
  `PUT` at its response read, after every byte had gone up.

- **Pages come from `content_list.json`, never the ZIP's flat `.md`**, which
  has no page boundaries and drops `header` items (slide titles).
- **Failures are scoped**: a malformed result, a `failed` task or a refused
  upload condemns that document; only credentials, quota and a dead poll
  channel condemn the batch.
- **Errors carry a code, never the server's text** — MinerU's error bodies can
  quote the signed URLs it issued.
- Images stage in a scratch directory named unlike the link prefix, so a parse
  that dies halfway cannot overwrite prior artifacts.
- **A result ZIP unpacks within limits**, from either engine
  (`safe_extract` in `mineru/client/archive.rs`): every entry must land inside
  the destination, at most 20,000 entries, 256 MiB an entry and 1 GiB in all.
  Sizes are counted as bytes are written, not taken from the archive's
  headers; past a limit the partial file is removed and the document fails
  as `oversized-result-zip`, which surfaces like any failed parse.

**The ledger (`mineru-usage.json`) guesses what is left**, because MinerU has no
endpoint that says. Files over 200 MB or 200 pages are refused before upload;
Oculus's own budgets are 50 submits/min, 1000 polls/min and 5000 files/day.
Reservations are taken before the network call and **never given back** — a
rollback drifts the count optimistic, toward server-side rejections. MinerU's
`-60018` latches the ledger until the day rolls over (assumed UTC+8).

**The token lives in `oculus-keyd`'s vault, or in the keychain without keyd**
— never SQLite, the WebView, a payload or a log. `mineru_set_api_key` checks it
first, in the app with the token just typed, by GETting a non-existent task:
401/403 is a refusal (`A0202` invalid, `A0211` expired), anything else passed,
and an unreachable MinerU stores it as `unverified`. Only then is it stored,
through keyd when keyd is installed. The client keeps no rejection latch;
`parseStore`'s session-scoped `ParseLatch` does, and saving a token lifts it
([above](#nothing-falls-back-so-a-failed-parse-must-surface)).
`parse_settings` reports a refused check as `credentials_error`, which Settings
shows in place of "no token".

## With `oculus-keyd` installed, no Oculus process holds the MinerU token

`MinerUCloud::with_config` picks the route once per client, sharing one
`Credentialed` broker per library folder (`shared_broker`) so concurrent parses
reuse pooled `oculus-keyd` connections, as Voyage's does
([retrieval.md](./retrieval.md#with-oculus-keyd-installed-no-oculus-process-holds-the-voyage-key)).
If the API root is MinerU's own (`https://mineru.net/api/v4`) and keyd answers
`has mineru`, the two token-bearing calls (the batch submit and the poll) are
keyd `forward`s under `/api/v4/`. Only an absent keyd means the direct path
with the keychain's token, and a hand-edited `engineUrl` always takes it. The
signed upload PUT and the result download carry no token and always go direct.

- Both routes hand `api_json` the same status, headers and body, so the 429
  wait, the auth codes, the `-60018` latch and the retry ladder read one way.
- keyd's errors map onto `ParseError`: `missing` is `MissingCredentials`,
  `keychain` is `UnreadableCredentials`, `upstream` or a dropped socket backs
  off and ends `Offline`, and a refused caller, request or damaged vault is
  `Broker`.
- The batch id MinerU returns goes into the poll's path, and keyd refuses any
  path with characters outside a plain set. So on either route an id that is
  empty or holds anything but `[A-Za-z0-9._~-]` fails that batch's documents
  as `Document` with code `batch-id`; later batches still run.
- Every client through keyd shares one batch key, so documents still travel
  together.

## Spreadsheets are converted to text, never parsed

A workbook (`.xlsx`, `.xlsm`, `.xls`, `.ods`) is read in-process by `calamine`
(`app/src-tauri/src/pages/sheets/`) and written beside the original as
`marks.xlsx.md`: `# marks.xlsx`, then a `## <sheet>` section per worksheet
holding its filled extent as a GFM table, first row as the header (`(empty)`
for a blank sheet). No PDF, no MinerU call, no embedding: a sheet's text is
all there is to it, and a whole sheet makes no usable page image.

A `.csv` takes the same route as a one-sheet workbook named after its file,
read by `csv_rows` rather than calamine: quoted fields, `""` and line breaks
inside quotes, CRLF or LF, a UTF-8 BOM dropped, non-UTF-8 read as Latin-1,
and `;`, tab or `|` as the delimiter when the first line uses it more than `,`.
It has no formulas or merges, so it is only the table.

- **The table holds values**, each formula cell's stored result. A formula
  the file stored no result for (a workbook written by a script and never
  recalculated) shows in place as `=FORMULA`.
- **A merged block repeats its value** in every cell it covers, so each row
  reads on its own (a rubric's section label, a grouped header). xlsx and xls
  record merges; calamine reads none from ods, whose blocks stay top-left only.
- **`Formulas:` follows the table** when the sheet has any: one bullet per
  pattern, in order of its first cell. Cells whose formulas match once each
  A1 reference is made relative to its own cell (`$` parts stay absolute) —
  a run copied down or across — share a line naming the blocks they cover and
  the first cell's formula: `- D9:E14, D20: =PROPER(G9)`. A sheet lists 200
  patterns, a line 20 blocks, then `… and N more`. calamine expands an xlsx
  shared formula into each cell; an xls one it does not decode, so only cells
  with a formula of their own are listed there.

- **Each worksheet is one `pages` row**, page 1 the first sheet, so
  `oculus read --pages`, `oculus grep` and the lexical index see it.
  `pages::sheets::record` replaces the file's rows outright (`db::store::replace_pages`),
  sets `parse_status = 'quality'` and clears the embed columns.
- **It ends in the events a parse ends in** (`quality`, or `error` as a
  `Document` failure), so its File Activity row settles; nothing is queued,
  started or skippable. A failure deletes its text and pages, never falls
  back to LibreOffice.
- **Three callers**: a sync converts at download, and again for unchanged
  bytes whose `.md` is missing (`pages::sheets::needs_conversion`); `parse_file`
  converts on request (an upload's kick, a Retry); app startup runs
  `pages::sheets::reconcile` over every sheet on record.
- **A sync's conversion can beat the frontend's write of the `files` row**,
  so `pages::sheets::record` inserts a bare row when there is none and the frontend's
  upsert fills in the rest.
- **PDF-route files of a sheet are swept**: a `.xlsx.pdf` or
  `.xlsx_images/` beside it, or a `.xlsx.pages.json` or `.xlsx.emb.json` in
  `.oculus/derived/`, makes
  `needs_conversion` true, and the conversion deletes them
  (`library::paths::purge_parse_artifacts`) before writing its text.

## Gotchas

- Never add a fallback between engines or let a failure look like success — a PDF silently loses its markdown.
- Never wrap a parse in a timeout — it abandons parses that were progressing.
- Don't add a confirmation to the parse engine select — switching invalidates nothing.
- Don't drop the `<4` from the install line — every local parse 404s.
- Don't write `.pages.json` before the other artifacts — a crash then reads as a finished parse.
- Don't remove `PARSE_GATE` — sockets park for minutes in a single-request server's queue.
- `*.pptx.pdf` (LibreOffice-converted) has never been parsed in this library and has no fixture.
- Golden fixtures live in gitignored `data/parse-fixtures/` (`shasum -a 256 -c MANIFEST.sha256`) and stay out of the repo; `mineru/render/`'s differential tests are in it.
- Rust comments citing `sidecar/*.py` refer to commit `f875bb1`, where `mineru/render/`'s original lives.
