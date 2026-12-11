//! The board phase: a thread the listing proves has no replies is rendered
//! from the listing alone, byte for byte as its detail would render it.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use serde_json::{json, Value};

use crate::sources::ed::{detail_from_listing, thread_md, Board};
use crate::sync::{Engine, FileEvent, Progress, Reporter, SourceDates, Subject};
use crate::test_support::{FakeKeyd, Scratch};

const COURSE: i64 = 7;

fn roster() -> Vec<Value> {
    vec![
        json!({"id": 1, "name": "Ada", "role": "student"}),
        json!({"id": 2, "name": "Bo", "role": "tutor"}),
        json!({"id": 3, "name": "Cy", "role": "admin"}),
    ]
}

/// A listing entry as Ed sends one, in shape `shape` (0–5).
fn listing_thread(id: i64, shape: i64, replies: i64) -> Value {
    let kind = match shape {
        3 => "question",
        4 => "announcement",
        _ => "post",
    };
    let mut t = json!({
        "id": id, "number": id + 100, "type": kind, "title": format!("Thread {id}"),
        "category": "General", "subcategory": "", "subsubcategory": "",
        "content": format!(
            "<document version=\"2.0\"><paragraph>Body of <bold>{id}</bold></paragraph></document>"
        ),
        "document": format!("Body of {id}"),
        "created_at": "2026-08-07T15:42:01.522942+10:00",
        "updated_at": "2026-08-08T10:00:00+10:00",
        "is_anonymous": false, "anonymous_id": 0,
        "is_answered": false, "is_staff_answered": false,
        "reply_count": replies, "user_id": 1, "view_count": 12,
    });
    match shape {
        0 => t["user"] = json!({"id": 1, "name": "Ada", "role": "student"}),
        2 => {
            t["is_anonymous"] = json!(true);
            t["anonymous_id"] = json!(4242);
        }
        3 => {
            t["is_staff_answered"] = json!(replies > 0);
            t["user_id"] = json!(2);
        }
        4 => t["user_id"] = json!(3),
        5 => {
            t["category"] = json!("Assignments");
            t["subcategory"] = json!("A2");
            t["subsubcategory"] = json!("Part 1");
        }
        _ => {}
    }
    t
}

/// `/threads/<id>`: the listing's thread with its replies, and its users.
fn detail_of(listing: &Value) -> Value {
    let mut thread = listing.clone();
    let replies = listing["reply_count"].as_i64().unwrap_or(1);
    let answers: Vec<Value> = (0..replies)
        .map(|i| {
            json!({"user_id": 2, "document": format!("Answer {i}"), "is_endorsed": i == 0,
                   "created_at": format!("2026-08-09T0{i}:00:00+10:00"),
                   "comments": [{"user_id": 1, "document": "Thanks",
                                 "created_at": "2026-08-10T09:00:00+10:00"}]})
        })
        .collect();
    thread["answers"] = json!(answers);
    thread["comments"] = json!([]);
    json!({"thread": thread, "users": roster()})
}

#[test]
fn a_thread_without_replies_renders_the_same_from_the_listing_alone() {
    let cats = vec!["General".to_string(), "Assignments".to_string()];
    for region in [Some("au"), None] {
        let board = Board {
            region,
            course_id: COURSE,
            categories: &cats,
            me: None,
        };
        for shape in 0..6 {
            for answered in [false, true] {
                let mut t = listing_thread(40 + shape, shape, 0);
                t["is_answered"] = json!(answered);
                let detail = detail_of(&t);
                let alone = detail_from_listing(&t, &roster())
                    .unwrap_or_else(|| panic!("shape {shape} went to the detail"));
                assert_eq!(
                    thread_md(&t, &detail, &board),
                    thread_md(&t, &alone, &board),
                    "shape {shape}"
                );
                assert_eq!(
                    SourceDates::thread(&t, &detail),
                    SourceDates::thread(&t, &alone),
                    "shape {shape}"
                );
                assert_eq!(SourceDates::thread(&t, &alone).source_updated_at, None);
            }
        }
    }
}

