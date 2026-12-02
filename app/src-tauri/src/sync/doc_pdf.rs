//! An Office file's converted PDF (`paths::doc_pdf_rel`), made where it is
//! missing. An import and a sync convert at once; a file that arrives any
//! other way (Finder, a chat agent, the library move) has a row but no PDF.
//! `run_parse` converts it under its `parse::InFlight` claim, and the
//! viewer's `file_view` (`library::files::view`) joins that conversion or
//! starts its own.

use std::path::Path;
use std::sync::OnceLock;
use std::time::Duration;

use tauri::{AppHandle, Emitter};

use crate::library::paths;
use crate::parse::{InFlight, ParseError, CONVERSION_FAILED, NO_LIBREOFFICE};

/// Office bytes and their extension to PDF bytes: `office_to_pdf`, or a
/// stand-in in tests.
pub(crate) type Convert<'a> = dyn Fn(&[u8], &str) -> Result<Vec<u8>, String> + 'a;

/// Told once a missing PDF lands, so a Drive card drawn as a glyph tries its
/// picture again.
pub const READY_EVENT: &str = "doc-pdf-ready";

static APP: OnceLock<AppHandle> = OnceLock::new();

/// Bind once in app setup; the CLI leaves it unbound.
pub fn bind(app: AppHandle) {
    let _ = APP.set(app);
}

/// How often a viewer waiting on someone else's claim looks again: the PDF
/// lands mid-parse, long before that claim is let go.
const JOIN_POLL: Duration = Duration::from_millis(300);

/// True for an Office original on disk whose converted PDF is not.
pub fn needs_conversion(data_dir: &Path, rel: &str) -> bool {
    match paths::doc_pdf_rel(rel) {
        Some(pdf) if pdf != rel => data_dir.join(rel).is_file() && !data_dir.join(pdf).is_file(),
        _ => false,
    }
}

/// A converter's error as the failure it is: `NO_LIBREOFFICE` when there
/// was no LibreOffice to run, else `CONVERSION_FAILED`. Logged with `rel`.
pub(crate) fn conversion_failure(rel: &str, error: &str) -> ParseError {
    elog!("[oculus] convert {rel}: {error}");
    let code = if error == super::NOT_INSTALLED {
        NO_LIBREOFFICE
    } else {
        CONVERSION_FAILED
    };
    ParseError::Document { code: code.into() }
}

/// Convert `rel`'s missing PDF; the caller holds the `InFlight` claim on its
/// `parse_key`. `Ok(false)` when there was nothing to do (not an Office file,
/// or its PDF is there). A failed conversion is [`conversion_failure`], and
/// leaves no PDF behind.
pub(crate) fn convert_missing(
    data_dir: &Path,
    rel: &str,
    convert: &Convert<'_>,
) -> Result<bool, ParseError> {
    let Some(pdf_rel) = paths::doc_pdf_rel(rel).filter(|pdf| pdf != rel) else {
        return Ok(false);
    };
    let pdf = data_dir.join(&pdf_rel);
    if pdf.is_file() {
        return Ok(false);
    }
    let original = data_dir.join(rel);
    let bytes = std::fs::read(&original)
        .map_err(|_| ParseError::Io(format!("not on disk: {}", original.display())))?;
    let ext = super::office_ext_of(rel).ok_or_else(|| ParseError::Document {
        code: CONVERSION_FAILED.into(),
    })?;
    let made = convert(&bytes, ext).map_err(|e| conversion_failure(rel, &e))?;
    write_atomically(&pdf, &made)
        .map_err(|e| ParseError::Io(format!("could not save the converted PDF: {e}")))?;
    elog!("[oculus] convert {rel}: converted PDF written");
    if let Some(app) = APP.get() {
        app.emit(READY_EVENT, serde_json::json!({ "relative_path": rel }))
            .ok();
    }
    Ok(true)
}

/// A dot-named temp beside the PDF, renamed over it: a viewer never opens a
/// half-written PDF, and reconcile never rows the temp.
fn write_atomically(pdf: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let name = pdf.file_name().and_then(|n| n.to_str()).unwrap_or("pdf");
    let temp = pdf.with_file_name(format!(
        ".{name}.{}.tmp",
        crate::runtime::clock::now_nanos()
    ));
    std::fs::write(&temp, bytes)?;
    std::fs::rename(&temp, pdf).inspect_err(|_| {
        let _ = std::fs::remove_file(&temp);
    })
}

/// Make `rel`'s converted PDF if it is missing, for the viewer: returns once
/// it is on disk. A parse holding the file is converting it or already has,
/// so this waits for the PDF or the claim, whichever comes first.
/// `converting` is called once, when there is a conversion to wait for.
pub(crate) fn ensure(
    data_dir: &Path,
    rel: &str,
    convert: &Convert<'_>,
    converting: &dyn Fn(),
) -> Result<(), ParseError> {
    if crate::library::drive::ops::delete::held(&data_dir.join(rel)) {
        return Err(ParseError::Io(format!("{rel} is in the Trash")));
    }
    let key = super::parse_key(data_dir, rel);
    let mut told = false;
    loop {
        if key.is_file() {
            return Ok(());
        }
        if !data_dir.join(rel).is_file() {
            return Err(ParseError::Io(format!("not on disk: {rel}")));
        }
        if !std::mem::replace(&mut told, true) {
            converting();
        }
        if let Ok(_claim) = InFlight::shared().try_claim_all(std::slice::from_ref(&key)) {
            convert_missing(data_dir, rel, convert)?;
            return if key.is_file() {
                Ok(())
            } else {
                Err(ParseError::Io(format!("not on disk: {}", key.display())))
            };
        }
        std::thread::sleep(JOIN_POLL);
    }
}

/// A viewer's refusal as the code it words: `not-found` (the original is
/// gone), a `Document` code (`no-libreoffice`, `office-conversion`, …), else
/// the sentence.
pub(crate) fn refusal(error: &ParseError) -> String {
    match error {
        ParseError::Document { code } => code.clone(),
        ParseError::Io(detail) if detail.starts_with("not on disk") => "not-found".into(),
        other => other.to_string(),
    }
}
