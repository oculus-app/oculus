# Retrieval

Semantic search over the library, built on **page images**, not extracted
text, embedded in-process from Rust by `voyage-multimodal-3.5` behind a seam
shaped like the parser's ([parsing.md](./parsing.md)). A lexical FTS5 index
over the same pages sits beside it.

## Where

| Piece | Location |
| --- | --- |
| The embed seam (trait, `.emb.json`, `EmbedError`, config, handshake) | `app/src-tauri/src/embed/mod.rs` |
| Page rasterizer, parallel within a document | `app/src-tauri/src/embed/raster/` |
| hayro rendering shared with the PDF viewer, and its memory budget | `app/src-tauri/src/library/pdf_render/` |
| Measuring the rasterizer's memory and speed over the library | `app/src-tauri/examples/render_memory.rs` |
| Voyage client — the `Embedder` | `app/src-tauri/src/embed/voyage/client/` |
| Allowance, spend guard, throttle, tier detection | `app/src-tauri/src/embed/voyage/ledger/` |
| Request packing and per-image ceilings | `app/src-tauri/src/embed/voyage/batch/` |
| Token bucket, semaphore, retry ladder (shared with MinerU) | `app/src-tauri/src/providers/ratelimit/` |
| Cost of an outstanding run, before it runs | `app/src-tauri/src/embed/estimate.rs` |
| Engine selection, throwing the index away, `embed_blocked` | `app/src-tauri/src/embed/commands.rs` |
| The `embed-status` event and shared wire payload | `app/src-tauri/src/embed/events.rs`, `app/src-tauri/src/runtime/pipeline_events.rs` |
| API key: through `oculus-keyd` when installed, else the keychain | `app/src-tauri/src/providers/voyage.rs`, `app/keyd/core/src/client.rs` |
| The key field, shared by Settings and onboarding's Library step | `app/src/hooks/keys/useVoyageKey.ts` (on `app/src/hooks/keys/useCloudKey.ts`) |
| Ingest, brute-force cosine search, `PAGES_FTS_SQL` + `fts_tests` | `app/src-tauri/src/pages/retrieval/` |
| Who writes `pages.markdown` (`db::store::upsert_pages`, `db::store::replace_pages`) | `app/src-tauri/src/sync/parse.rs`, `app/src-tauri/src/pages/sheets/db.rs`, `app/src-tauri/src/db/store/files.rs` |
| `pages` table schema | `app/src-tauri/src/db/migrations.rs` |
| The serial index queue (app side) | `app/src/stores/sync/indexStore.ts` |
| Frontend embed calls, `embedReady`, backlog query | `app/src/lib/pipeline/retrieval.ts` |
| Lexical query (`searchPageText`) | `app/src/lib/db/search.ts` |
| The library's words for "did you mean": `library_vocabulary` over `pages_fts`'s terms, titles and the lecture cache | `app/src-tauri/src/lectures/vocabulary.rs`, `app/src-tauri/src/lectures/search/words.rs` |
| Parse → embed hop | `app/src/hooks/backend/useBackendEvents.ts` |
| Terminal query path (`oculus search`) | `app/src-tauri/src/bin/oculus/commands/query/` |
| Lecture spans: cut at slide changes, frames, embed run, the queue's commands, the background cut after a download (`auto.rs`) | `app/src-tauri/src/lectures/spans/` |
| `lecture_spans` rows, and the lecture backlog | `app/src-tauri/src/db/store/lecture_spans.rs` |
| Settings' Cut older lectures row, and the player's failed-cut line | `app/src/components/settings/library/embedding/LectureCutRow.tsx` (`app/src/stores/lectures/lectureCutStore.ts`), `app/src/hooks/lectures/useLectureCut.ts` |
| Ranking moments with pages (`Ranked`, `MomentHit`) | `app/src-tauri/src/pages/retrieval/moments.rs`, `search.rs` |
| A frame file as the PNG the seam sends | `app/src-tauri/src/embed/raster/image_file.rs` |
| Cutting and embedding one lecture by hand | `app/src-tauri/src/bin/oculus/commands/lecture_spans.rs` (`oculus lecture spans`) |

## Page images are embedded, not text — measured

On real course decks (152 pages, re-run at 908 with topically adjacent
distractors), image ties text on ordinary questions and **roughly doubles
recall on formula/diagram/screenshot pages**, where extracted text is garbage
and never recovers even at rank 3. Averaging image and text vectors scored
*worse* than image alone. This is why `embed/raster/` exists: MinerU returns
cropped figures, never page rasters.