#[test]
fn only_a_listing_that_proves_everything_skips_the_detail() {
    let alone = |t: &Value| detail_from_listing(t, &roster()).is_some();
    let base = listing_thread(1, 1, 0);
    assert!(alone(&base));
    assert!(!alone(&listing_thread(1, 1, 3)), "it has replies");
    let changed = |edit: &dyn Fn(&mut serde_json::Map<String, Value>)| {
        let mut t = base.clone();
        edit(t.as_object_mut().unwrap());
        t
    };
    for missing in [
        "reply_count",
        "number",
        "title",
        "type",
        "created_at",
        "category",
        "is_anonymous",
        "user_id",
    ] {
        assert!(
            !alone(&changed(&|t| {
                t.remove(missing);
            })),
            "{missing}"
        );
    }
    assert!(!alone(&changed(&|t| {
        t.remove("content");
        t.remove("document");
    })));
    assert!(
        alone(&changed(&|t| {
            t.remove("content");
        })),
        "document alone"
    );
    assert!(!alone(&changed(&|t| {
        t.insert("content".into(), json!(""));
        t.insert("document".into(), json!("  "));
    })));
    // An author the listing's users do not name.
    assert!(!alone(&changed(&|t| {
        t.insert("user_id".into(), json!(9));
    })));
    assert!(!alone(&changed(&|t| {
        t.insert("reply_count".into(), json!("0"));
    })));
    assert!(!alone(&changed(&|t| {
        t.insert("comments".into(), json!([{"document": "?"}]));
    })));
    // A question needs its answered state.
    let mut question = listing_thread(1, 3, 0);
    question
        .as_object_mut()
        .unwrap()
        .remove("is_staff_answered");
    assert!(!alone(&question));
}

#[derive(Default)]
struct Seen {
    files: Vec<FileEvent>,
    progress: Vec<(usize, usize, String)>,
    warnings: Vec<String>,
    /// The run is cancelled once Ed has answered this many details.
    cancel_at: Option<usize>,
}

/// What the run reported, and how many details Ed has answered.
#[derive(Clone, Default)]
struct Recorder(Arc<Mutex<Seen>>, Arc<AtomicUsize>);

impl Reporter for Recorder {
    fn progress(&self, p: &Progress) {
        let mut seen = self.0.lock().unwrap();
        seen.progress.push((p.done, p.total, p.phase.clone()));
    }
    fn file(&self, f: &FileEvent) {
        self.0.lock().unwrap().files.push(f.clone());
    }
    fn log(&self, level: &str, _course: &str, message: &str) {
        if level == "warning" {
            self.0.lock().unwrap().warnings.push(message.to_string());
        }
    }
    fn cancelled(&self) -> bool {
        let at = self.0.lock().unwrap().cancel_at;
        at.is_some_and(|n| self.1.load(Ordering::SeqCst) >= n)
    }
}

/// A board of 20 threads: 6 without replies, one more without replies whose
/// listing lacks its body, and 13 with replies.
fn board() -> Vec<Value> {
    (0..20)
        .map(|i| {
            let replies = if [0, 3, 6, 10, 13, 16, 19].contains(&i) {
                0
            } else {
                i % 3 + 1
            };
            let mut t = listing_thread(1000 - i, i % 6, replies);
            if i == 19 {
                let t = t.as_object_mut().unwrap();
                t.remove("content");
                t.remove("document");
            }
            t
        })
        .collect()
}

