use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime};

use super::doc_pdf::{
    conversion_due, convert_due, due, ensure, needs_conversion, refusal, Due, Ready,
};
use super::parse::run_parse;
use crate::parse::{self, InFlight, ParseError, CONVERSION_FAILED, NO_LIBREOFFICE};
use crate::test_support::Scratch;

const PDF: &[u8] = b"%PDF-1.4 converted";

fn library(name: &str) -> Scratch {
    let lib = Scratch::new(&format!("doc-pdf-{name}"));
    fs::write(lib.join("notes.docx"), b"docx bytes").unwrap();
    lib
}

fn is_conversion_failure(error: &ParseError) -> bool {
    matches!(error, ParseError::Document { code } if code == CONVERSION_FAILED)
}

/// Nothing but the PDF itself lands beside the original.
fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

#[test]
fn only_an_office_original_without_its_pdf_needs_converting() {
    let lib = library("needs");
    assert!(needs_conversion(&lib, "notes.docx"));
    fs::write(lib.join("notes.docx.pdf"), PDF).unwrap();
    assert!(!needs_conversion(&lib, "notes.docx"));
    // A PDF is its own; a missing original has nothing to convert.
    fs::write(lib.join("plain.pdf"), PDF).unwrap();
    assert!(!needs_conversion(&lib, "plain.pdf"));
    assert!(!needs_conversion(&lib, "gone.pptx"));
    assert!(!needs_conversion(&lib, "marks.xlsx"));
}

