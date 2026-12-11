//! `oculus` — the Oculus command line.
//!
//! Same engine the app runs, without the window: it reaches Canvas through
//! oculus-keyd and reads the database the app already maintains, so a CLI
//! sync and an in-app sync are the same operation and either can follow the
//! other.

use std::collections::HashMap;
use std::io::{IsTerminal, Write};
use std::path::PathBuf;
use std::sync::Mutex;

use app_lib::agents;
use app_lib::db::projects;
use app_lib::db::store;
use app_lib::library::paths;
use app_lib::sync::{self, Engine, FileEvent, Progress, Reporter, SyncOptions};
use clap::{Args, CommandFactory, Parser, Subcommand};
use serde::Serialize;
use sqlx::{Row, SqlitePool};
use tokio::runtime::Runtime;

mod agent_guard;
mod args;
mod commands;
mod output;

use args::*;
use commands::query::*;
use output::*;

fn main() {
    restore_sigpipe();
    app_lib::bind_layers();
    // No credential goes through keyd until it serves the profile's university.
    keyd_core::client::bound::bind(app_lib::sources::institution::bound);
    // First: `--help`, `--version` and a mistyped command touch nothing.
    let cli = Cli::parse();
    if let Err(e) = agent_guard::check(
        cli.command.as_ref(),
        std::env::var_os("OCULUS_AGENT").is_some(),
    ) {
        if cli.json {
            eprintln!("{}", serde_json::json!({"error": e}));
        } else {
            eprintln!("{e}");
        }
        std::process::exit(1);
    }
    // Like `--help`, `docs --stdout` only renders this binary's help: it
    // reads and writes nothing in the data dir, so it runs on any library.
    if writes_nothing(cli.command.as_ref()) {
        print!("{}", commands::docs::render_cli_docs());
        return;
    }
    // Before any other command opens a file in the data dir: the app's own
    // files move into the state folder, Start over finishes, and an old
    // library moves into the Drive tree (docs/library-move.md).
    if let Err(e) = app_lib::library::at_launch(&paths::data_dir()) {
        fail(cli.json, &format!("the library move failed: {e}"));
    }
    let ctx = Ctx::new(cli.json);

    let result = match cli.command {
        None | Some(Command::Status) => ctx.status(),
        Some(Command::Auth { action }) => match action {
            AuthAction::Canvas { address } => ctx.auth_canvas(address.as_deref()),
            AuthAction::Login => ctx.login(),
            AuthAction::Logout => ctx.logout(),
            AuthAction::Status => ctx.auth_status(),
            #[cfg(feature = "internal-okta")]
            AuthAction::Setup => ctx.auth_setup(),
            #[cfg(feature = "internal-okta")]
            AuthAction::Auto => ctx.auth_auto(),
            #[cfg(feature = "internal-okta")]
            AuthAction::Forget => ctx.auth_forget(),
            #[cfg(feature = "internal-okta")]
            AuthAction::Diagnose => {
                print!("{}", app_lib::auth::okta::diagnose());
                Ok(())
            }
            AuthAction::Ed { token } => ctx.auth_ed(token.as_deref()),
        },
        Some(Command::Keyd { action }) => match action {
            KeydAction::Install { from, if_changed } => {
                ctx.keyd_install(from.as_deref(), if_changed)
            }
            KeydAction::Status => ctx.keyd_status(),
            KeydAction::Uninstall => ctx.keyd_uninstall(),
        },
        Some(Command::List(args)) => ctx.list(args),
        Some(Command::Run(args)) => ctx.run(args),
        Some(Command::Index(args)) => ctx.index(&args),
        Some(Command::Library { action }) => match action {
            LibraryAction::Migrate(a) => ctx.library_migrate(&a),
        },
        Some(Command::Search(args)) => ctx.search(&args),
        Some(Command::Grep(args)) => ctx.grep(&args),
        Some(Command::Read(args)) => ctx.read(&args),
        Some(Command::Files(args)) => ctx.files(&args),
        Some(Command::Calendar(args)) => ctx.calendar(&args),
        Some(Command::Project { action }) => match action {
            ProjectAction::List(a) => ctx.project_list(&a),
            ProjectAction::Show(a) => ctx.project_show(&a),
            ProjectAction::Events(a) => ctx.project_events(&a),
            ProjectAction::Create(a) => ctx.project_create(&a),
            ProjectAction::Update(a) => ctx.project_update(&a),
        },
        Some(Command::Task { action }) => match action {
            TaskAction::List(a) => ctx.task_list(&a),
            TaskAction::Show(a) => ctx.task_show(&a),
            TaskAction::Add(a) => ctx.task_add(&a),
            TaskAction::Update(a) => ctx.task_update(&a),
            TaskAction::Move(a) => ctx.task_move(&a),
            TaskAction::Refile(a) => ctx.task_refile(&a),
            TaskAction::Rm(a) => ctx.task_rm(&a),
        },
        Some(Command::Tag { action }) => match action {
            TagAction::List(a) => ctx.tag_list(&a),
            TagAction::Add(a) => ctx.tag_add(&a),
            TagAction::Rm(a) => ctx.tag_rm(&a),
            TagAction::Rename(a) => ctx.tag_rename(&a),
            TagAction::Color(a) => ctx.tag_color(&a),
        },
        Some(Command::Lecture { action }) => match action {
            LectureAction::List(a) => ctx.lecture_list(&a),
            LectureAction::Search(a) => ctx.lecture_search(&a),
            LectureAction::Read(a) => ctx.lecture_read(&a),
            LectureAction::Candidates(a) => ctx.lecture_candidates(&a),
            LectureAction::Chapters(a) => ctx.lecture_chapters(&a),
            LectureAction::End(a) => ctx.lecture_end(&a),
            LectureAction::Spans(a) => ctx.lecture_spans(&a),
        },
        Some(Command::Memory { action }) => match action {
            MemoryAction::List(a) => ctx.memory_list(&a),
            MemoryAction::Read(a) => ctx.memory_read(&a),
            MemoryAction::Write(a) => ctx.memory_write(&a),
            MemoryAction::Append(a) => ctx.memory_append(&a),
            MemoryAction::Fold(a) => ctx.memory_fold(&a),
            MemoryAction::Rm(a) => ctx.memory_rm(&a),
            MemoryAction::Move(a) => ctx.memory_move(&a),
            MemoryAction::Reindex(a) => ctx.memory_reindex(&a),
            MemoryAction::Promote(a) => ctx.memory_promote(&a),
        },
        Some(Command::Transcribe(args)) => ctx.transcribe(&args),
        Some(Command::Studio { action }) => ctx.studio(action),
        Some(Command::Cheat { action }) => ctx.cheat(action),
        Some(Command::Quiz { action }) => ctx.quiz(action),
        Some(Command::Artifact { action }) => ctx.artifact(action),
        Some(Command::Topic { action }) => ctx.topic(action),
        Some(Command::Widget { action }) => ctx.widget(action),
        Some(Command::Docs(args)) => ctx.docs(&args),
        Some(Command::Agent(args)) => ctx.agent(&args),
    };

    if let Err(e) = result {
        fail(cli.json, &e);
    }
}