- **512 dims**: indistinguishable from 2048 under Matryoshka truncation, at a
  quarter the storage; stored as 1024 bytes = 512 × f16.
- **Brute-force scan, no ANN index**: a degree is a few thousand pages, single-
  digit MB at 512 dims; a 6.5× bigger library cost one query of recall.
- **The page is the chunk**: slide pages run ~90–760 chars, so nothing is
  sub-chunked.

## Nothing downstream of ranking touches a vector

`embed::backend()` returns the embedder the settings row selects; call sites
never name a client. Each page is rasterised and sent → the vector lands in
`pages` beside that page's markdown, keyed on `(file, page_no)` and **stamped
with the model and dim** → a query is embedded by the same backend → Rust ranks
by dot product over vectors *in that space* → hits carry markdown and the
`(file, page)` ref. The scan reads page IDs and packed vectors, scores on a
blocking worker without allocating decoded vectors, and keeps the top `limit`
(at most 50). Only those winners load markdown and file metadata; both reads
share one SQLite snapshot, with scan order breaking score ties.

Ingest reads and validates each parse/embed JSON artifact once on its blocking
worker, and uses the already-read parse page count to check cached coverage.

A PDF's `.emb.json`, beside its `.pages.json` in the `.oculus/derived/` of
its subject or, for a top-level file, of the data folder
(`library::layout::derived`), records that it is indexed
(`{pdf, model, dim, dtype, instruction, page_count, pages}`), written
temp-then-rename.

Embedding and parsing meet **only** on `(file, page_no)` via `.pages.json`.
Both count pages with the same function (`pdf_render::page_count`), and the
Voyage client still checks the renderer's count against the parse record's
before billing a pixel, since the file can change after its parse.

## One space, or the ranking is noise

Two embedding spaces in one `pages` table produce no error: every dot product
returns a number and the results are confident, unrelated slides. So:

- `embed::Health::check` **refuses** a backend whose model or dim differs;
  `embed::preflight` is the only way a call site reaches a backend.
- **Every scan in `pages/retrieval/` filters on `embed_model` and
  `embed_dim`**, of `pages` and of `lecture_spans` alike. A vector from another
  model is not deleted, just never compared.
- **`IndexStats` reports `pages_embedded` (searchable now) and `pages_stored`
  (every blob)**, with `pages_stale`/`stale_models` naming the difference.
- **`embed::is_embedded` checks model, dim, instruction *and* page coverage**
  against the parse record — a cloud run can lose one page to a refusal, and
  without the count that page would never be retried.
- **`getUnembeddedPdfs` counts current-space vectors, not
  `files.embed_status`**, a sticky flag with no memory of which space set it.
- **Changing the engine throws the index away in the same call**
  (`embed_set_engine`): records first, then the page and span vectors in one
  transaction (the spans and their frames stay), then the setting — a
  failure can leave an index to rebuild, never a setting that names one space
  while the table holds another. Re-selecting the current engine is a no-op.

A re-index is just a re-run (`oculus index`, or **Build the index**), since
`is_embedded` rejects old records; don't write a migration between spaces.
`Engine::Local` ships no embedder in this build: Settings refuses it and it
resolves to `EmbedError::NotReady`, never to the cloud.

## Voyage's rate-limit tier is why an embed can take an hour

- **No payment method means 3 RPM / 10K TPM; with a card, tier 1 is 2000 RPM /
  2M TPM** (`FREE_*`/`TIER1_*` in `voyage/ledger/mod.rs`). A 200-DPI slide bills
  ~2M px ≈ 3,571 tokens, so the free tier is **under three pages a minute** —
  a large deck genuinely takes an hour; tier 1 does the library in minutes.
- **Voyage downscales every image to 2,000,000 px before billing**
  (`BILLED_PIXEL_CAP`). `RENDER_DPI` stays 200 anyway: pixels past the cap cost
  bandwidth, not tokens or quality, and every stored vector was rendered at 200.
- **The tier is detected, never declared.** A 429 is routine:
  `EmbedError::RateLimited` is retryable and **not latching**, or the free tier
  would read as a broken key instead of a slow one.
- **The per-request token budget follows the learned tier**, not only the API's
  320K maximum: a request larger than the per-minute ceiling is refused with a
  429 and no `Retry-After`, so packing to 320K on the free tier is a livelock.