/// Ed behind a fake oculus-keyd: the board's listing (stripped of
/// `reply_count` when `blind`) and each thread's detail. Thread `held`'s
/// detail is answered only after three others, so it arrives out of order.
fn serve_board(dir: &Path, blind: bool, held: Option<i64>, details: Arc<AtomicUsize>) -> FakeKeyd {
    let threads = board();
    let answered = Arc::new((Mutex::new(0usize), Condvar::new()));
    FakeKeyd::start_concurrent(dir, move |header, _| {
        if header["op"] != "forward" {
            return (json!({}), vec![]);
        }
        let path = header["path"].as_str().unwrap();
        let ok = |v: Value| {
            (
                json!({"status": 200, "headers": []}),
                v.to_string().into_bytes(),
            )
        };
        if path.starts_with(&format!("/api/courses/{COURSE}/threads?")) {
            let mut listing: Vec<Value> = threads.clone();
            for t in &mut listing {
                if blind {
                    t.as_object_mut().unwrap().remove("reply_count");
                }
            }
            return ok(json!({"sort_key": "", "threads": listing, "users": roster()}));
        }
        if let Some(id) = path.strip_prefix("/api/threads/") {
            let id: i64 = id.parse().unwrap();
            let (count, changed) = &*answered;
            if held == Some(id) {
                let others = changed
                    .wait_timeout_while(count.lock().unwrap(), Duration::from_secs(5), |n| *n < 3)
                    .unwrap();
                assert!(!others.1.timed_out(), "the other workers never ran");
            } else {
                *count.lock().unwrap() += 1;
                changed.notify_all();
            }
            let mut t = threads.iter().find(|t| t["id"] == id).unwrap().clone();
            // The detail always carries the body, whatever the listing lacked.
            t["content"] = listing_thread(id, 0, 0)["content"].clone();
            t["document"] = listing_thread(id, 0, 0)["document"].clone();
            details.fetch_add(1, Ordering::SeqCst);
            return ok(detail_of(&t));
        }
        if path == "/api/user" {
            return ok(json!({"user": {"name": "Ada"}, "courses": []}));
        }
        ok(json!({}))
    })
}

fn tree(root: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut out = BTreeMap::new();
    let mut pending = vec![root.to_path_buf()];
    while let Some(dir) = pending.pop() {
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            if entry.file_type().unwrap().is_dir() {
                pending.push(entry.path());
            } else {
                let rel = entry.path().strip_prefix(root).unwrap().to_owned();
                out.insert(
                    rel.to_string_lossy().into_owned(),
                    std::fs::read(entry.path()).unwrap(),
                );
            }
        }
    }
    out
}

struct Run {
    detail_requests: Vec<i64>,
    files: BTreeMap<String, Vec<u8>>,
    seen: Seen,
}

fn scrape(name: &str, blind: bool, held: Option<i64>, cancel_at: Option<usize>) -> Run {
    let dir = Scratch::new(name);
    let seen = Recorder::default();
    let keyd = serve_board(&dir, blind, held, Arc::clone(&seen.1));
    seen.0.lock().unwrap().cancel_at = cancel_at;
    let mut engine = Engine::new(&dir, Box::new(seen.clone()));
    engine.parse_pdfs = false;
    let subject = Subject {
        id: 1,
        code: "COMP30026".into(),
    };
    engine.scrape_ed_threads(&subject, COURSE).unwrap();
    let detail_requests = keyd
        .requests()
        .iter()
        .filter_map(|(h, _)| {
            h["path"]
                .as_str()?
                .strip_prefix("/api/threads/")?
                .parse()
                .ok()
        })
        .collect();
    let seen = std::mem::take(&mut *seen.0.lock().unwrap());
    Run {
        detail_requests,
        files: tree(&dir.join("courses")),
        seen,
    }
}