#[test]
fn a_missing_pdf_is_converted_from_the_original_and_lands_whole() {
    let lib = library("convert");
    let calls = AtomicUsize::new(0);
    let convert = |bytes: &[u8], ext: &str| {
        calls.fetch_add(1, Ordering::SeqCst);
        assert_eq!((bytes, ext), (&b"docx bytes"[..], "docx"));
        Ok(PDF.to_vec())
    };
    assert_eq!(
        convert_due(&lib, "notes.docx", &convert).unwrap(),
        Some(Due::Missing)
    );
    assert_eq!(fs::read(lib.join("notes.docx.pdf")).unwrap(), PDF);
    assert_eq!(names(&lib), ["notes.docx", "notes.docx.pdf"]);
    // There now, so nothing runs again.
    assert_eq!(convert_due(&lib, "notes.docx", &convert).unwrap(), None);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

#[test]
fn a_failed_conversion_is_the_conversion_failure_and_leaves_no_pdf() {
    let lib = library("fails");
    let convert = |_: &[u8], _: &str| Err("soffice exited with 1".to_string());
    let error = convert_due(&lib, "notes.docx", &convert).unwrap_err();
    assert!(is_conversion_failure(&error), "{error:?}");
    assert_eq!(names(&lib), ["notes.docx"]);
}

#[test]
fn the_viewer_takes_a_pdf_already_there_without_converting() {
    let lib = library("present");
    fs::write(lib.join("notes.docx.pdf"), PDF).unwrap();
    let convert = |_: &[u8], _: &str| -> Result<Vec<u8>, String> { panic!("converted again") };
    ensure(&lib, "notes.docx", &convert, &|| {
        panic!("said it was converting")
    })
    .unwrap();
}

/// A parse holding the file converts it; the viewer waits for the PDF, not
/// for the parse to let go.
#[test]
fn the_viewer_joins_a_conversion_a_parse_is_running() {
    let lib = library("join");
    let key = super::parse_key(&lib, "notes.docx");
    let claim = InFlight::shared().claim(&key);
    let viewer = {
        let dir = lib.to_path_buf();
        std::thread::spawn(move || {
            let convert =
                |_: &[u8], _: &str| -> Result<Vec<u8>, String> { panic!("converted twice") };
            ensure(&dir, "notes.docx", &convert, &|| {})
        })
    };
    std::thread::sleep(std::time::Duration::from_millis(100));
    fs::write(&key, PDF).unwrap();
    viewer.join().unwrap().unwrap();
    drop(claim);
}

#[test]
fn the_viewer_converts_when_nothing_else_is() {
    let lib = library("viewer");
    let told = AtomicUsize::new(0);
    let converting = || {
        told.fetch_add(1, Ordering::SeqCst);
    };
    ensure(
        &lib,
        "notes.docx",
        &|_: &[u8], _: &str| Ok(PDF.to_vec()),
        &converting,
    )
    .unwrap();
    assert_eq!(fs::read(lib.join("notes.docx.pdf")).unwrap(), PDF);
    assert_eq!(told.load(Ordering::SeqCst), 1);
    let missing = ensure(
        &lib,
        "gone.docx",
        &|_: &[u8], _: &str| Ok(PDF.to_vec()),
        &converting,
    );
    assert_eq!(refusal(&missing.unwrap_err()), "not-found");
}

#[test]
fn a_parse_converts_a_missing_pdf_before_anything_else() {
    let lib = library("parse");
    let pdf = lib.join("notes.docx.pdf");
    // A record that outlived its PDF stands: the parse is not repeated.
    let pages = parse::pages_path(&pdf);
    fs::create_dir_all(pages.parent().unwrap()).unwrap();
    fs::write(
        &pages,
        r#"{"pdf":"notes.docx.pdf","mode":"quality","parser_version":3,"page_count":1,"pages":[{"page_no":1,"markdown":"hi"}]}"#,
    )
    .unwrap();
    let convert = |_: &[u8], _: &str| Ok(PDF.to_vec());
    let summary = run_parse(&lib, "notes.docx", -1, false, &|_| {}, &convert).unwrap();
    assert!(summary.skipped);
    assert_eq!(fs::read(&pdf).unwrap(), PDF);
}

#[test]
fn a_parse_whose_conversion_fails_ends_as_the_conversion_failure() {
    let lib = library("parse-fails");
    let convert = |_: &[u8], _: &str| Err("soffice exited with 1".to_string());
    let error = run_parse(&lib, "notes.docx", -1, false, &|_| {}, &convert).unwrap_err();
    assert!(is_conversion_failure(&error), "{error:?}");
    assert!(!lib.join("notes.docx.pdf").exists());
}

/// No LibreOffice is its own failure, with its own kind, not a parse error.
#[test]
fn a_parse_with_no_libreoffice_says_so() {
    let lib = library("parse-no-libreoffice");
    let convert = |_: &[u8], _: &str| Err(super::NOT_INSTALLED.to_string());
    let error = run_parse(&lib, "notes.docx", -1, false, &|_| {}, &convert).unwrap_err();
    assert!(
        matches!(&error, ParseError::Document { code } if code == NO_LIBREOFFICE),
        "{error:?}"
    );
    assert_eq!(error.kind(), "no_libreoffice");
    assert!(error.to_string().contains("needs LibreOffice"));
    assert!(!lib.join("notes.docx.pdf").exists());
}

#[test]
fn a_skipped_file_is_not_converted_by_its_parse() {
    let lib = library("skipped");
    let key = super::parse_key(&lib, "notes.docx");
    parse::Skips::shared().mark(&key);
    let convert = |_: &[u8], _: &str| -> Result<Vec<u8>, String> { panic!("converted a skip") };
    let error = run_parse(&lib, "notes.docx", -1, false, &|_| {}, &convert).unwrap_err();
    parse::Skips::shared().clear(&key);
    assert!(matches!(error, ParseError::Cancelled), "{error:?}");
    assert!(!key.exists());
}

#[test]
fn the_viewer_is_told_which_conversion_failure_it_was() {
    let failed = ParseError::Document {
        code: CONVERSION_FAILED.into(),
    };
    assert_eq!(refusal(&failed), CONVERSION_FAILED);
    let missing = ParseError::Document {
        code: NO_LIBREOFFICE.into(),
    };
    assert_eq!(refusal(&missing), "no-libreoffice");
}

fn set_modified(path: &Path, at: SystemTime) {
    fs::File::options()
        .write(true)
        .open(path)
        .unwrap()
        .set_modified(at)
        .unwrap();
}

/// A subject's Office file, so its parse record's place is the same read by
/// absolute path (`parse::pages_path`) or by relative path (the purge).
const EDITED: &str = "courses/X/Notes/notes.docx";

/// [`EDITED`] with a converted PDF written a minute before it was last saved,
/// and a parse record of that PDF.
fn edited(name: &str) -> Scratch {
    let lib = Scratch::new(&format!("doc-pdf-{name}"));
    crate::test_support::write_creating(lib.join(EDITED), "docx bytes");
    let pdf = super::parse_key(&lib, EDITED);
    fs::write(&pdf, b"%PDF-1.4 old").unwrap();
    let saved = fs::metadata(lib.join(EDITED)).unwrap().modified().unwrap();
    set_modified(&pdf, saved - Duration::from_secs(60));
    let pages = parse::pages_path(&pdf);
    fs::create_dir_all(pages.parent().unwrap()).unwrap();
    fs::write(
        &pages,
        r#"{"pdf":"notes.docx.pdf","mode":"quality","parser_version":3,"page_count":1,"pages":[{"page_no":1,"markdown":"old"}]}"#,
    )
    .unwrap();
    lib
}

#[test]
fn a_pdf_is_missing_stale_or_current_by_modified_time() {
    let saved = SystemTime::UNIX_EPOCH + Duration::from_secs(1_800_000_000);
    let second = Duration::from_secs(1);
    assert_eq!(due(saved, None), Some(Due::Missing));
    assert_eq!(due(saved, Some(saved - second)), Some(Due::Stale));
    assert_eq!(due(saved, Some(saved)), None);
    assert_eq!(due(saved, Some(saved + second)), None);
}

#[test]
fn an_original_saved_after_its_pdf_needs_converting_again() {
    let lib = library("stale");
    let (original, pdf) = (lib.join("notes.docx"), lib.join("notes.docx.pdf"));
    fs::write(&pdf, PDF).unwrap();
    let saved = SystemTime::now();
    set_modified(&original, saved);
    set_modified(&pdf, saved - Duration::from_secs(1));
    assert_eq!(conversion_due(&lib, "notes.docx"), Some(Due::Stale));
    assert!(needs_conversion(&lib, "notes.docx"));
    set_modified(&pdf, saved);
    assert_eq!(conversion_due(&lib, "notes.docx"), None);
    set_modified(&pdf, saved + Duration::from_secs(1));
    assert_eq!(conversion_due(&lib, "notes.docx"), None);
}

#[test]
fn a_stale_pdf_is_replaced_whole_and_its_parse_record_goes() {
    let lib = edited("replace");
    let calls = AtomicUsize::new(0);
    let convert = |_: &[u8], _: &str| {
        calls.fetch_add(1, Ordering::SeqCst);
        Ok(PDF.to_vec())
    };
    assert_eq!(
        convert_due(&lib, EDITED, &convert).unwrap(),
        Some(Due::Stale)
    );
    let pdf = super::parse_key(&lib, EDITED);
    assert_eq!(fs::read(&pdf).unwrap(), PDF);
    assert!(!parse::pages_path(&pdf).exists());
    assert!(!names(pdf.parent().unwrap())
        .iter()
        .any(|n| n.ends_with(".tmp")));
    // Newer than the original now, so nothing runs again.
    assert_eq!(convert_due(&lib, EDITED, &convert).unwrap(), None);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

/// A failed reconversion is the failure, and the old PDF and its record
/// stay as they were: nothing on disk changes.
#[test]
fn a_failed_reconversion_keeps_the_old_pdf_and_its_record() {
    let lib = edited("replace-fails");
    let convert = |_: &[u8], _: &str| Err("soffice exited with 1".to_string());
    let error = convert_due(&lib, EDITED, &convert).unwrap_err();
    assert!(is_conversion_failure(&error), "{error:?}");
    let pdf = super::parse_key(&lib, EDITED);
    assert_eq!(fs::read(&pdf).unwrap(), b"%PDF-1.4 old");
    assert!(parse::pages_path(&pdf).is_file());
}

#[test]
fn the_viewer_converts_a_stale_pdf_again() {
    let lib = edited("viewer-stale");
    let (calls, told) = (AtomicUsize::new(0), AtomicUsize::new(0));
    let convert = |_: &[u8], _: &str| {
        calls.fetch_add(1, Ordering::SeqCst);
        Ok(PDF.to_vec())
    };
    let converting = || {
        told.fetch_add(1, Ordering::SeqCst);
    };
    for _ in 0..2 {
        ensure(&lib, EDITED, &convert, &converting).unwrap();
    }
    assert_eq!(fs::read(super::parse_key(&lib, EDITED)).unwrap(), PDF);
    assert_eq!(
        (calls.load(Ordering::SeqCst), told.load(Ordering::SeqCst)),
        (1, 1)
    );
}

/// The parse of an edited file converts it again and, its old record gone,
/// goes on to parse rather than taking the already-parsed path. A skip
/// pressed during the conversion stops it before the engine, which a test
/// has none of.
#[test]
fn a_parse_converts_a_stale_pdf_and_parses_it_again() {
    let lib = edited("parse-stale");
    let key = super::parse_key(&lib, EDITED);
    let convert = |_: &[u8], _: &str| {
        parse::Skips::shared().mark(&key);
        Ok(PDF.to_vec())
    };
    let outcome = run_parse(&lib, EDITED, -1, false, &|_| {}, &convert);
    parse::Skips::shared().clear(&key);
    assert!(matches!(outcome, Err(ParseError::Cancelled)), "{outcome:?}");
    assert_eq!(fs::read(&key).unwrap(), PDF);
    assert!(!parse::pages_path(&key).exists());
}

/// The frontend parses a file again on `doc-pdf-ready` with `replaced`.
#[test]
fn the_ready_event_says_when_a_pdf_was_replaced() {
    let ready = |replaced| {
        serde_json::to_value(Ready {
            relative_path: "notes.docx",
            replaced,
        })
        .unwrap()
    };
    assert_eq!(
        ready(true),
        serde_json::json!({ "relative_path": "notes.docx", "replaced": true })
    );
    assert_eq!(ready(false)["replaced"], false);
}