- **The free grant is per account** — 150B pixels, then $0.60 per billion — and
  the whole library is a few percent of it. A card buys speed, not savings; UI
  that offers a card to avoid a charge would be false.

**No deadline sits above the client.** `ingest` blocks for the whole round trip
and the client paces itself; a second deadline could only abandon progressing
work (same rule as [parsing.md](./parsing.md#a-parse-takes-minutes-and-only-the-engine-bounds-it)).
The call site owes an honest page counter instead: `ingest_reporting`'s
`ProgressSink`, emitted by the app as `embed-status` (the shared pipeline payload)
*around* `ingest`, because `ingest` is also the CLI's path.

**A wait is reported, so a paced run doesn't read as a hang.** Before a request
blocks for a rate limit, the client tells its document run
(`RequestRun::run`'s `on_wait`): always for a 429's backoff, and for the gate's
own pacing (`RateGate::admit_reporting`) only past 2 s (`REPORTED_WAIT`). The
same wait seen twice — the 429's nap, then the pause it set — is one report.
`voyage::batch::run_document` keeps each request's wait and reports the one that ends
first, from the calling thread, including while it is blocked handing out the
next request. The `running` event then carries `waiting_until_ms` (epoch ms)
and `waiting_reason`, which names the limit: "rate-limited by Voyage" for a 429,
"pacing to Voyage's 3 requests/min limit" or "… 10K tokens/min limit" for the
gate's buckets (`embed::Limiter`). The next `running` event without them —
sent once the request is admitted — clears the wait; the CLI ignores it.

## The ledger and the spend guard

`voyage-usage.json` in the data dir holds reservations, the latched quota, the
learned tier and the spend guard, atomically across restarts — the same
discipline as `mineru-usage.json`.

- **The spend guard lives in the ledger, not the `settings` row**, because the
  reservation already reads the ledger on every request and
  `UsageLedger::shared()` sees a change without a rebuild. It is a percentage
  of the free grant (default 100; `0` disables it) and binds paid accounts too.
- **`EmbedError::BudgetReached` is not `QuotaExhausted`**: an allowance heals
  and is worth retrying, a user's setting is not.
- **`embed_estimate` sends nothing.** hayro reads page boxes
  (`raster::page_sizes`, no rasterising) and `voyage::batch::plan` packs them at the
  ceiling in force — the function the run uses — so the predicted request count
  is the real one. It takes seconds of file I/O, hence a separate command.

## Rendering has two guards that look removable

- **Every render reserves memory from one budget**
  (`library/pdf_render/budget.rs`), shared with the PDF viewer: an estimate of
  16 MB + 16 bytes per pixel against 640 MB, at most half the cores (capped at
  4) at once. The embedder renders a document's pages on all but one of those
  slots and within three quarters of the bytes, and waits while a viewer
  render is queued, so a page in view never sits behind an index run. A
  render past 8M pixels (only a zoomed-in viewer page) runs alone. Pages still
  reach the client in order. Most pages peak near 5 bytes per pixel, but a
  layered design export can reach 65, which the estimate cannot see; the
  render ceiling below and the viewer's 16M-pixel cap bound what one such
  page can take (~1 GB at the viewer's cap).
- **A page over 4.2M pixels is rendered smaller, not refused.**
  `dpi_for_page` (`raster/dpi.rs`) clamps DPI only for such pages (posters,
  design exports, A0 sheets) to `batch::MAX_RENDER_PIXELS`
  (`voyage/batch/plan.rs`). Voyage downscales every image to 2M px before it
  embeds, so pixels past that buy nothing, while a layered 16M-pixel page
  takes ~1 GB to render. A4, US Letter and 16:9 slides (4.0M) stay at exactly
  200 DPI; in the library 520 of 3,631 pages are larger.
  `batch::refuse_oversized` remains the floor for the API's 16M-pixel, byte
  and token ceilings. Skipping the page instead would write a short record and
  leave it unsearchable.

## With `oculus-keyd` installed, no Oculus process holds the Voyage key

`VoyageCloud::with_config` picks the route once per client. If the API root
is Voyage's own and keyd answers `has voyage`, every request is a keyd
`forward` and the key stays in keyd's vault
([architecture.md](./architecture.md#oculus-keyd-is-the-only-process-meant-to-read-its-key)).
Only an absent keyd (no socket, or nothing listening) means today's direct
path: the keychain's key, sent by ureq. A hand-edited `engineUrl` always takes
the direct path, because keyd talks only to Voyage's fixed origin.

- Both routes hand `send` the same status, headers and body, so 429 learning,
  credit detection and `usage.total_tokens` read one way.
- keyd's errors map onto the seam: `missing` is `MissingCredentials`,
  `keychain` is `UnreadableCredentials`, `upstream` or a dropped socket backs
  off like a transport error and ends `Offline`, and a refused caller or a
  damaged vault is `Broker` (kind `credential_broker`, latching).
- The Settings commands (`voyage_has_api_key`, `_set_`, `_delete_`) also go
  through keyd when it is there. The probe still runs in the app with the key
  just typed; only the store goes to keyd. Deleting through keyd also
  deletes the old keychain item, which only the direct path reads.

## Ingest follows a parse, through one queue

- **`pages.markdown` is the parse's write, not the embedder's**
  (`db::store::upsert_pages`), so `oculus grep` never depends on the vector index.
  Ingest also upserts markdown; both sides never let an empty page overwrite
  stored text.
- **A spreadsheet's pages never get a vector.** They are its text, one row
  per sheet ([parsing.md](./parsing.md#spreadsheets-are-converted-to-text-never-parsed)),
  and every embed path keys on the PDF-backed list (`library::paths::doc_pdf_rel`,
  `PDF_BACKED_SQL_LIST`), which leaves sheets out. Scans read only rows with
  an `embedding`, and the lexical index covers every row.
- **Ingest is idempotent in two halves**: a PDF already embedded in the current
  space is not re-embedded, but its record is still folded into `pages`.
- **`pages::retrieval::IngestError` carries `{message, kind, retryable, latching}`**,
  optional because a failure before any backend has no `EmbedError` behind it.
- **The app's index is a queue with one worker** (`stores/sync/indexStore.ts`): the Index
  button enqueues the backlog (PDFs, then each lecture with cut frames still to
  embed: `lecture_span_backlog`, `lecture_embed_spans`), a finished parse enqueues one file, a File
  Activity retry enqueues one. Stop is polled between files, never mid-file (a
  mid-file abort re-pays its pages). After a failure it asks `embed_blocked`
  whether the ledger has latched (spent allowance or spend limit) and stops,
  rather than reporting one fact as a hundred errors. **Prioritise**
  (`app/src/lib/pipeline/queueOrder.ts`) puts a waiting file after any files
  already prioritised and ahead of other waiting files. The worker
  finishes the current embed first. The persisted queue marks track
  membership, and priority order lives in memory.
- **The queue is drawn in File Activity**: Rust says `queued` only when the
  worker reaches a file, so `enqueue` marks the rest itself, and every way out
  of the queue unrun (Stop, a latch, a thrown run) hands them back as pending.
  An enqueue during a stop is refused, never a new run behind the user's back;
  removing the Voyage key stops the run.
- **A finished parse (`quality`) of a PDF-backed file enqueues that file**
  (`hooks/backend/useBackendEvents.ts`), gated on `embedReady` — a stored key and an available engine. The backlog is
  never swept up automatically: it is hours of metered work, and the Settings
  estimate exists to be read first.
- **The queue survives a restart as `files.embed_status = 'queued'`**
  (`markEmbedQueued` / `clearEmbedQueued` in `lib/db/pipeline.ts`). Enqueue marks a row;
  leaving the queue unrun clears it, as does a run that ended without its
  `done`/`error` write; a clear touches only a row still saying `queued`.
  Quitting leaves the marks, and `restoreIndexQueue` re-enqueues them once at
  boot (`App.tsx`), in parse order, if `embedReady` holds then. It never runs
  from Settings, so saving a key there starts nothing, and unmarked backlog is
  never treated as queued. A mark on a row that is not a parsed PDF, or
  is fully embedded in the current space, is cleared instead. The column is
  model-blind, so seeding reads it only for a failure; a restored row shows
  Queued because `enqueue` touches the table.

## Two indexes over `pages`, never merged

- **Embeddings answer a question**, at one cloud round trip per query, via
  `pages::retrieval::search_in` (a set of subject ids, since CLI prefix codes can
  match a subject in two terms, and a set of file ids for `--in`, both applied in
  the scan's SQL before the best pages are taken) or its wrapper `search`. It
  returns pages and lecture moments in one ranking (below). A scope with nothing
  in the current space returns no hits before the query is embedded, so `--in`
  over notes or unparsed files costs no call. The app has no semantic-search
  surface: chat is a CLI agent using `oculus search` ([cli.md](./cli.md)); the
  `search_pages` command is registered but unused.
- **`pages_fts` answers a keystroke.** FTS5 over `pages.markdown` (migration
  35, `pages::retrieval::PAGES_FTS_SQL`), read by `searchPageText` for the Search tab
  and subject nav ([shell.md](./shell.md#search-is-one-module-behind-three-surfaces)) — local, milliseconds, and
  good at a person's exact words, which embeddings are not.

Neither is a fallback for the other. Both stop where parsing does.

`pages_fts` is external content (`content='pages'`), kept in step by triggers
whichever process writes; the update trigger is `UPDATE OF markdown` so an
embed's blob write does not re-index text, and fires only when the markdown
actually changed (migration 38), so an upsert of the same text leaves the
index untouched. A `files` cascade delete fires no trigger, so stale entries can linger — every read joins
`pages ON pages.id = pages_fts.rowid`, so they cost ranking, never
correctness.

## Lecture moments rank beside pages

A downloaded lecture can be cut into **spans** at its slide changes, and each
span's slide frame embedded in the pages' space, so a question answered on a
lecture slide finds that moment, with its range, in the same ranking as
pages (`lectures::spans`, `lecture_spans` and the lecture's `span_status`,
migration 80).

- **Measured first.** 29 questions written before any frame was embedded, over
  six COMP10001 and MAST10006 lectures (345 frames): frames put the right
  lecture and minute in the top 5 for 27, pages alone the right slide for 25;
  each hit the top 1 for 19. Frames also found a slide that is in no deck.
  Frames were ranked among 345 and pages among 3,296, so this says frames are
  good enough to rank, not that they beat pages. In one ranking a page often
  outscores the frame of the same slide. The write-up is the search plan's
  `stage-3-measurement.md` (`data/search-pack/plans/lecture-moment-search/`).
- **The cut is the measured one.** The chapters decode's per-second diffs
  (`chapters::detect`, which reads the slide stream and never the room camera):
  a second over the diff threshold more than 3 s after the last start begins a
  slide, and a change within 8 s of the last start joins its span. A stream
  that is dead, or changes every few seconds on average (under 15 s, a camera
  or a video), is cut at transcript pauses instead (60 s at least, at a pause
  of 2 s), and those spans get **no frame and no vector**: a camera picture is
  not a slide. A lecture with no video is never cut.
- **One frame per span**, `grab_frame` at the span's start (it probes past the
  change and keeps the most detailed), 1280 px wide, into the recording's own
  `span-frames/`: a chapters run sweeps `frames/` and the dock writes
  `frames/live/`. The frame is decoded and sent as PNG, as a page is
  (`embed::raster::image_page`), through `Embedder::embed_images`, input type
  document. A 1280×720 frame bills 921,600 pixels, about $0.0006.
- **Cutting is local, embedding is billed, and they are apart.** The app cuts
  a lecture by itself once one of its streams finishes downloading
  (`spans::auto`): `echo360_download_video` records the file and the intro,
  then queues the lecture and returns. One worker thread cuts the queue in
  download order, so a batch of downloads never decodes two lectures at once
  nor cuts one twice, and it skips a lecture with no source-1 file or one
  already cut. A cut measured about 5 s of detection on a 42-minute lecture
  plus the frame grabs, about 58 frames and 5 MB. Nothing is embedded there:
  the Index button embeds the frames of lectures already cut, and the Settings
  estimate counts them (a "lecture frames" bucket, priced from each frame's
  header), with no call from Settings. `oculus lecture spans <id>` cuts by
  hand and prints what the frames would cost; `--embed` sends them, 8 a
  request, each request stored before the next.
- **A cut's status is on the lecture.** `span_status` is `running` while the
  app cuts it, `error` with `span_error` when the cut failed (also logged),
  and `ready` once spans are saved, whoever cut them; a startup sweep clears a
  `running` the app was killed in, and logs a sweep that fails. Each queued
  cut emits `lecture-cut` as it starts and ends, with how many are left.
- **Nothing else is cut by itself.** The queue lives in memory, and the app
  never sweeps the library for uncut lectures at startup: a lecture
  downloaded before the app cut, one whose cut was still waiting when the app
  quit, and one downloaded by `oculus run -l --videos` wait for Settings →
  Search index's **Cut N older lectures** (`LectureCutRow`, beside the
  estimate). It counts lectures with a slide file on record and on disk, no
  spans and no status (`uncut_downloads`, `spans::auto::uncut`), queues them
  all (`lecture_cut_uncut`), and counts the queue down ("Cutting 3 of 47")
  until "All cut", then re-reads the estimate. It decodes on this Mac and
  embeds nothing. A failed cut (`error`) is left off that list, so it is
  never retried in a loop: the player's Chapters tab shows "Couldn't cut this
  lecture at its slide changes — <error>" with Retry, which clears the error
  and queues that lecture alone (`lecture_cut_retry`,
  [chapters.md](./chapters.md#where-the-lecture-ends)).
- **Deleting a video keeps the spans**, as it keeps chapters: their vectors
  were billed, and their seconds move with the intro (below) when the video is
  downloaded again, which then skips the cut.
- **Seconds are on the file's timeline**, like chapter starts, and move with
  them when the intro changes (`shift_file_timeline`), so no start is unique;
  hits read them in lecture time (`timeline::lecture_second`).
- **One ranking.** `search_in` scores pages and spans against the one query
  vector, both filtered on the current model and dim, and merges them by score
  to at most `limit` (`Ranked`: a `page` or a `moment` with its lecture, range,
  recording folder and frame). `--in` narrows to files, so it returns no
  moments. No transcript text is added to a frame's vector: averaging image and
  text vectors measured worse for pages.

## "Did you mean" reads the library's own words

The suggestions in ⌘K and the transcript find (`app/src/lib/search/suggest.ts`,
[shell.md](./shell.md#search-is-one-module-behind-two-fields)) correct a typo
to a word the library contains, so they need its words. `library_vocabulary`
(`lectures/vocabulary.rs`, in the harness crate because it joins pages and
lectures) returns two lists of `[word, times it occurs, reads as a name]`:

- **The course's**: the terms of `pages_fts`, read through a temporary
  `fts5vocab` table (letters only, three to twenty-four of them, on at least two
  pages, which drops the typos of scanned text; about 8,900 words on a
  4,900-page library, 0.1 s), plus the words of file names, lecture titles,
  subject names and the letters of subject codes, plus everything the lectures
  say.
- **The lectures'**: words the transcripts say twice or more
  (`lectures/search/words.rs`, counted over the windows the lecture cache
  already holds). A word capitalised in nine of ten occurrences is a name.

Both are held in memory. The page and title words are read again when a
stamp moves (page count, newest page id, bytes of page text, and the counts and
name lengths of files, lectures and subjects, all cheap); the lecture words come
from `lectures::search::Cache`, which rebuilds when a transcript changes, so
its build count is part of the stamp the command returns. The caller passes the
last stamp as `since` and gets only the stamp back while nothing moved. The
first call builds the lecture table, as the first lecture search does.

**A bundled English word list decides what is a real word.** `englishWords.txt`
is SCOWL (Spell Checker Oriented Word Lists) 2020.12.07, sizes 10, 20 and 35 of
`american-words` and `english-words`, letters only, four to twenty-four of them:
38,573 words in 170 KB, front-coded. SCOWL is Kevin Atkinson's, under a
permissive notice (copy, modify and distribute for any purpose, keeping the
notice), over public-domain Moby and UK wordlist sources; the notice is
the file's header and the README's licence section names it. Without the list a
word the course never uses and that sits one edit from one it does would be
"corrected".

## Gotchas

- Don't switch to text embeddings or average image and text vectors — recall on formula/diagram pages halves.
- Never wrap an embed in a timeout — the client paces itself and a 429 is routine.
- Don't make `RateLimited` latching — the free tier becomes unusable instead of slow.
- Don't use one `input_type` for pages and queries — nothing errors, ranking just gets worse.
- `output_encoding: "base64"` (f32 little-endian) is not `output_dtype`, which rejects `base64`.
- Voyage returns vectors already L2-normalised, so the dot product is the cosine — no renormalising.
- Don't drop the `embed_model`/`embed_dim` filter from a scan — mixed spaces rank as noise, silently.
- Don't render a PDF page outside `library/pdf_render` — a render that skips the budget can take the process past a gigabyte.
- FTS5 is required to open the database at all (migration 35); `fts_tests` asserts the bundled `libsqlite3-sys` still enables it.
- The Voyage key lives only in keyd's vault or the keychain, and no `EmbedError` carries response text — an error body can echo the base64 page image.
- Falling back to the keychain on any keyd error but "absent" would hide a refused caller or a broken vault behind a keychain prompt.
