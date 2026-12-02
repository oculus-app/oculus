//! `file_view`: what a viewer needs to open any file by its path, with or
//! without a `files` row. The path is checked first (`guard`); then an Office
//! file gets its PDF (beside it in the library, in the view cache in the
//! agents' workspace), a spreadsheet its text, and a small UTF-8 file is
//! named text. Everything else is left to the frontend's kinds table.
//! See docs/parsing.md, "An Office file without its PDF is converted first".

mod cache;
mod guard;
#[cfg(test)]
mod tests;

pub use cache::is_cached_pdf;
pub use guard::{in_workspace, place_of, resolve, Place};

use std::fs::Metadata;
use std::path::Path;

use serde::Serialize;

use crate::library::drive::listing::modified_ms;
use crate::library::paths;
use crate::parse::ParseError;
use crate::sync::doc_pdf::{self, refusal, Convert};
use guard::NOT_FOUND;

/// The largest file sniffed as text.
const MAX_TEXT_BYTES: u64 = 1024 * 1024;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileView {
    /// Bytes.
    pub size: u64,
    /// Unix milliseconds, as Drive's entries carry it.
    pub modified: Option<u64>,
    pub face: Face,
}

/// What Rust derived for the viewer.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Face {
    /// An Office file's PDF, data-dir-relative, for `pdf_open`.
    Pdf { path: String },
    /// A spreadsheet as its text tables.
    Markdown { text: String },
    /// Small valid UTF-8, read with `read_course_file`.
    Text,
    /// Nothing derived: the frontend's kinds table decides.
    None,
}

/// How an Office file becomes a PDF: `office_to_pdf` and whether LibreOffice
/// is there to run it, or stand-ins in tests.
pub struct Office<'a> {
    pub convert: &'a Convert<'a>,
    pub installed: &'a dyn Fn() -> bool,
}

/// [`FileView`] of `rel`. Refusals are codes: `outside-library`,
/// `not-found`, `no-libreoffice`, `office-conversion`, `sheet-unreadable`,
/// else the sentence. `converting` is called once, when a conversion runs.
pub fn view(
    data_dir: &Path,
    rel: &str,
    office: &Office<'_>,
    converting: &dyn Fn(),
) -> Result<FileView, String> {
    let (path, place) = guard::resolve(data_dir, rel)?;
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err(NOT_FOUND.into());
    }
    let face = face(data_dir, rel, &path, &meta, place, office, converting)?;
    Ok(FileView {
        size: meta.len(),
        modified: modified_ms(&meta),
        face,
    })
}

fn face(
    data_dir: &Path,
    rel: &str,
    path: &Path,
    meta: &Metadata,
    place: Place,
    office: &Office<'_>,
    converting: &dyn Fn(),
) -> Result<Face, String> {
    let refused = |e: ParseError| refusal(&e, (office.installed)());
    if paths::is_office(rel) {
        let pdf = match place {
            Place::Library => {
                doc_pdf::ensure(data_dir, rel, office.convert, converting).map_err(refused)?;
                paths::doc_pdf_rel(rel).ok_or(NOT_FOUND)?
            }
            Place::Workspace => cache::pdf(data_dir, rel, path, meta, office.convert, converting)
                .map_err(refused)?,
        };
        return Ok(Face::Pdf { path: pdf });
    }
    if paths::is_sheet(rel) {
        return sheet_text(data_dir, rel, path, meta, place).map(|text| Face::Markdown { text });
    }
    if !paths::is_pdf(rel) && is_text(path, meta) {
        Ok(Face::Text)
    } else {
        Ok(Face::None)
    }
}

/// A library sheet's `.md` when it is no older than the sheet, else its text
/// built in memory: nothing is written and no row is touched.
fn sheet_text(
    data_dir: &Path,
    rel: &str,
    path: &Path,
    meta: &Metadata,
    place: Place,
) -> Result<String, String> {
    if place == Place::Library {
        if let Some(text) = fresh_md(data_dir, rel, meta) {
            return Ok(text);
        }
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    crate::pages::sheets::text(rel, &bytes)
        .map(|(document, _)| document)
        .map_err(|e| refusal(&e, true))
}

fn fresh_md(data_dir: &Path, rel: &str, source: &Metadata) -> Option<String> {
    let (md, _) = guard::resolve(data_dir, &crate::pages::sheets::md_rel(rel)).ok()?;
    let written = std::fs::metadata(&md).ok()?.modified().ok()?;
    if written < source.modified().ok()? {
        return None;
    }
    std::fs::read_to_string(&md).ok()
}

/// At most `MAX_TEXT_BYTES` of valid UTF-8 with no NUL.
fn is_text(path: &Path, meta: &Metadata) -> bool {
    meta.len() <= MAX_TEXT_BYTES
        && std::fs::read(path)
            .is_ok_and(|bytes| !bytes.contains(&0) && std::str::from_utf8(&bytes).is_ok())
}

/// The view of a file by its data-dir-relative path; `converting` hears
/// `"converting"` once, when an Office conversion runs.
#[tauri::command]
pub async fn file_view(
    relative_path: String,
    converting: tauri::ipc::Channel<&'static str>,
) -> Result<FileView, String> {
    let data_dir = paths::data_dir();
    crate::runtime::blocking::run(move || {
        let told = || {
            converting.send("converting").ok();
        };
        let office = Office {
            convert: &crate::sync::office_to_pdf,
            installed: &crate::sync::libreoffice_installed,
        };
        view(&data_dir, &relative_path, &office, &told)
    })
    .await
}
