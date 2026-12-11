<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
  <img src=".github/assets/banner-light.svg" alt="Oculus" width="720">
</picture>

<p>
  <a href="#run-it"><strong>Run it</strong></a>
  &nbsp;·&nbsp;
  <a href="docs/index.md"><strong>Docs</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Tchanwangsa/oculus/issues/new"><strong>Report a bug</strong></a>
</p>

<p>
  <img alt="macOS" src="https://img.shields.io/badge/macos-000000?style=for-the-badge&logo=apple&logoColor=white">&nbsp;
  <a href="https://tauri.app/"><img alt="Tauri" src="https://img.shields.io/badge/tauri-24C8D8?style=for-the-badge&logo=tauri&logoColor=white"></a>&nbsp;
  <a href="https://www.rust-lang.org/"><img alt="Rust" src="https://img.shields.io/badge/rust-000000?style=for-the-badge&logo=rust&logoColor=white"></a>&nbsp;
  <a href="https://www.typescriptlang.org/"><img alt="TypeScript" src="https://img.shields.io/badge/typescript-3178C6?style=for-the-badge&logo=typescript&logoColor=white"></a>&nbsp;
  <a href="https://bun.sh/"><img alt="Bun" src="https://img.shields.io/badge/bun-000000?style=for-the-badge&logo=bun&logoColor=white"></a>
</p>

</div>

## About

Your whole degree in one app, at a university that uses Canvas — tested at
the University of Melbourne and RMIT; elsewhere it usually works, since you
sign in yourself in a normal window. Oculus
signs in to Canvas as you, brings in your subjects, Ed threads and lecture
recordings, and puts an AI assistant right next to all of it.

<img src=".github/assets/overview.svg" alt="Canvas, Ed Discussion and Echo360 flow into Oculus, and your agent — Claude Code, Codex, opencode or Antigravity — works inside it" width="100%">

## Your subjects, in one place

Pages, files, modules, assignments, announcements, Ed Discussion threads and
lecture recordings, all synced per subject and kept up to date. Every PDF is
turned into Markdown, so you and your agent can actually read it.

<img src=".github/assets/subject.svg" alt="A subject in Oculus with its Ed Discussion threads open" width="100%">

## Chat with your coursework

Use the coding agent you already have — Claude Code, Codex, opencode or
Antigravity. It runs inside your library with the `oculus` CLI as its tool, and
you can see every step it takes.

<img src=".github/assets/chat.svg" alt="A chat thread: a question about the week 6 quiz, the agent's search and read steps, and its answer" width="100%">

## An assistant in every lecture

Recordings download and play in-app, with the chat open beside them. Ask about
the bit you just missed and it answers from the lecture itself.

<img src=".github/assets/lecture.svg" alt="A lecture recording playing with the chat panel open beside it" width="100%">

## Projects and calendar

Break an assignment into tasks on a board, table or timeline, and see classes
and due dates on one calendar. Your agent can plan with you there too.

<img src=".github/assets/projects.svg" alt="An assignment's tasks on a board, with its due date on the week's calendar" width="100%">

### Also

- Drop in your own files — old exams, handouts — and they work like synced ones
- An in-app browser that's already signed in to Canvas
- A headless `oculus` CLI with the same engine

### Where your data goes

Oculus has no server, no account and no telemetry: your library stays on your
computer. It leaves only for the services below, each used only once you turn
it on. Onboarding asks you to acknowledge this list, and Settings → About &
Licenses shows it again.

