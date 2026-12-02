//! Which files a viewer may open. The path is model output (a chat cites
//! it), so it is checked by its spelling, then again once the disk has
//! resolved its links: the library, and the agents' workspace's `outputs/`
//! and `attachments/`, nothing else of the state folder.

use std::path::{Path, PathBuf};

use crate::agents::{agents_rel, ATTACHMENTS_DIR, OUTPUTS_DIR};
use crate::library::layout::{self, Zone};
use crate::library::paths::slash_path;
use crate::runtime::platform::canonicalize;

/// Anything a viewer may not open, however it is spelled.
pub const OUTSIDE: &str = "outside-library";
/// Allowed, but nothing is there.
pub const NOT_FOUND: &str = "not-found";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Place {
    /// A subject's files, or the student's own at the data dir's top level.
    Library,
    /// What an agent made for the student, or what they attached.
    Workspace,
}

/// Where `rel` (data-dir-relative) is by its spelling, or `None`: outside
/// the data dir, the state folder but the workspace's two folders, and a
/// subject's hidden `.oculus/` (whose memories link leads to the agent's own).
pub fn place_of(rel: &str) -> Option<Place> {
    match layout::zone_of(rel) {
        Zone::Outside => None,
        _ if in_workspace(rel) => Some(Place::Workspace),
        Zone::Synced | Zone::Own if layout::in_library(rel) => Some(Place::Library),
        _ => None,
    }
}

/// A file under the workspace's `outputs/` or `attachments/`, by spelling:
/// plain segments, no dot-name (a CLI's own folder) below them.
pub fn in_workspace(rel: &str) -> bool {
    let Some(inner) = rel
        .strip_prefix(agents_rel().as_str())
        .and_then(|r| r.strip_prefix('/'))
    else {
        return false;
    };
    let mut parts = inner.split('/');
    let folder = parts.next().unwrap_or_default();
    let rest: Vec<&str> = parts.collect();
    [OUTPUTS_DIR, ATTACHMENTS_DIR].contains(&folder)
        && !rest.is_empty()
        && rest
            .iter()
            .all(|p| !p.is_empty() && !p.starts_with('.') && !p.contains(['\\', '\0', ':']))
}

/// The file `rel` names on disk and its place. Refused with [`OUTSIDE`]
/// when its spelling or its resolved path is not a [`place_of`]; a missing
/// file is [`NOT_FOUND`].
pub fn resolve(data_dir: &Path, rel: &str) -> Result<(PathBuf, Place), String> {
    let place = place_of(rel).ok_or(OUTSIDE)?;
    let root = canonicalize(data_dir).map_err(|e| e.to_string())?;
    let path = match canonicalize(root.join(rel)) {
        Ok(path) => path,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(NOT_FOUND.into()),
        Err(e) => return Err(e.to_string()),
    };
    let real = path.strip_prefix(&root).map_err(|_| OUTSIDE)?;
    place_of(&slash_path(real)).ok_or(OUTSIDE)?;
    Ok((path, place))
}
