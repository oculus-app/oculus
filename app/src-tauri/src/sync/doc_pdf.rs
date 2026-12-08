//! An Office file's converted PDF (`paths::doc_pdf_rel`), made where it is
//! missing or older than the original. An import converts at once and a sync
//! queues conversion off-thread before returning; a file that arrives any other
//! way (Finder, a chat agent, the library move) has a row but no PDF, and one
//! edited in place keeps its old PDF. `run_parse` converts either under its
//! `parse::InFlight` claim, and the viewer's `file_view` (`library::files::view`)
//! joins that conversion or starts its own. A replaced PDF takes its parse
//! artifacts with it, and `READY_EVENT` says it was replaced, so the frontend
//! parses it again.

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::library::paths;
use crate::parse::{InFlight, ParseError, CONVERSION_FAILED, NO_LIBREOFFICE};

/// Office bytes and their extension to PDF bytes: `office_to_pdf`, or a
/// stand-in in tests.
pub(crate) type Convert<'a> = dyn Fn(&[u8], &str) -> Result<Vec<u8>, String> + 'a;

/// Told once a PDF lands, so a Drive card redraws its picture and, for a
/// replaced PDF, the frontend starts the file's parse and embed over.
pub const READY_EVENT: &str = "doc-pdf-ready";

/// `READY_EVENT`'s payload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct Ready<'a> {
    pub relative_path: &'a str,
    /// The PDF was older than the original and is replaced: its parse
    /// artifacts were purged with it.
    pub replaced: bool,
}

static APP: OnceLock<AppHandle> = OnceLock::new();

static CONVERT_SEQ: AtomicU64 = AtomicU64::new(0);
static CONVERTED_AT: OnceLock<Mutex<HashMap<String, u64>>> = OnceLock::new();

/// Current monotonic counter for on-demand conversions; callers pass this to
/// [`converted_since`] to tell whether a PDF landed after their job queued.
pub(crate) fn conversion_stamp() -> u64 {
    CONVERT_SEQ.load(Ordering::SeqCst)
}

fn record_converted(rel: &str) {
    let seq = CONVERT_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let map = CONVERTED_AT.get_or_init(Default::default);
    map.lock()
        .unwrap_or_else(|p| p.into_inner())
        .insert(rel.to_string(), seq);
}

/// True when `convert_due` wrote a fresh PDF for `rel` after `since`.
pub(crate) fn converted_since(rel: &str, since: u64) -> bool {
    let Some(map) = CONVERTED_AT.get() else {
        return false;
    };
    map.lock()
        .unwrap_or_else(|p| p.into_inner())
        .get(rel)
        .is_some_and(|&seq| seq > since)
}

/// Bind once in app setup; the CLI leaves it unbound.
pub fn bind(app: AppHandle) {
    let _ = APP.set(app);
}

/// How often a viewer waiting on someone else's claim looks again: the PDF
/// lands mid-parse, long before that claim is let go.
const JOIN_POLL: Duration = Duration::from_millis(300);

/// Why an Office original's PDF is to be made.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Due {
    Missing,
    /// The original was modified after its PDF was written.
    Stale,
}

/// The decision on modified times alone: no PDF is `Missing`, one older than
/// the original is `Stale`, one as new or newer is current.
pub(crate) fn due(original: SystemTime, pdf: Option<SystemTime>) -> Option<Due> {
    match pdf {
        None => Some(Due::Missing),
        Some(pdf) if original > pdf => Some(Due::Stale),
        Some(_) => None,
    }
}

/// [`due`] for `rel` on disk: `None` for anything but an Office original on
/// disk, and for a PDF whose modified time cannot be read.
pub(crate) fn conversion_due(data_dir: &Path, rel: &str) -> Option<Due> {
    let pdf_rel = paths::doc_pdf_rel(rel).filter(|pdf| pdf != rel)?;
    let original = std::fs::metadata(data_dir.join(rel))
        .ok()
        .filter(|m| m.is_file())?;
    let pdf = match std::fs::metadata(data_dir.join(pdf_rel)) {
        Ok(meta) if meta.is_file() => Some(meta.modified().ok()?),
        _ => None,
    };
    due(original.modified().ok()?, pdf)
}

