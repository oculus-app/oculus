# Oculus docs

Oculus is a Tauri 2 desktop app that scrapes a student's coursework from any
university's Canvas — pages and files, and Ed Discussion threads, Ed Lessons and
Echo360 lecture recordings where the university uses them — into a local
library, parses every PDF to markdown, embeds each page as an
image, and retrieves the right pages for a question. Chat is a coding agent the
student already has (Claude Code, Codex, opencode or Antigravity), run inside
the library with the `oculus` CLI as its tool surface. These pages are the map;
the root `CLAUDE.md` holds only the rules.

## Reading order

| Page | What it covers |
| --- | --- |
| [architecture.md](./architecture.md) | The two processes and the credential broker, how they talk, the data directory, `oculus.db`, the code layout |
| [sync.md](./sync.md) | The scrape engine: Canvas modules, Ed threads and lessons, Echo360 lectures, HTML→md |
| [auth.md](./auth.md) | Canvas session in keyd's vault, sign-in on demand, the internal-only Okta sign-in and its attempt guard, Ed `x-token`, Echo360 LTI, WebKit's WebCrypto master key in keyd and the data-store delegate that hands it to WebKit |
| [parsing.md](./parsing.md) | PDFs to markdown: the parser seam, the two MinerU engines, failures |
| [retrieval.md](./retrieval.md) | Page-image embeddings, the `pages` table, query flow, the lexical index beside it, lecture moments (lectures cut at slide changes, ranked beside pages), the library's words for "Did you mean" |
| [harness.md](./harness.md) | Chat as a CLI agent: the four bridges, containment, the timeline, a thread's Studio video (its card, render tiles and inline player), per-job models, and subagents: child chats a Subagent card starts, whose report continues the parent; the Show me switch that decides whether answers show slides and clips |
| [harness-replay.md](./harness-replay.md) | Offline provider-frame replay, fixture manifests, scratch isolation and executable turn-model release gates |
| [widgets.md](./widgets.md) | ` ```widget ` fences: agent-written TSX in a sandboxed frame, the `oculus/*` kit, its CSP and messages, sizing without scroll, state and Ask to fix, `oculus/ask` (a model call or a chat message the student allows, the Widget questions job, the schema subset), and the `oculus-widgets` skill, its gallery and `oculus widget check` |
| [generative-ui.md](./generative-ui.md) | ` ```ui ` fences: streamed sanitised HTML and inline SVG drawn in place via repair, allow-list sanitisation and DOM morphing, static vocabulary on semantic tokens, maths, tables, folded replies, copy and find |
| [calendar.md](./calendar.md) | Class times, deadlines, recordings and the student's other calendars on one grid; Oculus written into the Mac's Calendar, notes both ways; Settings → Calendars |
| [revision.md](./revision.md) | Cheat sheet rows, draft questions, FSRS reviews, practice quizzes, written-answer marking and saved widgets |
| [projects.md](./projects.md) | Projects and tasks: the Overview, board, table, timeline and the universal Tasks view |
| [chapters.md](./chapters.md) | Lecture chapters and where a lecture ends: the detector and the two model jobs |
| [onboarding.md](./onboarding.md) | First-run setup: the launch gate, the `onboarding` settings row, the steps, *Run setup again* |
| [library-move.md](./library-move.md) | The one-shot move of an old library into the Drive tree at launch: plan, journal, renames, the database rewrite, `path_moves` |
| [frontend.md](./frontend.md) | The frontend's data side: backend events, settings, parse state, library files, Drive's folder browser and commands, rows for files written outside the app, open tabs and queues following a move |
| [shell.md](./shell.md) | Per-pane routers, tabs, the side panel, the rail, the Drive section and the subject's Files tab, window shortcuts, ⌘F, search, the Search tab (⌘K) and its modes, Ed Lessons' search, Home on a new tab |
| [ui.md](./ui.md) | The UI system: design rules, and the WebKit and CSS traps |
| [viewers.md](./viewers.md) | Markdown, PDFs, source files, an Ed lesson's slides and challenges (read-only, Open in Ed), the media player (lectures, Up Next and library videos), transcription, dictation cleanup (Groq or S1-mini on a local llama-server, as chosen in Settings) and the in-app browser with downloads |
| [drawing-whiteboard.md](./drawing-whiteboard.md) | Drive's two drawing kinds, whiteboards (`.whiteboard`, an infinite board) and notebooks (`.notebook`, paper pages): the open format, editor, shape labels, the contextual inspector, arrow binding and arrowheads, a notebook's page-bound camera and pen, page tools, the Draw button on a PDF, the page pictures chat agents read, PDF export, shared save sessions, the shared-drawing authority, and Rust/WebAssembly geometry |
| [device-sharing.md](./device-sharing.md) | Sharing a whiteboard or notebook with a browser on another device: the LAN server's lifecycle, ports and addresses, the wire protocol, the security boundary and limits, the share dialog with its local QR code, Settings → Device sharing |
| [companion-diagnostics.md](./companion-diagnostics.md) | Timestamped browser input, gesture, tool and stall traces on the Mac; independent watchdog and local receiver |
| [editor.md](./editor.md) | The note editor: sessions, find, versions, code, tables, pictures, mentions, `NoteField` |
| [editor-maths.md](./editor-maths.md) | Maths in the note editor: the visual field, the toolbox, shorthands |
| [editor-core.md](./editor-core.md) | The Rust editor core, its oracles, and shadow mode checking it against every note editor in dev |
| [studio.md](./studio.md) | Studio's renderer: video folders and where they live (`studio new`, `list`, slugs), the agent flow (the `oculus-studio` skill and `studio.d.ts`), the TSX component contract, libraries and `promote`, narration (script.md, the manifest, `narrate` with Kokoro in the app or a TTS server, the G2P, the pronunciation lexicon, the student's review of suggested readings and its history, Settings → Studio, scene lengths, word cues), styles, motion (`Steps`, `Write`), transitions and magic move (lag, fades), overlays bound to keys (Brace, Surround, Indicate), motion blur, contact sheets (`strip`), a scene's word times and checks (`brief`), a scene's timeline (`beats`), slides cropped from library PDF pages (`slide`, `blocks`, the `Slide` starter), rendering to mp4 (per-scene cached segments, the narration track, the app's `studio_render` command), dithered gradients, the sandbox, lint (errors, look warnings, notes) and golden frames |
| [studio-page.md](./studio-page.md) | The Studio page: the rail section and its routes, New video (a Chat thread with the skill chip), the style chip and its setup check, the render store, the Videos grid and the detail (a dock of script and scenes beside the player, the render bar, opened beside its chat), the Components playground (stage, timeline, props inspector, source, ask for a change with Undo), the Themes page (sample scenes, token inspector, colour control, default themes), the Pronunciation page (Review, Lexicon, History), own versions in a subject's library |
| [studio-eval.md](./studio-eval.md) | Measuring a Studio video against reference videos: `app/scripts/studio-eval` (motion, holds, ink, words a minute, pointing words and persons, contact sheets) and the tokens Claude Code and Codex sessions spent |
| [cli.md](./cli.md) | The `oculus` binary: what each command writes, and the agent docs it generates |
| [cli-reference.md](./cli-reference.md) | Every command and flag — generated from the binary, not hand-kept |
| [windows.md](./windows.md) | Windows platform boundaries, broker security, data paths and release acceptance |
| [development.md](./development.md) | Building, running and checking each piece |

Search spans pages. Start at [shell.md](./shell.md#search-is-one-module-behind-two-surfaces)
for what the student types into (the Search tab, its modes, the subject nav,
Ed's fields) and the engine behind them; [retrieval.md](./retrieval.md) for the
indexes they read, lecture moments and "Did you mean"'s words;
[cli.md](./cli.md) for `oculus search` and `lecture search`; and
[viewers.md](./viewers.md) for a lecture opened at a matched moment.

## Repo layout

| Path | What it is |
| --- | --- |
| `app/src/` | React 19 frontend (Vite, Tailwind v4, shadcn/ui) |
| `app/src-tauri/src/` | Rust: Tauri commands, scrape engine, parsing, embedding, retrieval, the harness |
| `app/src-tauri/src/bin/oculus/` | The headless CLI over the same engine |
| `app/keyd/` | `oculus-keyd`, the credential broker, and `core/`, its OS-free logic and OS adapters — a separate cargo root |
| `app/whiteboard-core/` | Whiteboard and notebook geometry, built to WebAssembly for the frontend — a separate Cargo root |
| `app/editor-core/` | A standalone Rust port of the note editor's text model and markdown parser, checked against CodeMirror and Lezer; in dev builds, as WebAssembly, against every note editor |
| `app/studio-core/` | Studio's scene renderer: TSX components in a QuickJS sandbox, laid out with taffy and parley and drawn with vello_cpu, maths typeset by `app/math-core`'s KaTeX port — a separate cargo root the CLI links |
| `app/widget-kit/` | The kit chat widgets run on (`oculus/ui`, `oculus/state`, `oculus/2d`, `oculus/math`, `oculus/3d` with `three` and `@react-three/fiber`, `oculus/ask`, the runtime), built to `dist/widget-kit/` |
| `app/src-tauri/templates/` | The agent-facing docs and skills written into the library |
| `app/scripts/` | Dev preflight, native-binary fetchers, CLI staging and reference generation |
| `docs/` | These pages |
| `.agents/skills/` | Shared skills: `read-docs`, `write-docs`, `check-doc-drift` |
| `.claude/skills/` | Symlink to `.agents/skills/` for Claude Code |
