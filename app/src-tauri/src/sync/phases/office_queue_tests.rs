//! The Office queue as a sync feeds it. Files download on the course's
//! thread here (`with_download_workers(0)`) where a test needs them queued in
//! the order they were found.

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::ThreadId;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::parse::{self, ParseError, CONVERSION_FAILED, NO_LIBREOFFICE};
use crate::sync::trace::Trace;
use crate::sync::{Engine, FileEvent, Reporter, Subject, SyncOptions, NOT_INSTALLED};
use crate::test_support::{FakeKeyd, Scratch};

const DOCX_CT: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PPTX_CT: &str = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

type Remote = (i64, &'static str, &'static str, &'static [u8]);
type Gate = Arc<(Mutex<bool>, Condvar)>;

fn answer(status: u16, headers: &[(&str, &str)], body: &[u8]) -> (Value, Vec<u8>) {
    let headers: Vec<[&str; 2]> = headers.iter().map(|(k, v)| [*k, *v]).collect();
    (json!({"status": status, "headers": headers}), body.to_vec())
}

/// A rejected answer with the sign-in an internal keyd refused beside it; a
/// published build never reads `signin` and sees a plain rejection.
fn refused(status: u16) -> (Value, Vec<u8>) {
    let (mut header, body) = answer(status, &[], b"{}");
    header["signin"] = json!({"result": "error", "code": "paused", "detail": "bad password"});
    (header, body)
}

#[derive(Default)]
struct SpyState {
    files: Mutex<Vec<FileEvent>>,
    logs: Mutex<Vec<(String, String, String)>>,
    expired: Mutex<Vec<String>>,
    cancel: AtomicBool,
    on_expired: Mutex<Option<Gate>>,
}

struct Spy(Arc<SpyState>);

impl Reporter for Spy {
    fn file(&self, f: &FileEvent) {
        self.0.files.lock().unwrap().push(f.clone());
    }
    fn log(&self, level: &str, course: &str, message: &str) {
        self.0
            .logs
            .lock()
            .unwrap()
            .push((level.into(), course.into(), message.into()));
    }
    fn cancelled(&self) -> bool {
        self.0.cancel.load(Ordering::SeqCst)
    }
    fn canvas_expired(&self, message: &str) {
        self.0.expired.lock().unwrap().push(message.into());
        if let Some(gate) = self.0.on_expired.lock().unwrap().as_ref() {
            let (lock, cv) = &**gate;
            *lock.lock().unwrap() = true;
            cv.notify_all();
        }
    }
}

fn modules_only() -> SyncOptions {
    SyncOptions {
        announcements: false,
        assignments: false,
        modules: true,
        ed: false,
        ed_lessons: false,
    }
}

fn subject() -> Subject {
    Subject {
        id: 1,
        code: "SUBJ".into(),
    }
}

fn setup_data_dir(name: &str) -> Scratch {
    let dir = Scratch::new(name);
    crate::sources::institution::save(&dir, &crate::sources::institution::unimelb()).unwrap();
    dir
}

fn file_info((id, name, ct, bytes): Remote) -> Value {
    json!({
        "id": id,
        "filename": name,
        "display_name": name,
        "content-type": ct,
        "size": bytes.len(),
        "modified_at": format!("2026-10-01T00:00:{:02}Z", id % 60),
    })
}

fn serve_course(
    files: &[Remote],
    header: &Value,
    timestamps: Option<&Mutex<Vec<(String, Instant)>>>,
) -> (Value, Vec<u8>) {
    if header["op"] != "forward" {
        return (
            json!({"canvas": true, "sso": false, "ed": false, "authenticated": true, "signed_out": false}),
            vec![],
        );
    }
    let path = header["path"].as_str().unwrap_or("");
    if let Some(ts) = timestamps {
        ts.lock().unwrap().push((path.to_string(), Instant::now()));
    }
    let find = |id: &str| files.iter().copied().find(|f| f.0.to_string() == id);
    let body: Value = if path.starts_with("/api/v1/courses/1?") {
        json!({"name": "Subject"})
    } else if path.starts_with("/api/v1/courses/1/modules?") {
        let items: Vec<Value> = files
            .iter()
            .map(|(id, name, ..)| json!({"type": "File", "content_id": id, "title": name}))
            .collect();
        json!([{"name": "Week 1", "position": 1, "items": items}])
    } else if path.starts_with("/api/v1/courses/1/files?") {
        json!(files.iter().copied().map(file_info).collect::<Vec<_>>())
    } else if let Some(id) = path.strip_prefix("/download/") {
        return match find(id) {
            Some((_, _, ct, bytes)) => answer(200, &[("content-type", ct)], bytes),
            None => answer(404, &[], b""),
        };
    } else if let Some(rest) = path.strip_prefix("/api/v1/files/") {
        if let Some(id) = rest.strip_suffix("/public_url") {
            json!({"public_url": format!("/download/{id}")})
        } else {
            match find(rest) {
                Some(file) => file_info(file),
                None => return answer(404, &[], b"{}"),
            }
        }
    } else {
        return answer(404, &[], b"{}");
    };
    answer(
        200,
        &[("content-type", "application/json")],
        &serde_json::to_vec(&body).unwrap(),
    )
}

fn manifest_map(dir: &Path) -> HashMap<String, (String, u64)> {
    std::fs::read_to_string(crate::library::paths::file_manifest_path(dir))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn download_count(keyd: &FakeKeyd, id: i64) -> usize {
    let target = format!("/download/{id}");
    keyd.requests()
        .into_iter()
        .filter(|(h, _)| h["op"] == "forward" && h["path"].as_str() == Some(target.as_str()))
        .count()
}

fn read_trace(dir: &Path) -> Vec<Value> {
    std::fs::read_to_string(dir.join("trace.ndjson"))
        .unwrap()
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| serde_json::from_str(l).unwrap())
        .collect()
}

/// How many files an `office_convert` span covers: "N files" for a batch,
/// else one.
fn span_files(span: &Value) -> usize {
    span["label"]
        .as_str()
        .and_then(|l| l.strip_suffix(" files"))
        .and_then(|n| n.parse().ok())
        .unwrap_or(1)
}

#[test]
fn office_conversions_run_off_thread_in_order_without_blocking_canvas_requests() {
    let files: Vec<Remote> = vec![
        (11, "one.docx", DOCX_CT, b"office-1"),
        (12, "two.pptx", PPTX_CT, b"office-2"),
        (13, "three.docx", DOCX_CT, b"office-3"),
    ];
    let dir = setup_data_dir("oq-off");
    let trace_dir = Scratch::new("oq-tr");
    let req_times = Arc::new(Mutex::new(Vec::<(String, Instant)>::new()));

    let served = files.clone();
    let req_log = Arc::clone(&req_times);
    let keyd = FakeKeyd::start(&dir, move |header, _| {
        serve_course(&served, header, Some(&req_log))
    });

    let conv_log = Arc::new(Mutex::new(
        Vec::<(Vec<u8>, Instant, Instant, ThreadId)>::new(),
    ));
    let conv_records = Arc::clone(&conv_log);
    let scrape_thread = std::thread::current().id();

    let guard = Trace::to(&trace_dir, false);
    let spy = Arc::new(SpyState::default());
    Engine::new(&dir, Box::new(Spy(Arc::clone(&spy))))
        .with_download_workers(0)
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .with_office_converter(move |bytes, ext| {
            let started = Instant::now();
            std::thread::sleep(Duration::from_millis(300));
            let finished = Instant::now();
            conv_records.lock().unwrap().push((
                bytes.to_vec(),
                started,
                finished,
                std::thread::current().id(),
            ));
            Ok(format!("%PDF-{ext}-{}", String::from_utf8_lossy(bytes)).into_bytes())
        })
        .scrape(&[subject()]);
    guard.finish();

    // All three originals and derived PDFs exist when `scrape` returns.
    for (_, name, ext_ct, bytes) in &files {
        let ext = if *ext_ct == PPTX_CT { "pptx" } else { "docx" };
        let orig = dir.join(format!("courses/SUBJ/Course/Files/{name}"));
        let pdf = dir.join(format!("courses/SUBJ/Course/Files/{name}.pdf"));
        assert_eq!(std::fs::read(&orig).unwrap(), *bytes);
        assert_eq!(
            std::fs::read(&pdf).unwrap(),
            format!("%PDF-{ext}-{}", String::from_utf8_lossy(bytes)).into_bytes()
        );
    }

    // All Canvas requests were sent before the first conversion finished.
    let last_canvas_req = {
        let reqs = req_times.lock().unwrap();
        reqs.last().expect("at least one canvas request").1
    };
    let convs = conv_log.lock().unwrap();
    assert_eq!(convs.len(), 3);
    assert!(
        last_canvas_req < convs[0].2,
        "last Canvas request finished after first conversion"
    );

    // Conversions ran sequentially off-thread in FIFO download order.
    assert_eq!(convs[0].0, b"office-1");
    assert_eq!(convs[1].0, b"office-2");
    assert_eq!(convs[2].0, b"office-3");
    assert!(convs[0].2 <= convs[1].1);
    assert!(convs[1].2 <= convs[2].1);
    for (_, _, _, tid) in convs.iter() {
        assert_ne!(*tid, scrape_thread, "conversion must run off scrape thread");
    }

    // Off-thread `office_convert` spans cover the 3 files (one span per
    // LibreOffice run; files queued together share a "N files" span), and
    // 1 scrape-thread `office_wait`.
    let events = read_trace(&trace_dir);
    let scrape_tid = events
        .iter()
        .find(|e| e["kind"] == "span" && e["name"] == "course")
        .unwrap()["thread"]
        .as_str()
        .unwrap()
        .to_string();
    let convert_spans: Vec<&Value> = events
        .iter()
        .filter(|e| e["kind"] == "span" && e["name"] == "office_convert")
        .collect();
    let files_converted: usize = convert_spans.iter().map(|span| span_files(span)).sum();
    assert_eq!(files_converted, 3, "{convert_spans:?}");
    for span in &convert_spans {
        assert_ne!(span["thread"].as_str().unwrap(), scrape_tid);
    }
    let wait_spans: Vec<&Value> = events
        .iter()
        .filter(|e| e["kind"] == "span" && e["name"] == "office_wait")
        .collect();
    assert_eq!(wait_spans.len(), 1, "{wait_spans:?}");
    assert_eq!(wait_spans[0]["thread"].as_str().unwrap(), scrape_tid);

    // Second scrape is a manifest hit: zero re-downloads and zero conversions.
    let second_calls = Arc::new(AtomicUsize::new(0));
    let calls_ref = Arc::clone(&second_calls);
    let spy2 = Arc::new(SpyState::default());
    Engine::new(&dir, Box::new(Spy(Arc::clone(&spy2))))
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .with_office_converter(move |_, _| {
            calls_ref.fetch_add(1, Ordering::SeqCst);
            Ok(b"%PDF-should-not-run".to_vec())
        })
        .scrape(&[subject()]);
    assert_eq!(second_calls.load(Ordering::SeqCst), 0);
    for (id, ..) in &files {
        assert_eq!(download_count(&keyd, *id), 1);
    }
    let unchanged_count = spy2
        .files
        .lock()
        .unwrap()
        .iter()
        .filter(|f| f.canvas_id.is_some() && f.action == "unchanged")
        .count();
    assert_eq!(unchanged_count, 3);
}

#[test]
fn failed_conversion_records_parse_failure_purges_stale_pdf_and_retries_next_sync() {
    let files: Vec<Remote> = vec![(21, "deck.pptx", PPTX_CT, b"new-pptx-bytes")];
    let dir = setup_data_dir("oq-fail");
    let served = files.clone();
    let keyd = FakeKeyd::start(&dir, move |header, _| serve_course(&served, header, None));

    // Pre-seed older bytes, a stale derived PDF, and its parse artifacts.
    let rel = "courses/SUBJ/Course/Files/deck.pptx";
    let pdf = dir.join(format!("{rel}.pdf"));
    crate::test_support::write_creating(dir.join(rel), "old-pptx-bytes");
    std::fs::write(&pdf, b"%PDF-old").unwrap();
    let pages = parse::pages_path(&pdf);
    std::fs::create_dir_all(pages.parent().unwrap()).unwrap();
    std::fs::write(&pages, r#"{"mode":"quality"}"#).unwrap();
    std::fs::write(pdf.with_extension("md"), "stale markdown").unwrap();

    let spy = Arc::new(SpyState::default());
    let failures = Arc::new(Mutex::new(Vec::<(String, i64, ParseError)>::new()));
    let fail_ref = Arc::clone(&failures);
    Engine::new(&dir, Box::new(Spy(Arc::clone(&spy))))
        .with_options(modules_only())
        .with_office_converter(|_, _| Err("soffice exited with 1".into()))
        .with_parse_failure_hook(move |rel, sid, err| {
            fail_ref
                .lock()
                .unwrap()
                .push((rel.to_string(), sid, err.clone()));
        })
        .scrape(&[subject()]);

    // Original stored; stale PDF and parse artifacts purged; absent from manifest.
    assert_eq!(std::fs::read(dir.join(rel)).unwrap(), b"new-pptx-bytes");
    assert!(!pdf.exists());
    assert!(!pages.exists());
    assert!(!pdf.with_extension("md").exists());
    assert!(!manifest_map(&dir).contains_key("21"));

    // Warning logged and `CONVERSION_FAILED` document failure emitted.
    let logs = spy.logs.lock().unwrap();
    assert!(
        logs.iter()
            .any(|(lvl, _, msg)| lvl == "warning" && msg.contains("PDF conversion failed")),
        "{logs:?}"
    );
    let recorded = failures.lock().unwrap();
    assert_eq!(recorded.len(), 1);
    assert_eq!(recorded[0].0, rel);
    assert_eq!(recorded[0].1, 1);
    assert!(
        matches!(&recorded[0].2, ParseError::Document { code } if code == CONVERSION_FAILED),
        "{:?}",
        recorded[0].2
    );
    assert_eq!(recorded[0].2.kind(), "document");
    assert!(!recorded[0].2.retryable());
    assert!(!recorded[0].2.latching());

    // Next sync downloads and converts again because it was kept out of the manifest.
    Engine::new(&dir, Box::new(Spy(Arc::new(SpyState::default()))))
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .with_office_converter(|_, _| Ok(b"%PDF-recovered".to_vec()))
        .scrape(&[subject()]);
    assert_eq!(download_count(&keyd, 21), 2);
    assert_eq!(std::fs::read(&pdf).unwrap(), b"%PDF-recovered");
    assert!(manifest_map(&dir).contains_key("21"));
}

#[test]
fn missing_libreoffice_records_no_libreoffice_failure_and_retries_next_sync() {
    let files: Vec<Remote> = vec![(31, "notes.docx", DOCX_CT, b"docx-bytes")];
    let dir = setup_data_dir("oq-nolo");
    let served = files.clone();
    let keyd = FakeKeyd::start(&dir, move |header, _| serve_course(&served, header, None));

    let spy = Arc::new(SpyState::default());
    let failures = Arc::new(Mutex::new(Vec::<ParseError>::new()));
    let fail_ref = Arc::clone(&failures);
    Engine::new(&dir, Box::new(Spy(Arc::clone(&spy))))
        .with_options(modules_only())
        .with_office_converter(|_, _| Err(NOT_INSTALLED.to_string()))
        .with_parse_failure_hook(move |_, _, err| {
            fail_ref.lock().unwrap().push(err.clone());
        })
        .scrape(&[subject()]);

    let rel = "courses/SUBJ/Course/Files/notes.docx";
    assert_eq!(std::fs::read(dir.join(rel)).unwrap(), b"docx-bytes");
    assert!(!dir.join(format!("{rel}.pdf")).exists());
    assert!(!manifest_map(&dir).contains_key("31"));

    let recorded = failures.lock().unwrap();
    assert_eq!(recorded.len(), 1);
    assert!(
        matches!(&recorded[0], ParseError::Document { code } if code == NO_LIBREOFFICE),
        "{:?}",
        recorded[0]
    );
    assert_eq!(recorded[0].kind(), "no_libreoffice");
    assert!(!recorded[0].retryable());
    assert!(!recorded[0].latching());

    // Once LibreOffice arrives, the next sync downloads and converts it; the third skips.
    for _ in 0..2 {
        Engine::new(&dir, Box::new(Spy(Arc::new(SpyState::default()))))
            .with_pdf_parsing(false)
            .with_options(modules_only())
            .with_office_converter(|_, _| Ok(b"%PDF-now-installed".to_vec()))
            .scrape(&[subject()]);
    }
    assert_eq!(download_count(&keyd, 31), 2);
    assert_eq!(
        std::fs::read(dir.join(format!("{rel}.pdf"))).unwrap(),
        b"%PDF-now-installed"
    );
}

#[test]
fn identical_bytes_with_existing_pdf_keep_their_pdf_when_conversion_fails() {
    let files: Vec<Remote> = vec![(41, "kept.docx", DOCX_CT, b"same-bytes")];
    let dir = setup_data_dir("oq-keep");
    let served = files.clone();
    let _keyd = FakeKeyd::start(&dir, move |header, _| serve_course(&served, header, None));

    let rel = "courses/SUBJ/Course/Files/kept.docx";
    let pdf = dir.join(format!("{rel}.pdf"));
    crate::test_support::write_creating(dir.join(rel), "same-bytes");
    std::fs::write(&pdf, b"%PDF-existing").unwrap();

    let failures = Arc::new(Mutex::new(Vec::<ParseError>::new()));
    let fail_ref = Arc::clone(&failures);
    Engine::new(&dir, Box::new(Spy(Arc::new(SpyState::default()))))
        .with_options(modules_only())
        .with_office_converter(|_, _| Err(NOT_INSTALLED.to_string()))
        .with_parse_failure_hook(move |_, _, err| {
            fail_ref.lock().unwrap().push(err.clone());
        })
        .scrape(&[subject()]);

    assert_eq!(std::fs::read(&pdf).unwrap(), b"%PDF-existing");
    assert!(failures.lock().unwrap().is_empty());
    assert!(!manifest_map(&dir).contains_key("41"));
}

#[test]
fn cancellation_drops_unstarted_conversions_and_keeps_manifest_consistent() {
    let files: Vec<Remote> = vec![
        (51, "first.docx", DOCX_CT, b"doc-1"),
        (52, "second.docx", DOCX_CT, b"doc-2"),
        (53, "third.docx", DOCX_CT, b"doc-3"),
    ];
    let dir = setup_data_dir("oq-cancel");
    let spy = Arc::new(SpyState::default());

    // Hold file 1 inside the converter until file 2 is downloaded and queued,
    // then cancel right as file 3 is requested so file 2 is dropped unstarted.
    // File 2 waits for file 1's conversion to start: a worker that woke late
    // would otherwise find the cancel, or file 2 in the same batch.
    let gate = Arc::new((Mutex::new(false), Condvar::new()));
    let started = Arc::new((Mutex::new(false), Condvar::new()));
    let gate_keyd = Arc::clone(&gate);
    let started_keyd = Arc::clone(&started);
    let spy_keyd = Arc::clone(&spy);
    let served = files.clone();
    let keyd = FakeKeyd::start(&dir, move |header, _| {
        if header["op"] == "forward"
            && header["path"].as_str() == Some("/api/v1/files/52/public_url")
        {
            let (lock, cv) = &*started_keyd;
            let wait = Duration::from_secs(30);
            drop(cv.wait_timeout_while(lock.lock().unwrap(), wait, |s| !*s));
        }
        if header["op"] == "forward"
            && header["path"].as_str() == Some("/api/v1/files/53/public_url")
        {
            spy_keyd.cancel.store(true, Ordering::SeqCst);
            let (lock, cv) = &*gate_keyd;
            *lock.lock().unwrap() = true;
            cv.notify_all();
        }
        serve_course(&served, header, None)
    });

    let converted = Arc::new(Mutex::new(Vec::<Vec<u8>>::new()));
    let conv_ref = Arc::clone(&converted);
    let gate_conv = Arc::clone(&gate);
    let started_conv = Arc::clone(&started);
    Engine::new(&dir, Box::new(Spy(Arc::clone(&spy))))
        .with_download_workers(0)
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .with_office_converter(move |bytes, _| {
            if bytes == b"doc-1" {
                let (flag, ready) = &*started_conv;
                *flag.lock().unwrap() = true;
                ready.notify_all();
                let (lock, cv) = &*gate_conv;
                let mut open = lock.lock().unwrap();
                while !*open {
                    open = cv.wait(open).unwrap();
                }
            }
            conv_ref.lock().unwrap().push(bytes.to_vec());
            Ok(b"%PDF-ok".to_vec())
        })
        .scrape(&[subject()]);

    // File 1 finished and entered the manifest; file 2 was dropped cleanly.
    assert_eq!(converted.lock().unwrap().as_slice(), &[b"doc-1".to_vec()]);
    assert!(dir
        .join("courses/SUBJ/Course/Files/first.docx.pdf")
        .is_file());
    assert!(!dir
        .join("courses/SUBJ/Course/Files/second.docx.pdf")
        .exists());
    assert!(!dir
        .join("courses/SUBJ/Course/Files/third.docx.pdf")
        .exists());
    let manifest = manifest_map(&dir);
    assert!(manifest.contains_key("51"));
    assert!(!manifest.contains_key("52"));
    assert!(!manifest.contains_key("53"));

    // Next sync skips file 1 (manifest hit) and converts files 2 and 3.
    Engine::new(&dir, Box::new(Spy(Arc::new(SpyState::default()))))
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .with_office_converter(|_, _| Ok(b"%PDF-ok".to_vec()))
        .scrape(&[subject()]);
    // The cancel stopped file 3 before its download, so only this run fetched it.
    assert_eq!(download_count(&keyd, 51), 1);
    assert_eq!(download_count(&keyd, 52), 2);
    assert_eq!(download_count(&keyd, 53), 1);
    assert!(dir
        .join("courses/SUBJ/Course/Files/second.docx.pdf")
        .is_file());
    assert!(dir
        .join("courses/SUBJ/Course/Files/third.docx.pdf")
        .is_file());
}

#[test]
fn expired_canvas_session_stops_queuing_and_drops_unstarted_conversions() {
    let files: Vec<Remote> = vec![
        (61, "a.docx", DOCX_CT, b"doc-a"),
        (62, "b.docx", DOCX_CT, b"doc-b"),
        (63, "c.docx", DOCX_CT, b"doc-c"),
    ];
    let dir = setup_data_dir("oq-expire");
    let spy = Arc::new(SpyState::default());

    // File b waits for file a's conversion to start, as in the cancel test.
    let gate = Arc::new((Mutex::new(false), Condvar::new()));
    let started = Arc::new((Mutex::new(false), Condvar::new()));
    *spy.on_expired.lock().unwrap() = Some(Arc::clone(&gate));
    let started_keyd = Arc::clone(&started);
    let served = files.clone();
    let _keyd = FakeKeyd::start(&dir, move |header, _| {
        if header["op"] == "forward"
            && header["path"].as_str() == Some("/api/v1/files/62/public_url")
        {
            let (lock, cv) = &*started_keyd;
            let wait = Duration::from_secs(30);
            drop(cv.wait_timeout_while(lock.lock().unwrap(), wait, |s| !*s));
        }
        if header["op"] == "forward"
            && header["path"].as_str() == Some("/api/v1/files/63/public_url")
        {
            return refused(401);
        }
        serve_course(&served, header, None)
    });

    let converted = Arc::new(Mutex::new(Vec::<Vec<u8>>::new()));
    let conv_ref = Arc::clone(&converted);
    let gate_conv = Arc::clone(&gate);
    let started_conv = Arc::clone(&started);
    Engine::new(&dir, Box::new(Spy(Arc::clone(&spy))))
        .with_pdf_parsing(false)
        .with_download_workers(0)
        .with_options(modules_only())
        .with_office_converter(move |bytes, _| {
            if bytes == b"doc-a" {
                let (flag, ready) = &*started_conv;
                *flag.lock().unwrap() = true;
                ready.notify_all();
                let (lock, cv) = &*gate_conv;
                let mut open = lock.lock().unwrap();
                while !*open {
                    open = cv.wait(open).unwrap();
                }
            }
            conv_ref.lock().unwrap().push(bytes.to_vec());
            Ok(b"%PDF-ok".to_vec())
        })
        .scrape(&[subject()]);

    assert_eq!(spy.expired.lock().unwrap().len(), 1);
    assert_eq!(converted.lock().unwrap().as_slice(), &[b"doc-a".to_vec()]);
    assert!(dir.join("courses/SUBJ/Course/Files/a.docx.pdf").is_file());
    assert!(!dir.join("courses/SUBJ/Course/Files/b.docx.pdf").exists());
    let manifest = manifest_map(&dir);
    assert!(manifest.contains_key("61"));
    assert!(!manifest.contains_key("62"));
    assert!(!manifest.contains_key("63"));
}

/// A file's contents as a string: the fakes name files by their bytes.
fn contents(path: &Path) -> String {
    String::from_utf8_lossy(&std::fs::read(path).unwrap()).into_owned()
}

/// What `FakeOffice` was asked: `one` or `batch`, and each input's bytes.
type Call = (&'static str, Vec<String>);

/// A stand-in converter that sees each batch. A PDF is `%PDF-` and the
/// input's bytes; a batch leaves `batch_fails` without one, a file alone
/// fails with `alone_fails`' message, and `hold` waits for its gate.
#[derive(Default)]
struct FakeState {
    calls: Mutex<Vec<Call>>,
    hold: Mutex<Vec<(String, Gate)>>,
    batch_fails: Vec<String>,
    alone_fails: HashMap<String, String>,
    not_installed: bool,
}

struct FakeOffice(Arc<FakeState>);

impl FakeOffice {
    fn wait_for_gates(&self, inputs: &[String]) {
        let holds: Vec<Gate> = self
            .0
            .hold
            .lock()
            .unwrap()
            .iter()
            .filter(|(held, _)| inputs.contains(held))
            .map(|(_, gate)| Arc::clone(gate))
            .collect();
        for gate in holds {
            wait(&gate);
        }
    }
}

impl crate::sync::phases::office_queue::OfficeConvert for FakeOffice {
    fn one(&self, path: &Path, _ext: &str) -> Result<Vec<u8>, String> {
        let input = contents(path);
        self.0
            .calls
            .lock()
            .unwrap()
            .push(("one", vec![input.clone()]));
        self.wait_for_gates(std::slice::from_ref(&input));
        if self.0.not_installed {
            return Err(NOT_INSTALLED.into());
        }
        match self.0.alone_fails.get(&input) {
            Some(why) => Err(why.clone()),
            None => Ok(format!("%PDF-{input}").into_bytes()),
        }
    }

    fn batch(&self, inputs: &[(&Path, &str)]) -> Vec<Result<Vec<u8>, String>> {
        let inputs: Vec<String> = inputs.iter().map(|(p, _)| contents(p)).collect();
        self.0.calls.lock().unwrap().push(("batch", inputs.clone()));
        self.wait_for_gates(&inputs);
        inputs
            .iter()
            .map(|input| {
                if self.0.not_installed {
                    Err(NOT_INSTALLED.into())
                } else if self.0.batch_fails.contains(input) {
                    Err("no PDF produced: missing".into())
                } else {
                    Ok(format!("%PDF-{input}").into_bytes())
                }
            })
            .collect()
    }
}

fn gate() -> Gate {
    Arc::new((Mutex::new(false), Condvar::new()))
}

fn open(gate: &Gate) {
    let (lock, cv) = &**gate;
    *lock.lock().unwrap() = true;
    cv.notify_all();
}

fn wait(gate: &Gate) {
    let (lock, cv) = &**gate;
    let mut opened = lock.lock().unwrap();
    while !*opened {
        opened = cv.wait(opened).unwrap();
    }
}

fn call(kind: &'static str, inputs: &[&str]) -> Call {
    (kind, inputs.iter().map(|s| s.to_string()).collect())
}

/// Six Office files and a PDF after them; the first conversion is held until
/// the PDF is requested, so the other five are queued by then.
const SIX: [Remote; 7] = [
    (71, "f1.docx", DOCX_CT, b"d1"),
    (72, "f2.pptx", PPTX_CT, b"d2"),
    (73, "f3.docx", DOCX_CT, b"d3"),
    (74, "f4.docx", DOCX_CT, b"d4"),
    (75, "f5.pptx", PPTX_CT, b"d5"),
    (76, "f6.docx", DOCX_CT, b"d6"),
    (77, "after.pdf", "application/pdf", b"%PDF-after"),
];

/// What a sync of `SIX` left: the data dir, what the converter was asked,
/// the reporter, the failures emitted, and the trace.
struct SixRun {
    dir: Scratch,
    fake: Arc<FakeState>,
    spy: Arc<SpyState>,
    failures: Vec<(String, ParseError)>,
    trace: Vec<Value>,
}

/// Sync `SIX` with `fake`, holding `d1` until `after.pdf` is requested.
fn sync_six(name: &str, fake: FakeState) -> SixRun {
    let dir = setup_data_dir(name);
    let trace_dir = Scratch::new(&format!("{name}-tr"));
    let held = gate();
    fake.hold
        .lock()
        .unwrap()
        .push(("d1".into(), Arc::clone(&held)));
    let fake = Arc::new(fake);
    let _keyd = FakeKeyd::start(&dir, move |header, _| {
        if header["op"] == "forward"
            && header["path"].as_str() == Some("/api/v1/files/77/public_url")
        {
            open(&held);
        }
        serve_course(&SIX, header, None)
    });
    let spy = Arc::new(SpyState::default());
    let failures = Arc::new(Mutex::new(Vec::new()));
    let fail_ref = Arc::clone(&failures);
    let guard = Trace::to(&trace_dir, false);
    Engine::new(&dir, Box::new(Spy(Arc::clone(&spy))))
        .with_download_workers(0)
        .with_options(modules_only())
        .with_office_batches(FakeOffice(Arc::clone(&fake)))
        .with_parse_failure_hook(move |rel, _, err| {
            fail_ref
                .lock()
                .unwrap()
                .push((rel.to_string(), err.clone()));
        })
        .scrape(&[subject()]);
    guard.finish();
    let failures = failures.lock().unwrap().clone();
    let trace = read_trace(&trace_dir);
    SixRun {
        dir,
        fake,
        spy,
        failures,
        trace,
    }
}

#[test]
fn files_queued_while_libreoffice_runs_convert_as_one_batch_applied_in_order() {
    let SixRun {
        dir,
        fake,
        spy,
        failures,
        trace,
    } = sync_six("oq-batch", FakeState::default());

    assert_eq!(
        *fake.calls.lock().unwrap(),
        vec![
            call("one", &["d1"]),
            call("batch", &["d2", "d3", "d4", "d5", "d6"]),
        ]
    );
    let manifest = manifest_map(&dir);
    for (id, name, _, bytes) in &SIX[..6] {
        let pdf = dir.join(format!("courses/SUBJ/Course/Files/{name}.pdf"));
        let want = format!("%PDF-{}", String::from_utf8_lossy(bytes));
        assert_eq!(std::fs::read(&pdf).unwrap(), want.as_bytes(), "{name}");
        assert!(manifest.contains_key(&id.to_string()), "{name}");
    }
    assert!(failures.is_empty(), "{failures:?}");
    assert!(spy
        .logs
        .lock()
        .unwrap()
        .iter()
        .all(|(lvl, ..)| lvl != "warning"));

    // Two LibreOffice runs; the derived PDFs were written in queue order.
    let converts: Vec<&str> = trace
        .iter()
        .filter(|e| e["kind"] == "span" && e["name"] == "office_convert")
        .map(|e| e["label"].as_str().unwrap())
        .collect();
    assert_eq!(converts, ["f1.docx", "5 files"]);
    let writes: Vec<&str> = trace
        .iter()
        .filter(|e| e["kind"] == "span" && e["name"] == "write")
        .filter_map(|e| e["label"].as_str())
        .filter(|l| l.ends_with(".pdf") && l.contains("/f"))
        .collect();
    let want: Vec<String> = SIX[..6]
        .iter()
        .map(|(_, name, ..)| format!("Course/Files/{name}.pdf"))
        .collect();
    assert_eq!(writes, want);
}

#[test]
fn a_file_a_batch_leaves_without_a_pdf_converts_alone_and_reports_its_own_error() {
    let fake = FakeState {
        batch_fails: vec!["d4".into()],
        alone_fails: HashMap::from([("d4".to_string(), "soffice exited with 77".to_string())]),
        ..FakeState::default()
    };
    let SixRun {
        dir,
        fake,
        spy,
        failures,
        ..
    } = sync_six("oq-batch-fail", fake);

    assert_eq!(
        *fake.calls.lock().unwrap(),
        vec![
            call("one", &["d1"]),
            call("batch", &["d2", "d3", "d4", "d5", "d6"]),
            call("one", &["d4"]),
        ]
    );
    let manifest = manifest_map(&dir);
    for (id, name, ..) in &SIX[..6] {
        let pdf = dir.join(format!("courses/SUBJ/Course/Files/{name}.pdf"));
        assert_eq!(pdf.is_file(), *name != "f4.docx", "{name}");
        assert_eq!(
            manifest.contains_key(&id.to_string()),
            *name != "f4.docx",
            "{name}"
        );
    }
    let logs = spy.logs.lock().unwrap();
    let warnings: Vec<&str> = logs
        .iter()
        .filter(|(lvl, ..)| lvl == "warning")
        .map(|(_, _, msg)| msg.as_str())
        .collect();
    assert_eq!(
        warnings,
        ["f4.docx: PDF conversion failed — stored original only (soffice exited with 77)"]
    );
    assert_eq!(failures.len(), 1);
    assert_eq!(failures[0].0, "courses/SUBJ/Course/Files/f4.docx");
    assert!(
        matches!(&failures[0].1, ParseError::Document { code } if code == CONVERSION_FAILED),
        "{failures:?}"
    );
}

#[test]
fn without_libreoffice_every_file_in_a_batch_reports_no_libreoffice() {
    let fake = FakeState {
        not_installed: true,
        ..FakeState::default()
    };
    let SixRun {
        dir,
        fake,
        failures,
        ..
    } = sync_six("oq-batch-nolo", fake);

    // Nothing ran, so nothing is converted again alone.
    assert_eq!(
        *fake.calls.lock().unwrap(),
        vec![
            call("one", &["d1"]),
            call("batch", &["d2", "d3", "d4", "d5", "d6"]),
        ]
    );
    assert_eq!(failures.len(), 6);
    for (_, err) in &failures {
        assert!(
            matches!(err, ParseError::Document { code } if code == NO_LIBREOFFICE),
            "{err:?}"
        );
    }
    let manifest = manifest_map(&dir);
    for (id, name, ..) in &SIX[..6] {
        assert!(!dir
            .join(format!("courses/SUBJ/Course/Files/{name}.pdf"))
            .exists());
        assert!(!manifest.contains_key(&id.to_string()));
    }
}

#[test]
fn cancelling_during_a_batch_finishes_it_and_drops_the_rest() {
    let files: Vec<Remote> = vec![
        (81, "c1.docx", DOCX_CT, b"c1"),
        (82, "c2.docx", DOCX_CT, b"c2"),
        (83, "c3.docx", DOCX_CT, b"c3"),
        (84, "c4.docx", DOCX_CT, b"c4"),
        (85, "c5.docx", DOCX_CT, b"c5"),
        (86, "c6.docx", DOCX_CT, b"c6"),
    ];
    let dir = setup_data_dir("oq-batch-cancel");
    let spy = Arc::new(SpyState::default());
    // c1 converts alone until c2 and c3 are queued; the batch [c2, c3] is
    // held until c4 and c5 are queued, and the sync is cancelled at c6.
    let first = gate();
    let batch = gate();
    let fake = Arc::new(FakeState {
        hold: Mutex::new(vec![
            ("c1".into(), Arc::clone(&first)),
            ("c2".into(), Arc::clone(&batch)),
        ]),
        ..FakeState::default()
    });
    let spy_keyd = Arc::clone(&spy);
    let fake_keyd = Arc::clone(&fake);
    let served = files.clone();
    let keyd = FakeKeyd::start(&dir, move |header, _| {
        match header["path"].as_str() {
            // c4 is not downloaded until the batch [c2, c3] has started.
            Some("/api/v1/files/84/public_url") => {
                open(&first);
                let deadline = Instant::now() + Duration::from_secs(10);
                while fake_keyd.calls.lock().unwrap().len() < 2 && Instant::now() < deadline {
                    std::thread::sleep(Duration::from_millis(5));
                }
            }
            Some("/api/v1/files/86/public_url") => {
                spy_keyd.cancel.store(true, Ordering::SeqCst);
                open(&batch);
            }
            _ => {}
        }
        serve_course(&served, header, None)
    });
    Engine::new(&dir, Box::new(Spy(Arc::clone(&spy))))
        .with_download_workers(0)
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .with_office_batches(FakeOffice(Arc::clone(&fake)))
        .scrape(&[subject()]);

    assert_eq!(
        *fake.calls.lock().unwrap(),
        vec![call("one", &["c1"]), call("batch", &["c2", "c3"])]
    );
    let manifest = manifest_map(&dir);
    for (id, name, ..) in &files {
        let done = matches!(*name, "c1.docx" | "c2.docx" | "c3.docx");
        let pdf = dir.join(format!("courses/SUBJ/Course/Files/{name}.pdf"));
        assert_eq!(pdf.is_file(), done, "{name}");
        assert_eq!(manifest.contains_key(&id.to_string()), done, "{name}");
    }
    assert_eq!(download_count(&keyd, 85), 1);
    assert_eq!(download_count(&keyd, 86), 0);
}

/// Serves course 1 and course 2, each its own files.
fn serve_two(one: &[Remote], two: &[Remote], header: &Value) -> (Value, Vec<u8>) {
    let path = header["path"].as_str().unwrap_or("");
    if let Some(rest) = path.strip_prefix("/api/v1/courses/2") {
        let mut header = header.clone();
        header["path"] = json!(format!("/api/v1/courses/1{rest}"));
        return serve_course(two, &header, None);
    }
    let all: Vec<Remote> = one.iter().chain(two).copied().collect();
    serve_course(
        if path.starts_with("/api/v1/courses/1") {
            one
        } else {
            &all
        },
        header,
        None,
    )
}

#[test]
fn same_named_files_from_two_courses_in_one_batch_each_get_their_own_pdf() {
    let one: Vec<Remote> = vec![
        (91, "first.docx", DOCX_CT, b"first"),
        (92, "notes.docx", DOCX_CT, b"notes of course one"),
    ];
    let two: Vec<Remote> = vec![
        (93, "notes.docx", DOCX_CT, b"notes of course two"),
        (94, "after.pdf", "application/pdf", b"%PDF-after"),
    ];
    let dir = setup_data_dir("oq-batch-names");
    let held = gate();
    let fake = Arc::new(FakeState {
        hold: Mutex::new(vec![("first".into(), Arc::clone(&held))]),
        ..FakeState::default()
    });
    let (served_one, served_two) = (one.clone(), two.clone());
    let _keyd = FakeKeyd::start(&dir, move |header, _| {
        if header["path"].as_str() == Some("/api/v1/files/94/public_url") {
            open(&held);
        }
        serve_two(&served_one, &served_two, header)
    });
    Engine::new(&dir, Box::new(Spy(Arc::new(SpyState::default()))))
        // One file at a time, so course two's notes are queued before 94's
        // URL opens the held conversion.
        .with_download_workers(0)
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .with_office_batches(FakeOffice(Arc::clone(&fake)))
        // One course at a time, so the batch's order is the courses' order.
        .with_courses_in_flight(1)
        .scrape(&[
            subject(),
            Subject {
                id: 2,
                code: "OTHER".into(),
            },
        ]);

    assert_eq!(
        *fake.calls.lock().unwrap(),
        vec![
            call("one", &["first"]),
            call("batch", &["notes of course one", "notes of course two"]),
        ]
    );
    assert_eq!(
        std::fs::read(dir.join("courses/SUBJ/Course/Files/notes.docx.pdf")).unwrap(),
        b"%PDF-notes of course one"
    );
    assert_eq!(
        std::fs::read(dir.join("courses/OTHER/Course/Files/notes.docx.pdf")).unwrap(),
        b"%PDF-notes of course two"
    );
}

#[test]
fn office_queue_skips_file_already_converted_on_demand_while_queued() {
    let files: Vec<Remote> = vec![
        (101, "first.docx", DOCX_CT, b"first"),
        (102, "opened.docx", DOCX_CT, b"opened"),
    ];
    let dir = setup_data_dir("oq-ondemand");
    let held = gate();
    let fake = Arc::new(FakeState {
        hold: Mutex::new(vec![("first".into(), Arc::clone(&held))]),
        ..FakeState::default()
    });
    let served = files.clone();
    let _keyd = FakeKeyd::start(&dir, move |header, _| serve_course(&served, header, None));

    let dir_watch = dir.to_path_buf();
    let held_watch = Arc::clone(&held);
    let viewer = std::thread::spawn(move || {
        // Wait until the sync has written the second file while file 1 is held.
        let rel = "courses/SUBJ/Course/Files/opened.docx";
        let orig = dir_watch.join(rel);
        for _ in 0..200 {
            if orig.is_file() {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(orig.is_file(), "opened.docx never landed");
        crate::sync::doc_pdf::ensure(
            &dir_watch,
            rel,
            &|bytes, _| Ok(format!("%PDF-ondemand-{}", String::from_utf8_lossy(bytes)).into_bytes()),
            &|| {},
        )
        .unwrap();
        open(&held_watch);
    });

    Engine::new(&dir, Box::new(Spy(Arc::new(SpyState::default()))))
        .with_download_workers(0)
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .with_office_batches(FakeOffice(Arc::clone(&fake)))
        .scrape(&[subject()]);
    viewer.join().unwrap();

    // Only `first.docx` ran through `office_queue`; `opened.docx` kept its
    // on-demand PDF and still entered the manifest.
    assert_eq!(*fake.calls.lock().unwrap(), vec![call("one", &["first"])]);
    assert_eq!(
        std::fs::read(dir.join("courses/SUBJ/Course/Files/opened.docx.pdf")).unwrap(),
        b"%PDF-ondemand-opened"
    );
    let manifest = manifest_map(&dir);
    assert!(manifest.contains_key("101"));
    assert!(manifest.contains_key("102"));
}
