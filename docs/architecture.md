# Architecture

Two processes — a React frontend in a WebView and a Rust core — sharing one
data directory, plus `oculus-keyd`, a small credential broker launchd starts
on demand. PDF parsing and page embedding are HTTP calls made in-process
from Rust, behind the seams in `app/src-tauri/src/parse/` and
`app/src-tauri/src/embed/`.

## Where

| Piece | Location |
| --- | --- |
| App entry, startup, command registry | `app/src-tauri/src/lib.rs` |
| The three Rust crates (core, harness, app) and core's calls up ([development.md](./development.md#the-rust-crates)) | `app/src-tauri/crates/`, `app/src-tauri/src/core_root.rs`, `app/src-tauri/src/harness_root.rs`, `app/src-tauri/src/runtime/upper.rs` |
| Schema migrations | `app/src-tauri/src/db/migrations.rs` |
| Data-dir location, file names and types | `app/src-tauri/src/library/paths/` |
| Every path shape inside the library: folders, zones, guards, categories, parse artifacts ([below](#one-module-owns-every-path-shape-in-the-library)) | `app/src-tauri/src/library/layout/`, `app/src/lib/files/libraryLayout.ts` |
| Parse seam and its two MinerU clients | `app/src-tauri/src/parse/mod.rs`, `app/src-tauri/src/parse/mineru/` |
| Embed seam, Voyage client, page rasterizer | `app/src-tauri/src/embed/mod.rs`, `app/src-tauri/src/embed/voyage/`, `app/src-tauri/src/embed/raster/` |
| hayro rendering shared by the viewer and the embedder, and its memory budget | `app/src-tauri/src/library/pdf_render/` |
| Ingest and search over `pages` | `app/src-tauri/src/pages/retrieval/` |
| Rate limiting both cloud clients share | `app/src-tauri/src/providers/ratelimit/` |
| Shared parse/embed event payload and channels | `app/src-tauri/src/runtime/pipeline_events.rs` |
| Blocking-command adapter | `app/src-tauri/src/runtime/blocking.rs` |
| Hand-built `multipart/form-data` (ureq 2 has none), shared by Groq and local MinerU | `app/src-tauri/src/runtime/multipart.rs` |
| Crash-safe file/JSON ledger replace, wall clock, test scaffolding | `app/src-tauri/src/runtime/atomic_write.rs`, `app/src-tauri/src/runtime/clock.rs`, `app/src-tauri/src/test_support/` |
| Credential broker `oculus-keyd`: its `main`, its core (vault, wire format, ops, server loop, client), its OS adapters, and its installer | `app/keyd/src/main.rs`, `app/keyd/core/src/`, `app/keyd/core/src/platform/`; `app/src-tauri/src/auth/keyd/` |
| Credential storage (keychain, and `CloudKey` for the three cloud keys keyd holds), the keyd client; provider probes; the Okta calls, which keyd answers or the keychain does when it is absent | `app/src-tauri/src/providers/credentials/`, `app/keyd/core/src/client.rs`; `app/src-tauri/src/providers/mineru.rs`, `app/src-tauri/src/providers/voyage.rs`, `app/src-tauri/src/providers/groq.rs`, `app/src-tauri/src/auth/okta/` |
| Lecture video server | `app/src-tauri/src/lectures/media.rs` |
| This machine's addresses, observed once for the process (device sharing subscribes) | `app/src-tauri/src/runtime/network/` |
| Device-sharing server, on the LAN only while a drawing is shared ([device-sharing.md](./device-sharing.md)) | `app/src-tauri/src/companion/` |
| Video transcription (Groq Whisper, then Apple's on-device speech, then local whisper.cpp) | `app/src-tauri/src/transcribe/`, `app/src-tauri/speech/main.swift` |
| Locating the shipped native helpers (ffmpeg, `apple-speech`, `whisper-cli`) | `app/src-tauri/src/runtime/bundled.rs` |
| ONNX Runtime (static): the CPU session and pinned, checksummed model-pack downloads | `app/src-tauri/src/runtime/onnx/` |
| Studio's text to Kokoro phonemes: misaki's dictionary path, heteronym rules, the lexicon, the neural guesser ([studio.md](./studio.md#kokoro-reads-text-through-the-g2p)) | `app/src-tauri/src/studio/voice/g2p/` |
| Studio's pronunciation review: suggested readings stored one file each, the only lexicon writer, the decisions' history ([studio.md](./studio.md#the-student-reviews-the-agents-suggested-readings)) | `app/src-tauri/src/studio/voice/review/` |
| Studio's Kokoro engine: the model pack, the voices, the reader, chunking, synthesis, the `Speaker` ([studio.md](./studio.md#kokoro-narrates-inside-the-app)) | `app/src-tauri/src/studio/tts/kokoro/` |
| PDF viewer's render, text and links | `app/src-tauri/src/library/pdf_view/` |
| In-app browser | `app/src-tauri/src/shell/browser/`, `app/src-tauri/capabilities/default.json` |
| CLI-agent harness | `app/src-tauri/src/harness/mod.rs` |
| Headless DB writes | `app/src-tauri/src/db/store/`, `app/src-tauri/src/db/projects/` |
| App-usage ticker and its pinger | `app/src-tauri/src/shell/usage/`, `app/src/hooks/backend/useActivityPing.ts`, `app/src/lib/activity/usageContext.ts` |
| File-pipeline event payload and bound channels | `app/src-tauri/src/runtime/pipeline_events.rs` |
| Frontend DB access and event folding | `app/src/lib/db/`, `app/src/hooks/backend/useBackendEvents.ts` |
| The CLI over the same engine | `app/src-tauri/src/bin/oculus/` |

## Code layout: domain directories, folder modules, tests beside the code

- Rust loose files sit in group directories under `app/src-tauri/src/`:
  `auth/`, `sources/`, `sync/`, `pages/`, `library/`, `db/`, `lectures/`,
  `agents/`, `shell/`, `runtime/`, `providers/`; `harness/`, `parse/`,
  `embed/` and `transcribe/` are their own groups.
- The frontend groups the same way: `app/src/lib/` (`activity`, `citations`,
  `db`, `files`, `format`, `harness`, `lectures`, `notes`, `pipeline`,
  `planning`, `search`, `shell`, …), `app/src/hooks/` (`agents`, `backend`,
  `data`, `lectures`, `shell`, `sync`, `ui`, …) and `app/src/stores/` (`chat`,
  `documents`, `lectures`, `planning`, `shell`, `sync`).
- A file that outgrows one concern becomes a folder module whose `mod.rs` (TS:
  `index.ts`) only declares and re-exports.
- No section-banner comments: a file that wants them is split instead.
- Tests live beside the code in Rust (`tests.rs`) and mirror the tree under
  `app/tests/` in TypeScript.

## Oculus starts no child process for parsing or embedding

Both are HTTPS calls from inside the Rust process: MinerU for parsing, Voyage
for embeddings. Parsing has a second engine, a MinerU server on
`127.0.0.1:8000` — but that is a program the user installed and started, which
Oculus never launches, supervises or ships. Same boundary as the cloud, different
hostname. Neither engine calls back into the app. The engine choice and
its failure rules are in [parsing.md](./parsing.md).

## The frontend and Rust talk only through commands and events

- Tauri commands go in; events come out. Scrape, parse and embed progress
  arrive as events that `app/src/hooks/backend/useBackendEvents.ts` folds into zustand
  stores. Parse and embed share the optional-field payload in
  `runtime::pipeline_events`, while their channels keep separate success and error vocabularies.
- `parse::events` and `embed::events` bind the app handle once, first thing in
  `setup`, instead of threading it through the call path. The CLI never binds,
  so the same parse and embed code runs headless and its emits are no-ops.
- Library text reads, bulk parse-artifact scans, upload import/conversion,
  Canvas calendar sync, Echo360's HTTP, downloads and ffmpeg, and video
  transcription run through `runtime::blocking::run`, so synchronous I/O cannot hold
  Tauri's command thread.
  Upload batches serialize their name allocation.
- Credentials go keychain → in-process client, except the Voyage, MinerU and
  Groq keys and the Okta sign-in credentials while keyd is installed
  ([below](#oculus-keyd-is-the-only-process-meant-to-read-its-key)).
  No key enters SQLite, the WebView, a health response or a progress event.
  The local engines need none.
  A read the keychain refuses (a denied prompt, or `oculus` inside Claude's
  sandbox, which fails right after the prompt is approved) is reported as
  unreadable, never as a missing key (`Secret::fetch`, `Secret::has`).

## `oculus-keyd` is the only process meant to read its key

A separate binary from its own crate (`app/keyd/`), so its code signature only
changes when its own source does and one keychain approval sticks
([development.md](./development.md#oculus-keyd-is-built-apart-so-its-signature-only-changes-with-its-source)).
The binary is `main.rs` over `oculus-keyd-core` (`app/keyd/core/`), which the
app links too, for the client and the installer only. On macOS it runs as the
helper app `Oculus Helper.app`, so the keychain prompt names "Oculus Helper"
with the app's icon.

- **Every OS call is in an adapter.** `app/keyd/core/src/platform/mod.rs`
  is the contract: an endpoint and its `Conn`, activation, the peer check,
  the secret store, the registrar, and the file helpers. `platform/macos/`
  is the only adapter; `platform/unsupported.rs` builds everywhere else with
  every seam refusing and `connect` finding keyd absent; off Unix that includes
  the file helpers, so `lock` and `write_private` refuse too. The ops, `forward`,
  the server loop and the client never name an OS
  ([development.md](./development.md#keyds-os-code-lives-in-one-adapter)).
- **Started by the OS, not the app.** On macOS the LaunchAgent
  `com.tchan.oculus.keyd` owns `.oculus/keyd.sock` (mode 0600) and starts keyd on the
  first connect. Its `AssociatedBundleIdentifiers` names `com.tchan.oculus`,
  so Login Items and the background-activity notice list it under Oculus
  (`app/keyd/core/src/platform/macos/registrar.rs`). One thread accepts and decides to exit
  (`app/keyd/core/src/server.rs`): it waits a tick for a client on any
  listener, and only when none came does it exit after 60 s with no request
  in flight, atomically refusing any new request on open idle connections so
  a client that arrives then stays queued in launchd's socket for the next
  keyd instead of being dropped. An idle connection — silent or waiting
  between requests in a client's pool — does not keep keyd alive.
- **One keychain item.** The master key, `com.tchan.oculus.keyd` / `master`,
  labelled "Oculus keys" because the access prompt quotes the label. keyd
  creates it on the first op that needs the vault and never rewrites it; it
  is never read at start or for `ping`, so installing keyd prompts for
  nothing. Concurrent first requests wait on one read. Beside the old items
  it imports, keyd reads one other program's item: WebKit's WebCrypto master
  key, once per build, never written
  ([auth.md](./auth.md#webkits-webcrypto-master-key-comes-from-keyd-per-build)).
- **`vault.bin`** holds the secrets as one ChaCha20-Poly1305-sealed JSON map
  (`app/keyd/core/src/vault.rs`): a fresh nonce per write, replaced by rename,
  read-modify-write under an exclusive lock. A file that fails to decrypt is never
  overwritten. A missing file is an empty vault, so while a vault from before
  the state folder is still at the data dir's top and none is in `.oculus/`,
  every op that needs the vault is refused (`State::vault` in
  `app/keyd/core/src/ops.rs`) rather than start a second one beside it.
- **The wire format** is one JSON line, then `body_len` raw bytes if the
  header names them; replies have the same shape. One module writes and reads
  it for keyd and every client (`app/keyd/core/src/framing.rs`). Ops: `ping` (version, source
  hash, pid), `has`, `store`, `delete`, `forward`, `webcrypto_key`, in an
  internal build the Okta ops `okta_save`, `okta_forget`, `okta_status`,
  `ensure_signed_in` and `okta_resume`
  ([auth.md](./auth.md#okta-automated-sign-in-is-internal-only)), and the
  session ops `session_get`, `session_put`, `session_clear`, `session_status`,
  `session_mark` and `sign_out` ([auth.md](./auth.md#with-keyd-installed-keyd-holds-the-login-sessions)),
  and `site_set` ([auth.md](./auth.md#keyd-sends-the-session-only-to-the-profiles-university)).
  No op reads a stored secret back: none returns a key, a password, a seed or
  a token, with one exception, to the app only: `webcrypto_key` returns
  WebKit's WebCrypto master key for the build that asks
  ([auth.md](./auth.md#webkits-webcrypto-master-key-comes-from-keyd-per-build)).
  The one reply that carries a cookie is `session_get`, to the app. Only `forward` takes a body. Failures are `{"error": kind, "detail": …}`:
  `request`, `caller`, `keychain` (the master key, an old item or WebKit's
  WebCrypto item refused or failed), `vault`, `record` (the sign-in attempt record, or a marker file, could
  not be replaced), `missing` (a `canvas` one may carry the refused sign-in as
  `signin`) and `upstream`.
- **`forward` sends one request with the credential added; the credential
  never leaves.** The request names a route (`secret`), `method` (GET or
  POST, and PUT on `ed`: a route's `methods`), `path`, `headers`, and
  optionally `"stream": true`; keyd sends it to the route's origin and
  attaches the credential from the vault. A cloud route's origin is fixed; `canvas` and `ed` go to the site's
  ([auth.md](./auth.md#keyd-sends-the-session-only-to-the-profiles-university)). Routes
  are `app/keyd/core/src/forward/route.rs`; a name with no route (Okta's, a
  `session.*` name) cannot be forwarded:

  | Route | Origin | Under | Credential |
  | --- | --- | --- | --- |
  | `voyage` | `https://api.voyageai.com` | `/v1/` | `Authorization: Bearer` |
  | `mineru` | `https://mineru.net` | `/api/v4/` | `Authorization: Bearer` |
  | `groq` | `https://api.groq.com` | `/openai/v1/` | `Authorization: Bearer` |
  | `canvas` | the site's Canvas | `/` | `Cookie` (`session.canvas`) |
  | `ed` | the site's Ed (`https://edstem.org` by default) | `/api/` | `x-token` (`session.ed`) |

  The client may set only `Content-Type` and `Accept`, plus `Range`,
  `If-None-Match` and `If-Modified-Since` on `canvas` and `ed`; `Cookie`,
  `X-Token` and `Authorization` are refused on every route. A cloud path is
  held to `[A-Za-z0-9-._~/?=&]` with no dot segment or `//`. A session path
  (`forward/path.rs`) also admits `[ ] % : + ; ,`, because Canvas queries use
  `include[]=` and encoded `next` URLs, but its path part is judged
  percent-decoded: no escaped `/`, `\`, control or non-ASCII byte, no `%`
  left over (so `%252e` fails), no `.` or `..` segment even with a `;param`,
  and still under the prefix; a query may carry any escape but a control
  character. The reply is `{"status", "headers", "body_len"}` and the origin's
  body, byte for byte, whatever the status: redirects come back unfollowed
  (so a cookie never reaches a second origin), and `upstream` means no answer arrived (DNS, connect,
  TLS, reset). A route with no session is `missing` (on `canvas`, after keyd
  has tried to sign in). ureq runs without gzip or proxy variables and keeps
  up to 16 idle connections per host.
  - **Cloud routes** have no timeout past ureq's 30 s connect: an embed or a
    parse takes minutes. **Session routes** also fail a forward whose origin
    sends nothing for 180 s (`SESSION_READ_TIMEOUT`, one read, not a total),
    so a download of any size completes while a stalled one frees its thread.
  - **A session reply never carries `set-cookie`, `authorization` or
    `x-token`.** Canvas's `Set-Cookie` lines, on any status including a
    redirect, are merged into `session.canvas` under the vault lock, except
    those of a rejected answer
    ([auth.md](./auth.md#with-keyd-installed-keyd-holds-the-login-sessions)).
  - **In an internal build, `canvas` signs in again when its session is
    rejected** and sends the request once more; a published keyd, and `ed`
    always, return the rejection as it is. The reply may carry `signin`, the
    sign-in that was refused
    ([auth.md](./auth.md#a-rejected-canvas-request-signs-in-once-and-is-sent-once-more)).
  - **`"stream": true`** replies `{"status", "headers"}` with no `body_len`,
    then the body until keyd closes the connection after the origin's last
    byte. There is no size cap and no keyd-side deadline, and neither the vault
    nor `State` is locked while it flows. A failure partway just closes the
    connection, so a client compares what it read with the `content-length`
    header; `Client::send_stream` returns the body as a `Read`. A buffered
    reply stays the default, capped at 256 MiB.
  - The log line names the route, status and byte counts, never a path, header
    or body.
  The Okta sign-in (`okta/flow.rs`) is built to send the same request in
  keyd and in the app, whose ureq also enables `cookies` and `gzip` through
  feature unification: each request gets a new agent, so no cookie store
  has anything to replay beside the flow's own `Cookie` header, and each asks
  for `Accept-Encoding: identity`.
- **The cloud keys' old keychain items are imported on first use.** The
  first `has` or `forward` for `voyage`, `mineru` or `groq` copies that
  name's old item (`com.tchan.oculus.voyage`, `.mineru`, `.groq`) into the
  vault unless the vault already holds a key, then records
  `keyd.imported.<name>` in the vault; `store` and `delete` record it too, so
  a deleted key never comes back from the old item. An import leaves the old
  item in the keychain, which the app reads when keyd is absent; `delete`
  removes it too, best effort, and replies `legacy`: `removed`, `absent`,
  `failed` or `refused`, with the vault delete standing either way. The Okta
  items are imported the same way, by `okta_status` and the sign-in, and
  `okta_save` marks them; `okta_forget` marks and removes them. Entries under
  `keyd.` are bookkeeping no op can name (`app/keyd/core/src/names.rs`).
- **The caller check runs once per connection, before any request is read.** The peer's uid must
  be keyd's. A bundled keyd then admits only executables inside the outermost
  app bundle above it — Oculus.app, which its helper is nested in — while
  that bundle's seal, nested code included, verifies strictly
  (`app/keyd/core/src/platform/macos/peer.rs`); a copy of the helper outside
  any app is its own outermost bundle and serves no app or CLI. When keyd is
  signed with a Developer ID, its Team ID sets two code requirements
  (`app/keyd/core/src/platform/macos/code.rs`): the bundle must be
  `com.tchan.oculus` and the caller the app or the CLI, both Apple-anchored to
  that team. So a copy of the helper put into an app signed ad-hoc is refused,
  however intact that app's seal. An ad-hoc keyd's requirement is `always`,
  since ad-hoc identities can be copied, and bundle membership and the seal
  decide. A `dev` build
  admits any same-user caller. The adapter also gives each caller a role — `app` (the
  bundle itself), `cli` (its `Contents/MacOS/oculus`) or `unknown`; a dev
  build goes by file name, `app` or `oculus` — which the log records beside
  the signing identifier. For the `app` role it also names the application
  WebKit files data under (`Caller::application`: the bundle's identifier, or
  the dev executable's name), which `webcrypto_key` checks. Ops check the role,
  never a path, and in one place
  (`State::dispatch`): every op but `ping` needs `app` or `cli`, because under
  an ad-hoc keyd every executable in the install (ffmpeg ships in it) passes
  the caller check;
  `okta_resume` (internal builds), `session_get` and `webcrypto_key` need `app`. `ping` answers whoever was
  admitted, for diagnostics.
- **A client checks keyd before it sends anything.** On macOS `connect`
  reads the listener's audit token and signature
  (`app/keyd/core/src/platform/macos/serving.rs`) and refuses, as `Broken`, a
  listener that is not keyd: one signed by the client's own team as
  `com.tchan.oculus.keyd` when the app or CLI has a Team ID, else any
  same-user process with a valid signature (dev builds, `cargo test` and its
  fake keyds). Until keyd accepts, the socket's peer is launchd, which
  starts keyd on demand, so the check waits for the peer to change, up to
  ten seconds, unless the connection hangs up first. A Windows release
  client checks the pipe's server in `connect` likewise
  (`app/keyd/core/src/platform/windows/endpoint.rs`). The audit token names
  the last process to use the server's end, so a same-user process that
  keeps a duplicate of it (`fork`, then `execve` of a genuine keyd) can pass
  the check and read what follows; closing that needs a channel the kernel
  binds to its peer (Mach or XPC) or a challenge answered with a key only
  keyd holds.
- **Both checks read this process's Team ID from its running code.** The
  signing information comes from the file on disk, so `own_team` (`code.rs`)
  checks the answer against the running code: a team must anchor it, and no
  team must mean no Apple certificate, so swapping the file for an ad-hoc
  copy never turns a signed keyd or app to the ad-hoc rules.
- **An internal keyd holds the Okta credentials and runs the sign-in.** The username,
  password and TOTP seed are vault entries, written together by `okta_save`
  (which validates) and removed together by `okta_forget`. `ensure_signed_in`
  runs `keyd_core::okta::sign_in` (flow, attempt guard, log) once at a time
  and answers with the outcome as a `LoginError`, never a cookie; the Canvas
  and Okta sessions it mints are vault entries, beside Ed's, and keyd also
  owns the authenticated and signed-out markers
  ([auth.md](./auth.md#with-keyd-installed-keyd-holds-the-credentials-and-runs-the-sign-in)).
- **Voyage, MinerU, Groq and the Okta sign-in go through it.** `credentials::Credentialed`
  (`keyd_core::client::Client`, `app/keyd/core/src/client.rs`) is the client.
  It shares a pool of up to 8 idle connections across its clones: a clean
  buffered reply returns its connection to the pool, while `send_stream`
  always opens and closes its own. When keyd exits idle while the client
  holds pooled connections, the next call hits a write error or a zero-byte
  close or reset before any reply byte arrives and clears the pool. A write
  keyd never took is sent once more on a fresh connection (which starts keyd
  again through launchd); a close after the write is retried only for a
  read-only op or a forwarded GET, since a keyd killed mid-request may
  already have sent a POST upstream. A failure on a fresh connection
  surfaces as it is. It treats a missing socket or a refused connect as keyd not
  installed (`KeydError::Absent`), the only case in which a caller reads the
  keychain itself; every other error surfaces. The Voyage and MinerU clients,
  Groq transcription, the three keys' Settings commands
  (`credentials::CloudKey`) and the Okta calls (`auth/okta/`) use it
  ([retrieval.md](./retrieval.md#with-oculus-keyd-installed-no-oculus-process-holds-the-voyage-key),
  [parsing.md](./parsing.md#with-oculus-keyd-installed-no-oculus-process-holds-the-mineru-token),
  [viewers.md](./viewers.md)). A request's timeout is the caller's own, and
  Groq's upload has none, and neither has `ensure_signed_in`; a session route
  takes `client::SESSION_TIMEOUT` (ten minutes per read), because a rejected
  request waits for a sign-in.
- `keyd::ensure_installed` runs at app startup, before the session is
  restored (which asks keyd), and does nothing in a dev
  build; a dev install is the preflight's ([cli.md](./cli.md)). A release
  registers the keyd in its bundled helper,
  `Contents/Helpers/Oculus Helper.app` (built without `dev`), in place, and
  logs the failure when that file is missing or is not a keyd
  ([development.md](./development.md#oculus-keyd-is-built-apart-so-its-signature-only-changes-with-its-source)).
- **One data dir.** `keyd_core::paths::data_dir` (the OS data dir plus
  `com.tchan.oculus` on macOS; the Windows profile folder is described in
  [windows.md](./windows.md)) is the only definition; the app's `paths::data_dir`
  and keyd's `main` both call it. Only a debug keyd reads an override.

## Scraping lives in Rust because hidden WebViews freeze

macOS suspends an off-screen WKWebView's content process, which freezes
anything running in it mid-run with nothing to catch. So the scrape engine is
`app/src-tauri/src/sync/`, and the headless Okta sign-in
(`app/keyd/core/src/okta/`) runs in Rust too, inside keyd. Never move background work into
a WebView.

## One address observer

`runtime/network/` owns the process's only `if-watch` stream
(SCDynamicStore on macOS, the IP helper on Windows, netlink on Linux): a
second watcher is unsafe on macOS, whose watcher thread outlives a dropped
watcher and is never restarted. It starts with the first `snapshot()` or
`subscribe`, and the addresses there at the start are its first snapshot
(`generation` 1), never reported as appearing. Each edge (`Up`, `Down`)
reaches subscribers at once; the first edge of a burst opens a 1 s window,
after which the interface list (`if-addrs`, which names each address's
interface) is re-read, and a list that moved gets the next `generation`
and a `Changed`. `refresh()` re-reads at once: on window focus
(`lib.rs`), when the Share dialog asks for endpoints, and on a Host the
list does not hold. A stream error is logged once and ends the stream; the
list then moves only on `refresh()`. Device sharing
([device-sharing.md](./device-sharing.md#network-changes)) rebuilds its
links and Host allow-list on `Changed`. Nothing polls an OS command.

## Lecture video streams over localhost HTTP

WebKit refuses `<video>` sources on custom URL schemes: an `asset://` URL
fetches but the media element fails with error code 4 (macOS 26). So
`app/src-tauri/src/lectures/media.rs` serves lecture video on an ephemeral localhost
port with a per-launch token and Range support, scoped to the library's
folders (`library_roots` in `app/src-tauri/src/library/layout/roots.rs`), the
agents' workspace's `outputs/` and `attachments/` (a video an agent made;
`files::view::in_workspace`) and the state folder's `studio/videos/` (rendered
videos), checked on the canonical path (`in_scope`), and serving PNG, JPEG and
WebP as images. The frontend gets URLs from `mediaSrc()` in `app/src/lib/lectures/media/src.ts`.

The same server answers `GET|HEAD /widget-kit/<path>` with no token: the
chat-widget kit (`dist/widget-kit/**`), loaded by sandboxed frames whose origin
is `null`. Only these responses carry `Access-Control-Allow-Origin: *`,
`nosniff` and `no-cache` (file names are unhashed); the video route never does.
Debug builds read the files from `app/dist/widget-kit`, release builds the copy
Tauri embeds with the frontend. Paths are plain segments only
(`app/src-tauri/src/widgets/kit.rs`). The frontend builds
`http://127.0.0.1:<port>/widget-kit/` from `media_server_info`.

## One data directory, resolved without a Tauri handle

`library::paths::data_dir()` computes the directory Tauri would
(`~/Library/Application Support/com.tchan.oculus`) with no `AppHandle`, and is
the only way Rust reaches it — so the CLI and the app cannot disagree. Windows
uses the shared profile folder described in [windows.md](./windows.md).

Its top level is the library, plus two folders of the app's own whose names
start with a dot:

- `courses/<code>/…` — one folder per subject: `Course/` (what the sync
  writes, lecture recordings included), the student's own files beside it,
  and the hidden `.oculus/` (the subject's agent folder and derived
  records). Its shape is the layout module's
  ([below](#one-module-owns-every-path-shape-in-the-library)). The parser's
  `.md` and `<stem>_images/` sit beside each PDF; its `.pages.json` and the
  embedder's `.emb.json` sit in `.oculus/derived/`.
- The student's own folders and files, beside `courses/`: every top-level
  name that does not start with a dot. Drive lists them with the subjects
  ([frontend.md](./frontend.md#drive-is-one-folder-browser-over-the-disk)).
  Their PDFs' `.pages.json` and `.emb.json` sit in the top level's
  `.oculus/derived/`.
- `courses/<code>/Course/Recordings/<date>-<slug>/` — one Echo360 lecture:
  `source1.mp4`, optionally `source2.mp4`, and `transcript.vtt`, plus
  regenerable `frames/`, `outline.md` and `thumb.jpg` from the chapter jobs,
  and `span-frames/` from the lecture spans cut, which the app runs after a
  download ([retrieval.md](./retrieval.md#lecture-moments-rank-beside-pages)).
  Which source is the slides is measured, not assumed — see
  [chapters.md](./chapters.md).
- `.oculus/` — the state folder: everything of the app's own
  ([below](#the-apps-own-files-are-in-one-state-folder)).
- `.library-move/` — the launch moves' journals, lock and markers
  ([library-move.md](./library-move.md)). It stays at the top because every
  build reads it there before anything else, which is what stops a build
  from before the state folder opening this library.

Nothing else at the top is the app's. A folder or file there that the app
did not make is left alone by every move and by the path helpers.

### The app's own files are in one state folder

`library::paths::state_dir` (`keyd_core::paths::STATE_DIR`, `.oculus`) is the
one definition, shared with `oculus-keyd`; every helper in
`app/src-tauri/src/library/paths/` and `app/keyd/core/src/paths.rs` builds
from it, and `state_rel` spells a state path the way rows and rules do
(`.oculus/agents`). The folder is created at the start of every launch
(`library::at_launch`), a new install included, and is hidden from Explorer
on Windows. Inside:

- `oculus.db` — SQLite, everything structured. `db_url`
  (`app/src-tauri/src/library/paths/db.rs`) returns relative `DB_URL` on Unix
  and `sqlite:<abs>` on Windows; `app/src-tauri/src/lib.rs` registers
  `tauri-plugin-sql` migrations under that URL and exposes it through
  `get_db_url`, which `app/src/lib/db/connection.ts` loads
  (`app/tests/repo/dbUrl.test.ts`).
- `agents/` — the docs, skills and memory layer a coding agent reads and
  writes ([cli.md](./cli.md#oculus-docs-writes-the-agents-folder)); the
  working directory of every chat thread, which writes there and in the
  subjects' own files, with raw provider output in
  `agents/threads/<id>.ndjson` ([harness.md](./harness.md)). From there a
  subject is `../../courses/<code>/` (`agents::from_workspace`).
- `studio/` — Studio's videos, series and libraries ([studio.md](./studio.md)).
- `whiteboard-pages/<file id>/` — a notebook's page pictures, and
  `recovery/whiteboards/` — unsaved drawings' drafts
  ([drawing-whiteboard.md](./drawing-whiteboard.md)).
- `view-cache/` — what the viewers derive for a file with no place beside
  it: the PDF of an Office file in the agents' workspace, made when it is
  opened ([parsing.md](./parsing.md#file_view-opens-any-file-by-its-path)),
  and `archives/<key>/`, an archive's entries written one at a time as they
  are opened ([viewers.md](./viewers.md#archives-and-e-books-are-read-in-rust)).
  Readable by the viewers, never handed to another app.
- `downloads/.incoming/` — browser download staging ([viewers.md](./viewers.md#downloads-wait-for-a-destination-while-their-bytes-arrive)),
  and `tmp/` — scratch for downloads muxed before they land.
- `models/` — downloaded local models, never bundled: `whisper/` for local
  transcription ([viewers.md](./viewers.md#local-whisper-whispercpp-with-a-downloaded-model)), `align/` for Studio's
  narration aligner ([studio.md](./studio.md#narration-timing-is-forced-alignment-on-the-cpu))
  and `voice/` for its Kokoro engine and G2P ([studio.md](./studio.md#kokoro-narrates-inside-the-app)).
- `mineru-usage.json`, `voyage-usage.json` — each cloud's daily reservations
  and quota latch. Voyage's also holds the learned rate-limit tier and the
  spend guard from Settings → Embeddings, kept here rather than in `settings`
  because the reservation that enforces it already reads this file
  ([retrieval.md](./retrieval.md)).
- `institution.json` — which university: its Canvas address, how it signs
  in, and what launches learned ([auth.md](./auth.md#one-institution-profile-says-which-university)).
- `ed-courses.json` — the Ed course each Canvas course's LTI launch named
  ([sync.md](./sync.md#ed-content-is-a-custom-xml-dialect)), and
  `file-manifest.json` — what each synced Canvas file was when it was last
  downloaded.
- `canvas-session/`: the authenticated flag, the signed-out marker and the
  sign-in attempt record, with `okta-sign-in.log` beside it
  ([auth.md](./auth.md)). The sessions themselves are in the vault.
- `vault.bin` and its `vault.bin.lock`, `keyd.sock` (launchd's), and `bin/`
  with a dev-installed `Oculus Helper.app` and keyd's `oculus-keyd.stamp`
  ([above](#oculus-keyd-is-the-only-process-meant-to-read-its-key)), and
  `bin/libreoffice/LibreOffice.app`, the LibreOffice the student asked Oculus
  to download (macOS; [parsing.md](./parsing.md#the-copy-oculus-manages)),
  made in `bin/libreoffice/.partial/` first. A data
  dir too deep for `.oculus/keyd.sock` to fit a unix socket path (104 bytes)
  has its socket at the top as `.keyd.sock` instead; `keyd_core::paths::socket`
  decides, for keyd, the registrar and the client alike.
- `start-over` — present only between Start over and the next launch, which
  empties the data directory but for the two usage files, `models/`, keyd's
  own (on Windows the DPAPI key that opens the vault, and its lock, included)
  and `.library-move/`
  ([auth.md](./auth.md#one-institution-profile-says-which-university)).

The asset protocol's scope (`tauri.conf.json`, and `tauri.windows.conf.json`'s
copy) names the library by its first character: `[!.]*` and `[!.]*/**` reach
`courses/` and the student's own at the top but no dot-name there, then the
top-level notes' `.assets/**` and, in the state folder, `agents/**`,
`whiteboard-pages/**`, `studio/videos/**` and `view-cache/**`. Never a `**`
from the data dir's top: with `requireLiteralLeadingDot: false` it would match
the database, the vault and the sessions in `.oculus/`.
`the_asset_scope_reaches_the_library_and_never_the_rest_of_the_state_folder`
(`app/src-tauri/src/library/paths/tests.rs`) matches the patterns as Tauri
does and holds that boundary. The
frontend builds an asset URL from a data-dir-relative path, so it resolves
the spellings stored chats hold to where a file is
(`app/src/lib/files/statePaths.ts`,
[frontend.md](./frontend.md)).

## One module owns every path shape in the library

`app/src-tauri/src/library/layout/` names every folder in the library; no
other Rust file spells one, and `app/tests/repo/libraryLayout.test.ts` fails
the build if one does. Its folder names are a table (`shape.rs`), so a new
layout changes the table, not the callers.

```
<data dir>/
  courses/                      synced: the folder of subjects, shown as Subjects
    <code>/
      Course/                   synced, read-only to the student and agents
        Files/ Media/ Lessons/ Discussion/ Pages/ Assignments/ Quizzes/
        Announcements/ Modules/ Images/   SyncedKind (Media: module videos and Echo360 page embeds)
        home.md  syllabus.md    SyncedFile
        Recordings/<date>-<slug>/   one lecture recording (lectures.folder_rel)
      <the student's files and folders, any depth>   own: OwnKind by extension
      .oculus/                  hidden: app state
        agents/                 the subject's agent folder
        derived/<folder>/<stem>.pages.json, .emb.json   a PDF's records
  <the student's files and folders, any depth>   own: OwnKind by extension
  .assets/                      own: the top-level notes' pictures
  .<any other dot-name>         hidden: app state
    .oculus/derived/<folder>/<stem>.pages.json, .emb.json   a top-level PDF's records
```

`LEGACY` in `shape.rs` is the layout before this one (synced folders at the
subject root, one folder per own kind, `lectures/<media id>/` in the data
dir); nothing in the app reads it. The one-shot move at launch recognises an
old library by it and moves it into this tree (`moves.rs` pairs each old
folder with its new place; [library-move.md](./library-move.md)).

- **`zone_of(rel)` is the question every guard asks** of a data-dir-relative
  path: `Synced`, `Own`, `Hidden` (inside the data dir, not a library file)
  or `Outside` (absolute, `..`, a backslash, a drive, an empty segment). Folder
  names compare ignoring ASCII case, as macOS and Windows volumes do.
  `Course` and `.oculus` are reserved at a subject's root (`reserved_name`).
- **The top level's rule is one line.** A name that starts with a dot is
  `Hidden` but the top-level notes' pictures folder (`.assets/`, `Own` as in
  any folder), `courses` (and a subject's folder) is `Synced`, anything else
  is `Own`. Nothing is hidden by a list of names, so the app keeps its own
  files under dot-names; the layout's hidden folder is the state folder's
  name (`paths::STATE_DIR`), which a test holds its spellings to. A new entry
  there may not take `courses` or one of `OLD_STATE_NAMES`, the old app
  folder names cited paths are read through (`reserved_top_name`); one
  already there is `Own` like any other, but no agent writes it unasked
  (`agent_own`, which also folds each name so one that becomes a dot-name
  or a reserved name under NFKC is not the student's).
- **A path's home is a subject or the top level** (`home_of`, `Home`):
  `courses/<folder>/…` is the subject's, any other own path the top level's,
  whose own folder is `""`. `in_library` is what the PDF viewer, the media
  server, `file_view` and a whiteboard's PDF import may read: `courses/` and
  the own top level. The PDF viewer, the media server and `file_view` also
  read the agents' workspace's `outputs/` and `attachments/`, and
  `view-cache/`.
- **Top-level files hang off one reserved `subjects` row**
  ([below](#the-database-has-one-schema-owner-and-two-writers)), whose code is
  `TOP_LEVEL_CODE`. A command that takes a subject code takes that code for
  "no subject": `own_root`, `own_files` and `own_target` then work at the top
  level.
- **The student's files are everything else in a subject or at the top
  level, at any depth.**
  Their kind is their extension: `.md` a note, `.whiteboard`, `.notebook`, else an
  upload. Every creator (imports, notes, whiteboards, notebooks, browser
  downloads) takes a target folder, checked by `own_target`
  (`app/src-tauri/src/library/drive/ops/guard.rs`): the code's root or an
  existing folder of the student's in that subject (for `TOP_LEVEL_CODE`, at
  the top level); with none it lands at the root. `drive_target` is the same
  check with no code: any folder new entries may land in, the top level
  (`""`) included, with its subject or none as `Target::home`. `own_files`
  walks them all for the Documents and drawing listings, skipping `Course/`,
  `.oculus/`, `courses/`, dot-names and symlinks.
- **The sync writes only into `Course/`.** Its one writer (`write_synced` in
  `app/src-tauri/src/sync/phases/output.rs`) refuses any path outside the
  synced zone, whatever a phase computes; `the_sync_writes_only_into_course`
  holds it.
- **`own_file_ok(rel, kind)` is the guard of every command that writes,
  renames or deletes the student's files** (notes, uploads, whiteboards,
  notebooks): in the own zone, the kind's extension, no dot-name (staging
  files and a note's `.assets/` are dot-names), no `:`. Drawings and notes add a
  refusal of any symlink on the way (`checked` in
  `app/src-tauri/src/library/files/whiteboards.rs`, `document_path_in` in
  `documents.rs`): every segment must be a real folder inside the data dir,
  and a note's `.assets/` must not be a link either.
- **IPC commands that read what the frontend names go through
  `resolve`** or `resolve_absolute` (`echo360_read_transcript`, which gets a
  stored absolute path, and reads only a `.vtt`, `.srt` or `.txt` file in the
  synced or own zone, `transcript_file` in `lectures/commands.rs`): `Outside`
  is refused, and so is a path whose symlinks lead out of the data dir. `read_course_file` and
  `course_file_has_content` take a narrower list ([viewers.md](./viewers.md)):
  the state folder is refused but for the agents' workspace, the derived
  records and the view cache.
- **`category_of` sets `files.category`** from the path inside the subject:
  inside `Course/` by its folder (`Media/` is `file`, like `Files/`), beside
  it by extension. `category_of_path` takes a data-dir-relative path, and at
  the top level goes by extension alone, so a student's own `Course/` folder
  there holds uploads. `app/src/lib/files/libraryLayout.ts` is the frontend's
  copy for paths with no row (citations, chips); both are held to
  `app/tests/fixtures/library/categories.json`.
- **`derived(pdf, kind)` names a PDF's parse and embed artifacts**: the
  `.md` and `<stem>_images/` beside the PDF (the markdown's image links stay
  relative to it), the `.pages.json` and `.emb.json` under the
  `.oculus/derived/` of the PDF's home (its subject, or the data dir for a
  top-level file), at the PDF's own folder path. A PDF under a dot-name keeps
  them beside it. Parse, embed, the sheet converter and the purge all ask it;
  a caller holding the data dir and a relative path asks `derived_at`, since
  an absolute path is read against the app's own data dir. Beside a student's PDF a parsed `.md`
  looks like a note, so the note listing asks `is_derived_text` and leaves
  it out.
- **The purge spares the student's notes.** `parse_artifacts` names what a
  file's parse left: every artifact of a synced PDF, but outside the synced
  folders a `<stem>.md` only when the parser wrote it (a parse record for it,
  or a spreadsheet's text). `purge_parse_artifacts` deletes that list and
  Drive's `list_folder` hides it ([frontend.md](./frontend.md#drive-is-one-folder-browser-over-the-disk)).
  `artifact_slots` is the same list tagged by slot, with an Office file's
  converted PDF, and `artifact_at` says where a slot lives for another path.
- **A file moves with everything derived from it.** Drive's move and rename
  (`app/src-tauri/src/library/drive/ops/`) take each artifact to its slot for
  the new path: the text, pictures and converted PDF beside it, the records
  to the derived folder mirroring the new folder (another subject's across
  subjects, the top level's from a subject to the top level, and back). The
  `files` row is updated in place by id, `subject_id` included, so `pages`,
  `document_versions` and `task_files` stay, and the file needs no re-parse.
  A rename that changes the stem relinks the `<stem>_images/` links in the
  text, the record (its block offsets shifted) and the `pages` rows; a new
  name with no slot for an artifact (`.docx` to `.txt`) drops it, its pages
  and its parse state. A delete removes the row with its pages, versions,
  task links and page pictures, then the artifacts.
- **Synced files link to each other relatively** (`link_between`): a module
  TOC in `Course/Modules/` links `../Files/x.pdf`, a page's picture is
  `../Images/<id>.png`, `home.md`'s is `Images/<id>.png`.

### A recording's folder is chosen once and kept on its row

A lecture's folder is `<YYYY-MM-DD>-<slug>`: its local start date and its
title lowercased and folded to ASCII, with the subject code's words dropped
(Echo360 titles are mostly the timetable's `MULT20015_2026_SM2 MO L105`),
capped at 60 characters, `-2`, `-3`… when another lecture's row or a folder
on disk holds the name (`layout::new_recording_rel`).
`db::store::recording_folder` chooses it the first time anything of the
lecture is written (a download, a transcript, chapter frames) and stores it
data-dir-relative in `lectures.folder_rel` (unique ignoring case), so a
later title change never moves it; a lecture Echo360 re-issues under a new
id takes the old row's folder (`echo360::merge_superseded`, [sync.md](./sync.md));
every reader takes it from the row. A
recording from before the Drive tree gets its folder from the library move
([library-move.md](./library-move.md)).
`lectures.video_path`, `video2_path` and `transcript_path` stay absolute and
point into it.

## The database has one schema owner and two writers

Schema is the append-only, numbered migration list in
`app/src-tauri/src/db/migrations.rs`; the highest `version` is the current schema.
An applied migration's SQL, comments and whitespace included, is frozen;
editing it fails `Database.load` with a checksum mismatch, and no later
migration runs. The plugin gives its migrations to the first load only, so
`getDb` (`app/src/lib/db/connection.ts`) keeps a failed migration as its
answer rather than retrying into a database without them.
In the app the *frontend* writes the scrape tables, upserting through
`app/src/lib/db/` as scrape events arrive. Headless, `app/src-tauri/src/db/store/` writes the
same rows with the same SQL, so a CLI sync looks like an app sync. The CLI
never creates the database, so a fresh machine opens the app once first. The
library move applies the app's own migrations to an existing database before
it rewrites paths, in either process ([library-move.md](./library-move.md)).

- **Cascades hold on every connection the app opens.** sqlx turns
  `foreign_keys` on by default, and every connection goes through it: the
  Rust pools (`db::store::pool`), the CLI (`store::open`) and the frontend's
  SQL plugin. A client outside the app (a `sqlite3` shell) has it off, so the
  places that delete `files` rows (`deleteFileRow`, `store::files::delete_file_row`,
  Drive's `delete_ids`) also delete the child rows by hand: `pages`,
  `document_versions`, `studio_exports` and `chat_saves` in each, and
  `task_files` in Drive's.
- `subjects.kind` is `subject` for every course and `top` for one reserved
  row (`db::store::TOP_LEVEL_SUBJECT_ID`, a negative id no Canvas course has)
  that the rows of top-level files hang off, since `files.subject_id` is
  `NOT NULL`. It is no subject: `db::store::subjects` and `getSubjects` leave
  it out, a sync never returns its id, it gets no revision topic, and a
  trigger refuses its delete, which would cascade to its files.
  `app/tests/repo/subjectLists.test.ts` fails on a `FROM subjects` outside the
  files it lists.
- `files.source_created_at` / `source_updated_at` are nullable UTC source
  dates, independent of the local write and first-seen clocks. Both scrape
  writers backfill them on unchanged items; category semantics live in
  [sync.md](./sync.md#library-source-dates-describe-activity-at-canvas-and-ed).
- `pages` (markdown + embedding per PDF page) is the retrieval substrate. Its
  `embed_model`/`embed_dim` columns filter every scan, because a dot product
  across two models is meaningless but still sorts. `pages_fts` is a local FTS5
  index over the same markdown; neither search falls back to the other
  ([retrieval.md](./retrieval.md)).
- A parse writes `pages.markdown` without waiting on the embed, so a file with
  no embeddings is still found by keyword.
- `lecture_chapters` is derived and regenerable ([chapters.md](./chapters.md)).
- `echo_embeds` caches each Canvas page embed's Echo360 identity and its
  downloaded file, written only by Rust (`db::store::upsert_echo_embed`);
  it cascades with the subject ([sync.md](./sync.md#an-embedded-echo360-video-is-resolved-and-downloaded-by-its-card)).
- `studio_videos` links each Studio video (a folder under `studio/videos/`) to
  the harness thread that makes it; the thread going away keeps the video
  ([studio.md](./studio.md#a-video-has-a-thread)).
- `calendar_events` is the one table a sync replaces rather than upserts, so a
  cancelled class disappears ([calendar.md](./calendar.md)).
- `projects`, `project_tasks` and `local_events` hold the student's own rows,
  which nothing upstream has a copy of. Their `subject_id` is nullable and
  `ON DELETE SET NULL`, so dropping a course never takes the user's work with
  it. Written by `app/src/lib/planning/projects/` in the app and
  `app/src-tauri/src/db/projects/` headless ([projects.md](./projects.md)).
- `document_versions` holds a note's checkpoints and snapshots, written only by
  `app/src/lib/notes/documentVersions.ts` ([editor.md](./editor.md#a-notes-versions-live-in-the-database-never-on-disk)).
- `harness_threads`/`harness_items` are the chat timeline
  ([harness.md](./harness.md)). A subagent's thread names the chat it was
  started from in `parent_thread_id`, which deleting that chat clears
  ([harness.md](./harness.md#subagents-are-child-chats)).
- `usage_hours` and `usage_context_hours` are written only by Rust, as the
  next section describes.
- Parse and embed settings are the `parse` and `embed` rows of `settings`, read
  by `parse_config` and `embed_config`. `db::store::edit_setting` preserves unknown
  keys when changing either object; malformed records start from defaults.
- Studio's narration voice is the `voice` row (`{ engine, baseUrl, model,
  voice, speed }`), read by `studio::voice::settings` and written through
  `edit_setting` by `studio::voice::save` ([studio.md](./studio.md#narration-makes-clips-and-word-times)).

## Rust counts app usage; the frontend only pings

`usage_hours` holds open and active seconds per local hour, keyed
`YYYY-MM-DD HH`. A ticker in `app/src-tauri/src/shell/usage/`, started in `setup`,
reads the main window every 30 s and adds 30 to the current hour's row:

- **Open**: the window is visible and not minimized.
- **Active**: open, and either focused with an `input` ping in the last 120 s
  or a `media` ping in the last 60 s — so a playing lecture counts without
  focus or touch.

The frontend calls `usage_activity` with `input` (throttled to one per 30 s)
or `media` (every 30 s while a video plays). The command only stores the
ping's wall-clock time and its context; the ticker owns every write, so a
frozen or hidden WebView can't drop or double-count time. Pings use the wall
clock because `Instant` pauses through macOS sleep and a pre-sleep ping would
look fresh on wake.

Each ping carries a context, `{ kind, subjectId }` from `usageContext` in
`app/src/lib/activity/usageContext.ts`: what sort of page it came from (lecture, file,
document, course, chat, browser, planning, other) and the subject it belongs
to. `useActivityPing` (`app/src/hooks/backend/useActivityPing.ts`) sends the focused
pane's context with input, and pings at once, past the throttle, whenever
navigation, a tab switch or a focus move between main page and side panel
changes it within a few seconds of real input — a tab restoring at launch is
not use. A media beat carries the context of the pane hosting the element
that started playing (found through the pane root's `data-pane-id`), fixed
until playback stops, so a lecture playing while the user reads elsewhere is
still credited to the lecture once input goes quiet. Rust keeps the latest
context per ping kind; a ping without one leaves it alone, and an unknown kind
is refused.

An active tick adds its 30 s to `usage_context_hours` (hour, kind, subject —
0 outside one) in the same transaction as `usage_hours`. It credits the input
context when input made it active, which wins over media, else the media
context; with none reported yet, it credits `other`. Ticks before the frontend
has applied the migrations fail quietly and later ones retry.

## The main window holds one webview per browser tab

External links open as in-app browser pages, beside the page or (⌘-click) as
a tab (`openLink`, [shell.md](./shell.md)): each is a child webview of remote
content placed under the slot the `/browse/:id` route leaves in the content
card ([viewers.md](./viewers.md#the-in-app-browser-is-a-native-page-per-tab-owned-by-rust)). The frontend reports that slot as window
insets and Rust lays pages out from them, so a resize never waits on
JavaScript.

- Tauri injects its IPC bridge into every child webview, remote pages
  included, so the capability ACL is the only guard. IPC from a remote origin
  is refused unless a capability's `remote.urls` matches it; app commands are
  not ACL-gated for local pages (`build.rs` declares no app manifest).
- There are two capabilities. `app/src-tauri/capabilities/default.json` is
  scoped to the `main` *webview*, not the window: window and webview scopes
  match by OR, so a window scope would hand every Tauri command to whatever
  page the user browsed to. `app/src-tauri/capabilities/canvas-auth.json`
  gives `core:default` to the Canvas sign-in windows. The browser's
  `capabilities_test.rs` fails the build on any capability that could reach a
  remote page.
- Back-list state, find matches and zoom live only in the page, and
  `with_webview` dispatches to the main thread and returns nothing. So
  `shell::browser` *pushes* each answer as an event rather than returning it.
- On macOS `with_webview` hands its closure the WKWebView, its user content
  controller and its window as raw pointers that each carry a retain, which
  nothing releases. `shell::wk::with_view` takes them back after the
  closure, so every macOS `with_webview` goes through it; one bare call
  keeps a closed page's WKWebView and its WebContent process alive.
- WebKit has no public favicon API, so Rust fetches the icon beside each page
  load and emits `browser-favicon`; the frontend owns the `browser_favicons`
  rows. Rust sees events, the frontend owns rows — the same split as history.
  `shell/browser/favicon.rs` asks only for the origin's `/favicon.ico` and
  its root page's `<link rel=icon>`, never the page's own URL with its query.
  Every hop, redirects included (five at most, eight seconds in all), is
  `http`/`https` without credentials, resolved by `runtime::public_ip` and
  refused unless every address is public, so a page cannot steer the fetch
  at the machine or its network.

## Native pages show through holes the app opens

The frontend opens a hole over each shown page's slot
(`app/src/lib/shell/nativeHoles.ts`), rounded where the slot meets the card's
bottom corners. Popovers, menus and dialogs are portals (children of `body`),
so they draw over a live page; anything inside `#root` over a slot is hidden
by the page. A fullscreen media player, a fixed
overlay inside `#root`, suspends every hole. `adopt_page`
(`app/src-tauri/src/shell/native_layer/`) runs right after every `add_child`.

- **macOS: pages sit under the app, over the glass.** The window's views
  run, bottom to top: an `NSVisualEffectView` blurring the desktop behind the
  window (`glass.rs`), the pages, the app's webview. `init` makes the window
  non-opaque, adds the glass and turns off the app webview's background;
  `adopt_page` moves each page to just above the glass. The holes are one
  `clip-path` on `#root`, which paints the ground: translucent for a glass
  frame, so the blur shows through, opaque for a solid one. The frontend
  calls `native_set_glass` with the frame and the app's theme; it hides the
  glass for a solid frame and gives it the app's light or dark appearance,
  which can differ from the OS's. Clicks go through a `hitTest:` override on the window's content
  view: a point inside a shown page's frame goes to that page, unless the
  frontend has reported a portal over an open hole (`native_set_blocked`).
  Then the app keeps the click, so clicking the page under a popover
  dismisses it.
- **macOS: the keyboard never goes to a page nobody can see.** WebKit makes a
  page first responder whenever its script focuses an element, so a
  background browser tab could take every key and ⌘C from the page in front,
  which also loses its selection. The main window refuses
  `makeFirstResponder:` for a hidden or off-window page (`focus_guard.rs`),
  and browser pages are built unfocused, so a background tab never takes it
  either.
- **Windows: pages sit over an opaque app, clipped.** A transparent WebView2
  shows the app's own background, never a sibling under it, so the macOS
  layering cannot work. `adopt_page` raises each page's wry container (the
  HWND `ICoreWebView2Controller::ParentWindow` returns) to the top and gives
  it the current window region, empty until a hole opens over it. The frontend sends the holes and every portal
  over them in logical window points (`native_set_holes`, from
  `app/src/lib/shell/nativeRegions.ts`), and each page's region becomes the
  holes over it minus those portals (`SetWindowRgn`, in container pixels).
  Rust re-applies it after moving or resizing a page itself. A page with no
  hole over it is hidden, and so is the page under a dialog's full-window
  overlay. Clicks follow the region natively; a click on the page beside a
  popover moves focus out of the app, and that `blur` sends Escape so the
  popover closes, as switching apps does.
- **Ordering**: a hole opens only after its page is placed, and closes before
  the page is hidden or parked, or the glass (macOS; under a solid frame,
  the desktop itself) or a page in the wrong place (Windows) shows for a
  frame.

## Gotchas

- Background work in a hidden WebView freezes silently — keep it in Rust ([above](#scraping-lives-in-rust-because-hidden-webviews-freeze)).
- Video over `convertFileSrc`/`asset://` fails with media error 4 — use `mediaSrc()`.
- A window-scoped capability exposes every command to browsed pages — keep `webviews: ["main"]`.
- A background on `html` or `body` paints the whole canvas and hides every native page — keep it on `#root`.
- A strip or menu drawn over a native page from inside `#root` is hidden by the page — portal it ([above](#native-pages-show-through-holes-the-app-opens)).
- Reaching the data dir any way but `library::paths::data_dir()` (itself `keyd_core::paths::data_dir`) lets the CLI, the app and keyd diverge.
- A keyd op that echoes a value, or runs before the caller check, hands a secret to any same-user process; `webcrypto_key` is app-only and serves each build only its own key for that reason.
- Comparing vectors without filtering on `embed_model`/`embed_dim` returns confident garbage.
- A `subject_id` that cascades on user-owned tables deletes the student's work with a course.
