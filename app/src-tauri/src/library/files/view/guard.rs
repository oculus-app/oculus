//! Which files a viewer may open. The path is model output (a chat cites
//! it), so it is checked by its spelling, then again once the disk has
//! resolved its links: the library, the agents' workspace's `outputs/` and
//! `attachments/`, and what the viewers wrote into the view cache (an
//! archive's entry, an Office file's PDF), nothing else of the state folder.

use std::path::{Path, PathBuf};

use crate::agents::{agents_rel, ATTACHMENTS_DIR, OUTPUTS_DIR};
use crate::library::layout::{self, Zone};
use crate::library::paths::{slash_path, view_cache_rel};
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
    /// A file the viewers wrote into the view cache: read-only, never handed
    /// to another app (`open_outside` refuses it).
    Cache,
}

/// Where `rel` (data-dir-relative) is by its spelling, or `None`: outside
/// the data dir, the state folder but the workspace's two folders and the
/// view cache, and a subject's hidden `.oculus/` (whose memories link leads
/// to the agent's own).
pub fn place_of(rel: &str) -> Option<Place> {
    match layout::zone_of(rel) {
        Zone::Outside => None,
        _ if in_workspace(rel) => Some(Place::Workspace),
        _ if in_view_cache(rel) => Some(Place::Cache),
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
    let (folder, rest) = inner.split_once('/').unwrap_or((inner, ""));
    [OUTPUTS_DIR, ATTACHMENTS_DIR].contains(&folder) && plain(rest)
}

/// A file under the view cache, by spelling: plain segments, no dot-name (a
/// write in progress). The one rule every reader of the cache applies: this
/// guard, `pdf_view`, the media server and the asset protocol's scope.
pub fn in_view_cache(rel: &str) -> bool {
    rel.strip_prefix(view_cache_rel().as_str())
        .and_then(|r| r.strip_prefix('/'))
        .is_some_and(plain)
}

/// One or more `/`-separated names, none empty, a dot-name, or one that
/// could name a drive, a stream or another separator.
fn plain(inner: &str) -> bool {
    !inner.is_empty()
        && inner
            .split('/')
            .all(|p| !p.is_empty() && !p.starts_with('.') && !p.contains(['\\', '\0', ':']))
}

/// The file `rel` names on disk and its place. Refused with [`OUTSIDE`]
/// when its spelling or its resolved path is not a [`place_of`], and a view
/// cache path when any link is on its way there or it is not a regular file;
/// a missing file is [`NOT_FOUND`].
pub fn resolve(data_dir: &Path, rel: &str) -> Result<(PathBuf, Place), String> {
    let place = place_of(rel).ok_or(OUTSIDE)?;
    let root = canonicalize(data_dir).map_err(|e| e.to_string())?;
    let path = match canonicalize(root.join(rel)) {
        Ok(path) => path,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(NOT_FOUND.into()),
        Err(e) => return Err(e.to_string()),
    };
    let real = path.strip_prefix(&root).map_err(|_| OUTSIDE)?;
    let real_place = place_of(&slash_path(real)).ok_or(OUTSIDE)?;
    if place == Place::Cache {
        if real_place != Place::Cache || through_link(&root, rel) {
            return Err(OUTSIDE.into());
        }
        if !path.is_file() {
            return Err(NOT_FOUND.into());
        }
    }
    Ok((path, place))
}

/// A view cache file on disk, by [`resolve`]'s rule; anything else is
/// [`OUTSIDE`].
pub fn cache_file(data_dir: &Path, rel: &str) -> Result<PathBuf, String> {
    if !in_view_cache(rel) {
        return Err(OUTSIDE.into());
    }
    resolve(data_dir, rel).map(|(path, _)| path)
}

/// True when some segment of `rel` below `root` is a symbolic link.
pub fn through_link(root: &Path, rel: &str) -> bool {
    let mut walked = root.to_path_buf();
    rel.split('/').any(|part| {
        walked.push(part);
        std::fs::symlink_metadata(&walked).is_ok_and(|m| m.file_type().is_symlink())
    })
}
