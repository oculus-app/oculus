//! The Codex bridge: JSON-RPC over stdio to `codex app-server`.
//!
//! One app-server process serves every Codex thread; each notification
//! carries a `threadId`. Framing is one JSON object per line: responses echo
//! a numeric `id` with no `method`, notifications have a `method` and no
//! `id`, and a line with both is the server asking *us* something, which must
//! be answered or the turn hangs.
//!
//! Shapes are from `codex app-server` 0.153. `thread/start` takes `sandbox`
//! (a mode string) while `turn/start` takes `sandboxPolicy` (an object), and a
//! resumed thread replays its last turn's token usage first.

mod approvals;
mod extras;
mod inbound;
mod lists;
#[cfg(all(test, unix))]
mod live_switches;
mod questions;
mod server;
mod skill;
#[cfg(test)]
mod tests;
mod translate;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;

use crate::harness::event::ToolKind;
use crate::harness::requests::PermissionMode;
use crate::harness::{RawLog, Sink};

pub use extras::{extras_config, CodexConfigured};
pub use lists::ListCall;
pub use server::CodexServer;
pub use skill::invoke_skill;

pub struct CodexSpawn {
    pub bin: PathBuf,
    pub env: Vec<(String, String)>,
    pub raw_log: Option<RawLog>,
    /// Takes the notifications that are about the account rather than a
    /// thread; see `translate_account`.
    pub account_sink: Option<Sink>,
}

/// How to open a thread. `cwd` is also the sandbox's writable root.
#[derive(Clone)]
pub struct CodexThreadOpts {
    pub cwd: PathBuf,
    /// Whether the thread writes the library: a chat's does, through
    /// [`writable_roots`] read again at each turn's start; a one-off turn's
    /// writes nothing outside `cwd`.
    pub writes_library: bool,
    pub model: Option<String>,
    pub reasoning_effort: Option<String>,
    /// Appended to Codex's own instructions (`developerInstructions`).
    pub instructions: String,
    /// A one-off turn's thread: kept out of the student's `codex resume`
    /// list, and tool-less (`server::one_off_config`).
    pub ephemeral: bool,
    /// How the thread asks: `quiet` for a one-off turn, which never prompts.
    pub mode: PermissionMode,
    /// The library, whose protected paths a request may not name.
    pub library: PathBuf,
    /// What Settings switched off, as thread config keys
    /// ([`extras_config`]); empty for a one-off turn.
    pub extras: serde_json::Map<String, serde_json::Value>,
}

/// What a Codex thread over `library` may write besides its cwd: the
/// database's three files (`paths::db_write_paths`), files rather than
/// their folder since the sandbox is Codex's only containment, then
/// `paths::agent_write_dirs`, then the student's own files and folders at
/// the top of each subject and of the data dir as they stand now
/// (`layout::own_top_level`, no symlinks): a writable root cannot exclude
/// `Course/` or `.oculus/` beneath it, so neither a subject's folder nor the
/// data dir is ever one. Read at each `turn/start`, so an entry made since
/// the last turn is a root from the next; the app-server takes a sandbox
/// policy per turn only. Existing paths only: Codex fails the whole turn on
/// a writable root it cannot stat ("failed to inspect Seatbelt writable
/// root"), e.g. an absent WAL sidecar; the manager creates the folders first.
pub fn writable_roots(library: &Path) -> Vec<PathBuf> {
    crate::library::paths::db_write_paths(library)
        .into_iter()
        .chain(crate::library::paths::agent_write_dirs(library))
        .chain(crate::library::layout::own_top_level(library))
        .filter(|p| p.exists())
        .collect()
}

impl CodexThreadOpts {
    /// This thread's writable roots as the disk stands now.
    pub(super) fn roots(&self) -> Vec<PathBuf> {
        match self.writes_library {
            true => writable_roots(&self.library),
            false => Vec::new(),
        }
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    pub id: String,
    pub display_name: String,
    pub description: String,
    pub reasoning_efforts: Vec<String>,
    pub default_reasoning_effort: Option<String>,
    pub is_default: bool,
}

struct ThreadRoute {
    sink: Sink,
    state: Mutex<ThreadState>,
}

#[derive(Default)]
struct ThreadState {
    active_turn: Option<String>,
    /// Set on resume: the server replays the previous turn's usage first.
    ignore_usage_until_turn: bool,
    /// Items already announced, so a completion arriving first can synthesise
    /// the open.
    open_items: HashMap<String, ToolKind>,
    streamed_messages: std::collections::HashSet<String>,
    /// The answer as it streams; an interrupted turn never sends the
    /// `item/completed` that would commit it.
    partial_message: String,
    /// The streaming message's item id.
    partial_item: Option<String>,
    /// A one-off turn's thread: nobody is there to answer, so its callbacks
    /// are declined here. A chat's are decided by its saved mode when they
    /// arrive (`app/consumer/requests.rs`).
    one_off: bool,
    /// Each `fileChange` item's changes, by item id: its approval request
    /// names the item, not the paths (`approvals.rs`).
    changes: HashMap<String, serde_json::Value>,
    /// Callbacks raised and not yet answered or retired, by JSON id.
    callbacks: std::collections::HashSet<String>,
}

#[cfg(test)]
pub(in crate::harness) mod replay;
