//! Leaving Oculus for a file it has no viewer for: the name of the app the
//! system would open it with (`default_app`, asked once by the file's page),
//! and opening it there (`open_outside`, that page's button and nothing
//! else). The path is model output, so both check it as `file_view` does:
//! the library and the agents' `outputs/` and `attachments/`, judged again
//! once links are resolved. See docs/viewers.md.

#[cfg(target_os = "macos")]
mod macos;
#[cfg(test)]
mod tests;

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::library::files::view::{resolve, Place, OUTSIDE};

const NOT_FOUND: &str = "not-found";

/// The app the system would open a file with.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DefaultApp {
    /// Its display name: "Keynote", "Microsoft PowerPoint".
    pub name: String,
}

/// The file `rel` names, if `file_view` would open it (`files::view::resolve`:
/// allowed by spelling and by its resolved path), and a file. Refused with
/// `outside-library`, as is the view cache, which is the viewers' own; a
/// missing file or a folder is `not-found`.
fn target(data_dir: &Path, rel: &str) -> Result<PathBuf, String> {
    let (path, place) = resolve(data_dir, rel)?;
    if place == Place::Cache {
        return Err(OUTSIDE.into());
    }
    if !path.is_file() {
        return Err(NOT_FOUND.into());
    }
    Ok(path)
}

/// [`default_app`] for `data_dir`: `None` when no app is registered for the
/// file, and always on Windows and Linux, which the page words as "Open
/// outside Oculus".
fn default_app_in(data_dir: &Path, rel: &str) -> Result<Option<DefaultApp>, String> {
    let path = target(data_dir, rel)?;
    Ok(app_for(&path).map(|name| DefaultApp { name }))
}

#[cfg(target_os = "macos")]
fn app_for(path: &Path) -> Option<String> {
    macos::app_for(path)
}

/// Windows would ask `AssocQueryStringW` for the association's friendly name,
/// which needs the `windows` crate this build does not carry.
#[cfg(not(target_os = "macos"))]
fn app_for(_path: &Path) -> Option<String> {
    None
}

/// The name of the app the system would open `relative_path` with, or none.
#[tauri::command]
pub async fn default_app(relative_path: String) -> Result<Option<DefaultApp>, String> {
    let data_dir = crate::library::paths::data_dir();
    crate::runtime::blocking::run(move || default_app_in(&data_dir, &relative_path)).await
}

/// Open `relative_path` in the app the system would use: the no-viewer
/// page's button, the one way a library file leaves the app on a click.
#[tauri::command]
pub async fn open_outside(relative_path: String) -> Result<(), String> {
    let data_dir = crate::library::paths::data_dir();
    crate::runtime::blocking::run(move || {
        let path = target(&data_dir, &relative_path)?;
        tauri_plugin_opener::open_path(path, None::<&str>).map_err(|e| e.to_string())
    })
    .await
}