/// True for an Office original on disk whose converted PDF is missing or
/// older than it.
pub fn needs_conversion(data_dir: &Path, rel: &str) -> bool {
    conversion_due(data_dir, rel).is_some()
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

/// Convert `rel`'s PDF when it is missing or stale ([`conversion_due`]); the
/// caller holds the `InFlight` claim on its `parse_key`. Returns why it
/// converted, `None` when there was nothing to do. A stale PDF's parse
/// artifacts are purged once the new PDF is in place, so the next parse
/// reads the new pages. A failed conversion is [`conversion_failure`] and
/// changes nothing on disk.
pub(crate) fn convert_due(
    data_dir: &Path,
    rel: &str,
    convert: &Convert<'_>,
) -> Result<Option<Due>, ParseError> {
    let Some(due) = conversion_due(data_dir, rel) else {
        return Ok(None);
    };
    let Some(pdf_rel) = paths::doc_pdf_rel(rel) else {
        return Ok(None);
    };
    let pdf = data_dir.join(&pdf_rel);
    let original = data_dir.join(rel);
    let bytes = std::fs::read(&original)
        .map_err(|_| ParseError::Io(format!("not on disk: {}", original.display())))?;
    let ext = super::office_ext_of(rel).ok_or_else(|| ParseError::Document {
        code: CONVERSION_FAILED.into(),
    })?;
    let course = crate::library::layout::split_course(rel)
        .map(|(code, _)| code)
        .unwrap_or("");
    let made = {
        let _s = crate::sync::trace::span("office_convert", course, rel);
        convert(&bytes, ext)
    }
    .map_err(|e| conversion_failure(rel, &e))?;
    write_atomically(&pdf, &made)
        .map_err(|e| ParseError::Io(format!("could not save the converted PDF: {e}")))?;
    let replaced = due == Due::Stale;
    if replaced {
        paths::purge_parse_artifacts(data_dir, rel);
        elog!("[oculus] convert {rel}: the original changed, converted PDF replaced");
    } else {
        elog!("[oculus] convert {rel}: converted PDF written");
    }
    notify_ready(rel, replaced);
    record_converted(rel);
    Ok(Some(due))
}

/// Tell the frontend a derived PDF landed, so Drive redraws its card and,
/// when `replaced` is true, starts the file's parse and embed over.
pub(crate) fn notify_ready(rel: &str, replaced: bool) {
    if let Some(app) = APP.get() {
        app.emit(
            READY_EVENT,
            Ready {
                relative_path: rel,
                replaced,
            },
        )
        .ok();
    }
}

/// A dot-named temp beside the PDF, renamed over it: a viewer never opens a
/// half-written PDF, and reconcile never rows the temp.
pub(crate) fn write_atomically(pdf: &Path, bytes: &[u8]) -> std::io::Result<()> {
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

/// Make `rel`'s converted PDF if it is missing or stale, for the viewer:
/// returns once a current one is on disk. A parse holding the file is
/// converting it or already has, so this waits for the PDF or the claim,
/// whichever comes first. `converting` is called once, when there is a
/// conversion to wait for.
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
        if key.is_file() && !needs_conversion(data_dir, rel) {
            return Ok(());
        }
        if !data_dir.join(rel).is_file() {
            return Err(ParseError::Io(format!("not on disk: {rel}")));
        }
        if !std::mem::replace(&mut told, true) {
            converting();
        }
        if let Ok(_claim) = InFlight::shared().try_claim_all(std::slice::from_ref(&key)) {
            convert_due(data_dir, rel, convert)?;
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