/// The error on stderr, as JSON when asked, and exit 1.
fn fail(json: bool, e: &str) -> ! {
    fail_with_json(json, e, || serde_json::json!({ "error": e }))
}

fn fail_with_json(json: bool, e: &str, details: impl FnOnce() -> serde_json::Value) -> ! {
    if json {
        eprintln!("{}", details());
    } else {
        eprintln!("{} {e}", paint("error:", RED));
    }
    std::process::exit(1);
}

#[cfg(feature = "internal-okta")]
fn read_line(prompt: &str) -> Result<String, String> {
    use std::io::Write;
    print!("{prompt}");
    std::io::stdout().flush().ok();
    let mut line = String::new();
    std::io::stdin()
        .read_line(&mut line)
        .map_err(|e| e.to_string())?;
    Ok(line.trim().to_string())
}

/// `-` reads stdin; a path reads UTF-8, with the command's name on stdin errors.
fn read_input(source: &str, what: &str) -> Result<String, String> {
    if source != "-" {
        return std::fs::read_to_string(source).map_err(|e| format!("reading {source}: {e}"));
    }
    let mut buffer = String::new();
    std::io::Read::read_to_string(&mut std::io::stdin(), &mut buffer)
        .map_err(|e| format!("reading the {what} from stdin: {e}"))?;
    Ok(buffer)
}

/// Prompt without echoing; echo is restored even if the read fails.
#[cfg(feature = "internal-okta")]
fn read_secret(prompt: &str) -> Result<String, String> {
    let value = rpassword::prompt_password(prompt)
        .map_err(|e| format!("cannot read hidden input: {e}"))?
        .trim()
        .to_string();
    if value.is_empty() {
        return Err("nothing entered".to_string());
    }
    Ok(value)
}

/// Rust ignores SIGPIPE, which turns `oculus list | head` into a panic.
/// `docs --stdout`: the one command that runs before the launch move.
fn writes_nothing(command: Option<&Command>) -> bool {
    matches!(command, Some(Command::Docs(args)) if args.stdout)
}

fn restore_sigpipe() {
    #[cfg(unix)]
    unsafe {
        libc::signal(libc::SIGPIPE, libc::SIG_DFL);
    }
}

/// What every command shares: the data directory, the async runtime and
/// whether to print JSON.
struct Ctx {
    data_dir: PathBuf,
    rt: Runtime,
    json: bool,
}

impl Ctx {
    fn new(json: bool) -> Self {
        Ctx {
            data_dir: app_lib::library::paths::data_dir(),
            rt: Runtime::new().expect("tokio runtime"),
            json,
        }
    }

    /// One pretty-printed JSON document on stdout.
    fn emit(&self, value: &impl Serialize) -> Result<(), String> {
        let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
        println!("{text}");
        Ok(())
    }

    fn engine(&self, parse: bool) -> Engine {
        Engine::new(&self.data_dir, Box::new(TermReporter::new())).with_pdf_parsing(parse)
    }

    /// The database, or `None` with a warning: scraping works without it.
    fn db(&self) -> Option<SqlitePool> {
        match self.rt.block_on(store::open(&self.data_dir)) {
            Ok(p) => Some(p),
            Err(e) => {
                eprintln!("{} {e}", paint("warning:", YELLOW));
                None
            }
        }
    }
}

#[cfg(test)]
mod launch_tests {
    use super::*;

    fn exempt(args: &[&str]) -> bool {
        writes_nothing(Cli::try_parse_from(args).unwrap().command.as_ref())
    }

    #[test]
    fn only_docs_to_stdout_runs_before_the_launch_move() {
        assert!(exempt(&["oculus", "docs", "--stdout"]));
        assert!(!exempt(&["oculus", "docs"]), "writes the library's docs");
        assert!(!exempt(&["oculus", "status"]));
        assert!(!exempt(&["oculus"]));
    }
}
