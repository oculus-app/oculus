//! LibreOffice for Settings → Parsing and the viewer's "needs LibreOffice"
//! card: where it is, and the managed copy's download (progress as
//! [`PROGRESS_EVENT`]), cancel and removal. Status runs local checks only:
//! `soffice --version`, never a network or billed call.

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use super::find::{self, LibreOffice};
use super::managed::{self, Progress, RELEASE};
use crate::library::paths;
use crate::runtime::stream::CANCELLED;

/// Each payload is [`Event`].
pub const PROGRESS_EVENT: &str = "libreoffice-progress";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    #[serde(flatten)]
    pub libre_office: LibreOffice,
    /// The managed copy's download, while one runs.
    pub downloading: Option<Progress>,
    /// The download's size, for its button; `None` where Oculus does not
    /// download LibreOffice (Windows, Linux).
    pub download_bytes: Option<u64>,
}

/// One progress event. Display only, never persisted.
#[derive(Serialize, Clone)]
struct Event<'a> {
    /// `downloading`, `installing`, `complete`, `cancelled` or `error`.
    phase: &'static str,
    received: u64,
    total: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<&'a str>,
}

pub(super) fn status(data_dir: &std::path::Path) -> Status {
    Status {
        libre_office: find::libreoffice(data_dir),
        downloading: managed::progress(),
        download_bytes: RELEASE.map(|r| r.bytes),
    }
}

/// Which LibreOffice conversions use, and the managed download's state.
#[tauri::command]
pub async fn libreoffice_status() -> Result<Status, String> {
    crate::runtime::blocking::run(|| Ok(status(&paths::data_dir()))).await
}

/// Download, check and unpack the managed copy, or join the download already
/// running. Resolves with the status once it is in place; rejects with the
/// failure's sentence, or `cancelled`.
#[tauri::command]
pub async fn libreoffice_download(app: AppHandle) -> Result<Status, String> {
    crate::runtime::blocking::run(move || {
        let release = RELEASE.ok_or("Oculus downloads LibreOffice on macOS only")?;
        let data_dir = paths::data_dir();
        let emit = |phase, received, total, error: Option<&str>| {
            let event = Event {
                phase,
                received,
                total,
                error,
            };
            app.emit(PROGRESS_EVENT, event).ok();
        };
        let last = std::cell::Cell::new((0, release.bytes));
        let on_progress = |p: Progress| {
            last.set((p.received, p.total));
            let phase = match p.phase {
                managed::Phase::Downloading => "downloading",
                managed::Phase::Installing => "installing",
            };
            emit(phase, p.received, p.total, None);
        };
        let on_end = |result: &Result<(), String>| {
            let (received, total) = last.get();
            match result {
                Ok(()) => emit("complete", total, total, None),
                Err(e) if e == CANCELLED => emit("cancelled", received, total, None),
                Err(e) => emit("error", received, total, Some(e)),
            }
        };
        managed::download(&data_dir, release, &on_progress, &on_end)?;
        Ok(status(&data_dir))
    })
    .await
}

/// Ask the running download to stop; false when none runs. Its
/// `libreoffice_download` rejects with `cancelled` once the partial files
/// are gone.
#[tauri::command]
pub fn libreoffice_cancel() -> bool {
    managed::cancel()
}

/// Delete the managed copy (stopping its download first); an installed
/// LibreOffice is never touched. Resolves with the status after.
#[tauri::command]
pub async fn libreoffice_remove() -> Result<Status, String> {
    crate::runtime::blocking::run(|| {
        let data_dir = paths::data_dir();
        managed::remove(&data_dir)?;
        Ok(status(&data_dir))
    })
    .await
}
