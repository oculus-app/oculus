//! Installing a skill from a pasted link: read the link (`link.rs`), fetch
//! the repository's zip from codeload.github.com (`fetch.rs`), unpack it
//! with limits into a review folder (`archive.rs`, `stage.rs`), find its
//! skills (`find.rs`), and, once the student has reviewed and confirmed,
//! copy each into `agents/skills-installed/`, link it beside the built-ins
//! and record it in the lock (`install.rs`, `lock.rs`). An update is
//! checked and, after its own review, swapped in (`update.rs`). No `skills`
//! CLI, no GitHub API call, nothing sent to skills.sh. See docs/harness.md,
//! "Installing a skill from a link".

pub mod archive;
pub mod fetch;
pub mod find;
pub mod install;
pub mod link;
pub mod lock;
pub mod stage;
#[cfg(test)]
mod tests;
pub mod update;

pub use find::{Found, ReviewFile};
pub use install::{installed_dir, installed_names, link_all, remove, Plan, INSTALLED_DIR};
pub use link::{parse, SourceRef};

use std::path::Path;

/// A fetched repository, unpacked and searched.
#[derive(Debug)]
pub struct Fetched {
    pub commit: String,
    pub skills: Vec<Found>,
}

/// Fetch `src` from `base` and unpack it into `dir` (which must not exist),
/// then find its skills. On any failure `dir` is gone.
pub fn fetch_into(base: &str, src: &SourceRef, dir: &Path) -> Result<Fetched, String> {
    let done = fetch::download(base, src).and_then(|zip| {
        std::fs::create_dir_all(dir)
            .map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
        let unpacked = archive::unpack(&zip, &dir.join("repo"))?;
        let skills = find::find(&dir.join("repo"), src.path.as_deref())?;
        Ok(Fetched {
            commit: unpacked.commit,
            skills,
        })
    });
    if done.is_err() {
        let _ = std::fs::remove_dir_all(dir);
    }
    done
}
