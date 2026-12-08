//! File-type rules, and Office documents converted to PDF with LibreOffice:
//! finding it (`find`), the copy Oculus downloads and manages (`managed`),
//! the conversion itself, one run at a time (`convert`), and the commands
//! Settings and the viewer's card call (`commands`). See docs/parsing.md,
//! "Office documents and LibreOffice".

pub mod commands;
mod convert;
mod find;
mod managed;
#[cfg(test)]
mod tests;

pub(crate) use convert::{office_files_to_pdf, office_to_pdf, NOT_INSTALLED};
pub use find::LibreOffice;

use crate::library::paths;
use crate::sync::{OFFICE_TYPES, SHEET_TYPES, VIDEO_EXTS};

pub(super) fn office_ext(ct: &str) -> Option<&'static str> {
    OFFICE_TYPES.iter().find(|(k, _)| *k == ct).map(|(_, v)| *v)
}

/// The only case where the filename decides the type.
pub(super) fn is_generic_binary(ct: &str) -> bool {
    matches!(ct, "" | "application/octet-stream" | "binary/octet-stream")
}

/// Videos are listed in modules and downloaded only on request, by type or,
/// for an untyped upload, by extension.
pub(super) fn is_video(ct: &str, name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    ct.starts_with("video/")
        || (is_generic_binary(ct) && VIDEO_EXTS.iter().any(|e| lower.ends_with(&format!(".{e}"))))
}

/// A spreadsheet type (or an untyped upload) with a spreadsheet's name: every
/// later gate goes by the extension, and Windows browsers label a `.csv` as
/// `application/vnd.ms-excel`.
pub(super) fn is_sheet_type(ct: &str, name: &str) -> bool {
    (SHEET_TYPES.contains(&ct) || is_generic_binary(ct)) && paths::is_sheet(name)
}

/// A `.csv` under any type Canvas labels one with. It is converted like a
/// spreadsheet (`crate::pages::sheets`), so search finds it too.
pub(super) fn is_csv_type(ct: &str, name: &str) -> bool {
    let typed = matches!(
        ct,
        "text/csv"
            | "application/csv"
            | "text/comma-separated-values"
            | "text/plain"
            | "application/vnd.ms-excel"
    );
    (typed || is_generic_binary(ct)) && name.to_ascii_lowercase().ends_with(".csv")
}

/// The converter extension an Office file's name claims (`paths::OFFICE_EXTS`),
/// if any.
pub(crate) fn office_ext_of(name: &str) -> Option<&'static str> {
    let lower = name.to_ascii_lowercase();
    paths::OFFICE_EXTS
        .iter()
        .find(|e| lower.ends_with(*e))
        .map(|e| e.trim_start_matches('.'))
}
