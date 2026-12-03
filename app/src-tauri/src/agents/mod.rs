//! The agent-facing docs that live in the library.
//!
//! `agents/` in the data directory holds one `AGENTS.md` for every subject,
//! symlinked into each course folder, the stubs a human authors, and the memory
//! layer an agent writes back into (`TASTE.md`, `memories/`, `memories/<CODE>/`).
//! It is written from `oculus docs` and from every sync, so the rules about what
//! may be overwritten live here.
//!
//! Both memory buckets live under `agents/` because an in-app thread may write
//! it and not a subject's `.oculus/`; [`link_dir`] leaves a symlink in each
//! course folder so the per-course path lands in the same store. Nothing here reads the
//! memory layer back or writes a memory — [`crate::agents::memory`] owns the contents.
//!
//! `agents/skills/` is the one copy of the skills: Claude Code, Codex and
//! Antigravity find each through a relative link (`.claude/skills/<name>`,
//! `.agents/skills/<name>`), opencode through its config. A skill switched
//! off in Settings has no links (`switches.rs`). Skills and `AGENTS.md` are
//! regenerated every time; a stale one is followed as a procedure. See
//! docs/harness.md.

mod docs;
mod frontmatter;
pub mod installed;
mod links;
pub mod memory;
mod switches;
mod taste;
#[cfg(test)]
#[cfg(unix)]
mod tests;

pub use docs::{ensure_library_docs, ensure_library_docs_with, LibraryDocs, AGENTS_DOC};
pub use frontmatter::frontmatter;
pub use links::{link_all, link_course, relink_skills, subject_memories, Link, LinkReport};
pub use switches::{
    builtin_skills, locked_skills, off_skills, skills_in_row, switchable_off, EXTRAS_KEY, USED_BY,
};
pub use taste::{refresh_taste, Refresh};

use std::path::{Path, PathBuf};

pub const AGENTS_DOC_NAME: &str = "AGENTS.md";
pub const CLI_DOC_NAME: &str = "OCULUS-CLI.md";
const SKILLS_DIR: &str = "skills";
const SKILL_DOC_NAME: &str = "SKILL.md";
pub const TASTE_DOC_NAME: &str = "TASTE.md";
/// The stub the student's own notes to every agent live in.
pub const OCULUS_DOC_NAME: &str = "OCULUS.md";
/// Every chat's raw provider lines (`harness::manager::raw_log`).
pub const THREADS_DIR: &str = "threads";
/// The index beside the memories, in both buckets.
const MEMORY_INDEX_NAME: &str = "MEMORY.md";
pub const MEMORIES_DIR: &str = "memories";
/// What an agent makes for the student, in the workspace.
pub const OUTPUTS_DIR: &str = "outputs";
/// What the student attached in the composer (`harness::attach`).
pub const ATTACHMENTS_DIR: &str = "attachments";
/// opencode's config, which `harness::write_opencode_config` renders here.
pub const OPENCODE_CONFIG_NAME: &str = "opencode.json";

/// What a course folder's root `AGENTS.md` link pointed at before the state
/// folder; `links` removes a link that still does.
const RETIRED_AGENTS_DOC_REL: &str = "../../agents/AGENTS.md";

/// The agents' workspace, in the state folder: every thread's cwd.
pub const AGENTS_DIR: &str = "agents";

pub fn agents_dir(data_dir: &Path) -> PathBuf {
    crate::library::paths::state_dir(data_dir).join(AGENTS_DIR)
}

/// `.oculus/agents`, the workspace as a data-dir-relative path spells it.
pub fn agents_rel() -> String {
    crate::library::paths::state_rel(AGENTS_DIR)
}

/// A data-dir-relative path as a thread spells it from its cwd, the
/// workspace: `courses/X` is `../../courses/X` from `.oculus/agents`.
pub fn from_workspace(rel: &str) -> String {
    let up = agents_rel().split('/').count();
    format!("{}{rel}", "../".repeat(up))
}

/// Whether a data-dir-relative path is one the viewers may read: in the
/// library (`layout::in_library`: `courses/` and the student's own top-level
/// folders) or the workspace. Plain segments only, so never a dot-name at the
/// top but the workspace.
pub fn readable(relative: &Path) -> bool {
    use std::path::Component;
    let plain = relative
        .components()
        .all(|part| matches!(part, Component::Normal(_)));
    let in_library = relative
        .to_str()
        .is_some_and(crate::library::layout::in_library);
    plain && (in_library || relative.starts_with(agents_rel()))
}

/// The one copy of the skills. Everything else about them is a route to here.
pub fn skills_dir(data_dir: &Path) -> PathBuf {
    agents_dir(data_dir).join(SKILLS_DIR)
}
