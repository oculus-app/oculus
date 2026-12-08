//! The Claude Code bridge: one long-lived `claude -p` process per thread.
//!
//! Stream-json both ways: a user turn is one JSON line on stdin; stdout
//! carries stream events for live text, an `assistant` message per block, a
//! `user` message per tool result, and a `result` closing each turn. The
//! process stays up between turns; a thread whose process has gone resumes
//! with `--resume <session id>`.
//!
//! Containment is settled at launch in `settings::settings_document`, and a
//! top-level entry made later is added to it while the thread runs
//! (`grants.rs`). What it leaves undecided in a chat comes to the host as a
//! permission prompt, answered by Rust's policy or asked of the student
//! (`approvals.rs`); a one-off turn's prompts are
//! denied by the CLI (`--permission-prompts none`), since nobody is there
//! to answer and an unanswered prompt hangs the turn. See docs/harness.md.

mod approvals;
mod grants;
#[cfg(all(test, unix))]
pub(in crate::harness) mod live_switches;
mod models;
mod probe;
mod questions;
mod session;
mod settings;
mod skill;
mod transcript;
mod translate;
mod usage;

use std::path::PathBuf;

use crate::harness::child::ThreadSpawn;
use crate::harness::requests::PermissionMode;

pub use models::{concrete_model, list_models, ModelInfo};
pub use probe::{answer_of, control_probe, ProbeAnswers};
pub use session::ClaudeSession;
pub use skill::invoke_skill;
pub use usage::read_usage;

pub struct ClaudeSpawn {
    pub base: ThreadSpawn,
    /// The discovered `oculus` binary, allowed by absolute path as well as name.
    pub oculus: Option<PathBuf>,
    /// How the chat asks (`session::permission_args`); a one-off turn's is
    /// not read.
    pub mode: PermissionMode,
    /// Appended to the CLI's own system prompt.
    pub system_append: String,
    /// A turn outside any thread (`Harness::one_off`): no tools, skills or MCP
    /// servers, and no session kept in the student's `claude --resume` list.
    pub one_off: bool,
    /// What Settings switched off, for a chat; `None` for a one-off turn.
    pub off: Option<std::sync::Arc<crate::harness::app::extras::ExtrasOff>>,
}

#[cfg(test)]
pub(in crate::harness) mod replay;
#[cfg(test)]
mod tests;
