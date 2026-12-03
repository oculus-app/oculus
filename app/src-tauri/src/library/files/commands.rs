use std::path::{Path, PathBuf};

use crate::library::files::view::{in_view_cache, NOT_FOUND, OUTSIDE};
use crate::library::layout::{self, DerivedKind, Zone};
use crate::library::paths::slash_path;
use crate::runtime::platform::canonicalize;

/// Where a text read may reach, by a data-dir-relative path's spelling. The
/// path is model output (a chat cites it, `/preview?path=` opens it), so the
/// state folder is refused but for what a reader needs:
///
/// | path                                              | allowed |
/// |---------------------------------------------------|---------|
/// | the library (`layout::in_library`)                | yes     |
/// | the agents' workspace (`agents::agents_rel`)      | yes     |
/// | a home's derived folder (parse records)           | yes     |
/// | the view cache (`view::in_view_cache`)            | yes     |
/// | the rest of the state folder or a subject's `.oculus/` | no |
/// | anything `Outside` (absolute, `..`, a backslash)  | no      |
pub(super) fn readable(rel: &str) -> bool {
    match layout::zone_of(rel) {
        Zone::Outside => false,
        Zone::Synced | Zone::Own if layout::in_library(rel) => true,
        _ => under(rel, &crate::agents::agents_rel()) || in_derived(rel) || in_view_cache(rel),
    }
}

/// True for a file under `dir`: `dir/` and at least one more name.
fn under(rel: &str, dir: &str) -> bool {
    rel.strip_prefix(dir)
        .and_then(|r| r.strip_prefix('/'))
        .is_some_and(|r| !r.is_empty())
}

/// Under the derived folder of the home `rel` is in (its subject's, or the
/// data dir's for a top-level file), where `layout::derived` keeps a PDF's
/// parse record and page vectors.
fn in_derived(rel: &str) -> bool {
    let home = layout::split_course(rel)
        .map(|(code, _)| format!("{}/{code}", layout::COURSES_DIR))
        .unwrap_or_default();
    let probe = layout::derived_rel(&layout::child_rel(&home, "_.pdf"), DerivedKind::Pages);
    let root = probe.rsplit_once('/').map_or("", |(dir, _)| dir);
    // A layout that keeps the record beside the PDF has no derived folder.
    root != home && under(rel, root)
}

/// The file `rel` names on disk, for a text read: refused with `OUTSIDE`
/// when its spelling or its resolved path is not [`readable`]; a missing
/// file is `NOT_FOUND`.
pub(super) fn reachable(data_dir: &Path, rel: &str) -> Result<PathBuf, String> {
    if !readable(rel) {
        return Err(OUTSIDE.into());
    }
    let root = canonicalize(data_dir).map_err(|e| e.to_string())?;
    let path = match canonicalize(root.join(rel)) {
        Ok(path) => path,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(NOT_FOUND.into()),
        Err(e) => return Err(e.to_string()),
    };
    let real = path.strip_prefix(&root).map_err(|_| OUTSIDE)?;
    if !readable(&slash_path(real)) {
        return Err(OUTSIDE.into());
    }
    Ok(path)
}

/// A text file by its data-dir-relative path, under [`reachable`]'s rule.
#[tauri::command]
pub async fn read_course_file(relative_path: String) -> Result<String, String> {
    crate::runtime::blocking::run(move || {
        let path = reachable(&crate::library::paths::data_dir(), &relative_path)?;
        std::fs::read_to_string(path).map_err(|e| e.to_string())
    })
    .await
}

pub(super) fn file_has_content(root: &Path, relative_path: &str) -> Result<bool, String> {
    let path = match reachable(root, relative_path) {
        Ok(path) => path,
        Err(e) if e == NOT_FOUND => return Ok(false),
        Err(e) => return Err(e),
    };
    let metadata = std::fs::metadata(path).map_err(|error| error.to_string())?;
    Ok(metadata.is_file() && metadata.len() > 0)
}

/// Check a parsed sibling's presence without transferring its markdown.
#[tauri::command]
pub async fn course_file_has_content(relative_path: String) -> Result<bool, String> {
    crate::runtime::blocking::run(move || {
        file_has_content(&crate::library::paths::data_dir(), &relative_path)
    })
    .await
}

/// Derive parse status from disk for a set of PDF-backed relative paths
/// (PDFs, plus Office files parsed via their derived sibling PDF).
/// Returns (relative_path, status); paths with no parse output are omitted.
#[tauri::command]
pub async fn scan_parsed_files(
    relative_paths: Vec<String>,
) -> Result<Vec<(String, String)>, String> {
    crate::runtime::blocking::run(move || {
        let base = crate::library::paths::data_dir();
        Ok(relative_paths
            .into_iter()
            .filter_map(|rel| {
                let pdf_rel = crate::library::paths::doc_pdf_rel(&rel)?;
                crate::parse::parse_mode(&base.join(&pdf_rel)).map(|mode| (rel, mode.to_string()))
            })
            .collect())
    })
    .await
}