#[test]
fn a_board_reads_the_detail_only_of_threads_with_replies_and_writes_the_same_files() {
    // The first thread that needs its detail gets it last of four.
    let fast = scrape("ed-board-listing", false, Some(999), None);
    let slow = scrape("ed-board-details", true, None, None);

    let mut want: Vec<i64> = board()
        .iter()
        .filter(|t| t["reply_count"] != 0 || t.get("content").is_none())
        .map(|t| t["id"].as_i64().unwrap())
        .collect();
    let mut got = fast.detail_requests.clone();
    want.sort();
    got.sort();
    assert_eq!(got, want);
    assert_eq!(want.len(), 14);
    assert_eq!(slow.detail_requests.len(), 20);

    assert_eq!(fast.files.len(), 20);
    assert_eq!(fast.files, slow.files);
    let events = |run: &Run| -> Vec<String> {
        run.seen
            .files
            .iter()
            .map(|f| serde_json::to_string(f).unwrap())
            .collect()
    };
    assert_eq!(events(&fast), events(&slow));
    assert_eq!(fast.seen.progress, slow.seen.progress);
    // In the listing's order, newest first, whatever order the details came in.
    let numbers: Vec<String> = board()
        .iter()
        .map(|t| format!("{:04}-", t["number"].as_i64().unwrap()))
        .collect();
    let written: Vec<String> = fast
        .seen
        .files
        .iter()
        .map(|f| f.relative_path.rsplit('/').next().unwrap()[..5].to_string())
        .collect();
    assert_eq!(written, numbers);
    let done: Vec<usize> = fast.seen.progress.iter().map(|p| p.0).collect();
    assert_eq!(done, (1..=20).collect::<Vec<_>>());
    assert!(fast.seen.warnings.is_empty(), "{:?}", fast.seen.warnings);
}

#[test]
fn a_cancelled_board_stops_its_workers_and_warns_of_nothing() {
    let run = scrape("ed-board-cancel", true, None, Some(4));
    // A worker that took a thread before the cancel still asks for it.
    assert!(
        run.detail_requests.len() <= 4 + crate::sources::ed::MAX_IN_FLIGHT,
        "{:?}",
        run.detail_requests
    );
    assert!(run.files.len() <= run.detail_requests.len());
    assert!(run.seen.warnings.is_empty(), "{:?}", run.seen.warnings);
}

#[test]
fn a_board_ed_has_not_changed_is_kept_without_reading_a_detail() {
    let dir = Scratch::new("ed-board-incremental");
    let seen = Recorder::default();
    let keyd = serve_board(&dir, false, None, Arc::clone(&seen.1));
    let mut engine = Engine::new(&dir, Box::new(seen.clone()));
    engine.parse_pdfs = false;
    let subject = Subject {
        id: 1,
        code: "COMP30026".into(),
    };
    let details = || {
        keyd.requests()
            .iter()
            .filter(|(h, _)| {
                h["path"]
                    .as_str()
                    .is_some_and(|p| p.starts_with("/api/threads/"))
            })
            .count()
    };

    // The first run saves Ed's region to the profile, and the second writes
    // the links it gives every file, as a change to the board would.
    engine.scrape_ed_threads(&subject, COURSE).unwrap();
    assert_eq!(details(), 14);
    engine.scrape_ed_threads(&subject, COURSE).unwrap();
    let first = tree(&dir.join("courses"));
    let fetched = details();
    assert_eq!(fetched, 28);
    std::mem::take(&mut seen.0.lock().unwrap().files);

    engine.scrape_ed_threads(&subject, COURSE).unwrap();
    assert_eq!(details(), fetched, "a current thread is not read again");
    assert_eq!(tree(&dir.join("courses")), first);
    let again = std::mem::take(&mut seen.0.lock().unwrap().files);
    assert_eq!(again.len(), 20);
    assert!(again.iter().all(|f| f.action == "unchanged"), "{again:?}");
    assert!(again.iter().all(|f| f.source_url.is_some()));

    // A file gone from disk is written again, from its detail.
    let gone = first.keys().find(|k| k.contains("1099-")).unwrap().clone();
    std::fs::remove_file(dir.join("courses").join(&gone)).unwrap();
    engine.scrape_ed_threads(&subject, COURSE).unwrap();
    assert_eq!(details(), fetched + 1);
    assert_eq!(tree(&dir.join("courses")), first);
}