| Service | What it receives | When |
| --- | --- | --- |
| Your university's Canvas, Ed Discussion, Echo360 and sign-in pages | Your own session, and requests for your subjects' pages, files, threads and recordings — paced, and naming Oculus in the User-Agent | Each sync, and when you open something |
| MinerU cloud, hosted in the PRC (`mineru.net`, `cdn-mineru.openxlab.org.cn`) | Every PDF, and each Office document as a PDF. MinerU gives no guarantee that uploads or results are deleted | With the cloud parser and a MinerU token. A MinerU you run yourself keeps PDFs on your computer |
| Voyage AI (`api.voyageai.com`) | Pictures of your PDFs' pages, and your search questions | Only with a Voyage key |
| Groq (`api.groq.com`) | Lecture audio and dictation recordings to transcribe, and dictated text to tidy | Only with a Groq key, when Groq is the engine you pick |
| Your AI agent's provider (Anthropic, OpenAI, Google, or opencode's provider) | Whatever the agent reads from your library to answer you. Classmates' names in Ed threads are replaced with `Student 1`, `Student 2`, … before they are saved | Each chat, under that provider's terms |
| Calendar links you subscribe to in Settings → Calendars (the host of each `.ics` address) | A request for that calendar, which its address identifies; nothing of yours, and Oculus never writes to it | Only for links you add, on each calendar sync and refresh |
| YouTube and Vimeo (oEmbed) | The address of a video embedded in a course page, for its title and thumbnail | When a page with one is shown |
| GitHub (`codeload.github.com`) | Requests for the repositories of agent skills already installed on this computer | Only when you check for or apply skill updates in Settings |
| Remote MCP server and plugin hosts | A request for each listed site's favicon; nothing of yours | Only when you open Settings → Skills and MCP with remote servers or plugins configured |
| npm, Homebrew, the agents' own sites, Hugging Face, GitHub, LibreOffice | Requests to download or update agent CLIs, models and LibreOffice; nothing of yours | When you install, update or download one |

Lecture recordings whose Echo360 copyright settings turn download off stay on
Echo360: Oculus refuses to download them.

## Platform

Mac first for now. Windows support is a main priority.

## Run it

Downloads are coming soon. Until then you can run it from source — you'll
need [bun](https://bun.sh), [Rust](https://rustup.rs) and
[sccache](https://github.com/mozilla/sccache) (`brew install sccache`).
On macOS, add your terminal or editor under System Settings → Privacy &
Security → Developer Tools first, or builds stall on macOS's security scan
(for Claude Code's agents, its own `claude.app`, see
[docs/development.md](docs/development.md#gotchas)).

```bash
cd app
bun install
bun run tauri dev
```

The first build is slow (a few hundred crates); after that it's quick. On
first launch, enter your university's Canvas address in Settings → Canvas
(the one you open Canvas at, like `canvas.youruni.edu` or
`youruni.instructure.com`) and sign in. Oculus works out how your university
signs in from it. [docs/development.md](docs/development.md) has the rest.

## Docs

[docs/index.md](docs/index.md) is the map — what lives where and why.

## License

Oculus is licensed under the [Apache License 2.0](LICENSE). Copyright 2026
Tanat Chanwangsa.

The downloads also carry other people's software under their own licences,
listed in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt), which ships
inside the app and shows in Settings → About & Licenses. The bundled ffmpeg is
[FFmpeg](https://ffmpeg.org/), under the GNU LGPL, built from unmodified
upstream source that is published beside each build
([docs/development.md](docs/development.md#ffmpeg-is-our-own-lgpl-build)).
The "Did you mean" suggestions carry a list of common English words from
[SCOWL](https://wordlist.aspell.net/), copyright 2000-2018 Kevin Atkinson,
under its permissive notice, which is the header of
[`app/src/lib/search/englishWords.txt`](app/src/lib/search/englishWords.txt).

## Use it sensibly

Oculus isn't affiliated with or endorsed by any university, Instructure, Ed or
Echo360. It signs in as you, to material you already have access to, and your session stays
on your own machine.

Use it at your own risk, and in line with your university's rules on AI use
and academic integrity. Oculus and its authors take no responsibility for how
it's used, or for anything that happens to your university accounts (Canvas,
Ed, Echo360) along the way — including access being limited or blocked.
