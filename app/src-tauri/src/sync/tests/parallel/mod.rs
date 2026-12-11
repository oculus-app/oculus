//! Several courses scraped at once against one fake Canvas: six courses with
//! modules, ten pages sharing an inline image, an image whose download fails,
//! colliding file names, an Office file, a spreadsheet, a download that
//! fails, a locked file, one over the size cap, module items the walk skips,
//! announcements and assignments,
//! one course whose file listing answers 403, and every request delayed
//! 1–20 ms by a seeded generator. Each run gets its own data dir and fake
//! oculus-keyd. With `Twists::ed`, each course also has an Ed board and
//! lessons (`ed_board`).

mod budget;
mod ed_beside;
mod ed_board;
mod equivalence;
mod stops;

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};

use crate::sources::ed::{Ed, Pacer};
use crate::sync::{
    Engine, FileEvent, FileFailed, FileStart, Progress, Reporter, Subject, SyncOptions,
};
use crate::test_support::{FakeKeyd, FakeServer, Scratch};

pub(super) const COURSES: i64 = 6;
/// Its file listing answers 403, so every file is described one by one.
const HIDDEN_FILES: i64 = 4;

pub(super) fn code(course: i64) -> String {
    format!("C{course}_2026_SM1")
}

pub(super) fn subjects() -> Vec<Subject> {
    (1..=COURSES)
        .map(|id| Subject { id, code: code(id) })
        .collect()
}

/// What the fake Canvas does besides answering.
#[derive(Default, Clone)]
pub(super) struct Twists {
    pub seed: u64,
    /// Paths answered once with a rate-limit 403 before the real answer.
    pub throttle_once: Vec<String>,
    /// A course whose every request is refused with a failed sign-in.
    pub refuse_course: Option<i64>,
    /// Paths answered 500 for their first three requests: one `Canvas::get`
    /// and its two retries.
    pub fail_thrice: Vec<String>,
    /// Every request after this many downloads is refused with a failed
    /// sign-in.
    pub expire_after_downloads: Option<usize>,
    /// Each course has an Ed board and lessons, and keyd an Ed session.
    pub ed: bool,
    /// A course's modules listing is answered only once its Ed phase has
    /// sent a request (or after ten seconds, counted in `Rig::unheld`).
    pub modules_wait_for_ed: bool,
}

/// Everything the reporter saw, in arrival order.
#[derive(Default)]
pub(super) struct Seen {
    /// `(subject id, event)` for every file start, file and failure.
    pub events: Mutex<Vec<(i64, String)>>,
    pub files: Mutex<Vec<FileEvent>>,
    pub progress: Mutex<Vec<Progress>>,
    /// Every `(completed, total)` subject count, in order.
    pub subjects: Mutex<Vec<(usize, usize)>>,
    pub logs: Mutex<Vec<(String, String, String)>>,
    pub expired: Mutex<Vec<String>>,
    pub cancel: AtomicBool,
    /// Cancels the run once this many file events have arrived (0: never).
    pub cancel_after_files: AtomicUsize,
}

pub(super) struct Spy(pub Arc<Seen>);

impl Reporter for Spy {
    fn progress(&self, p: &Progress) {
        self.0.progress.lock().unwrap().push(p.clone());
    }
    fn subjects(&self, done: usize, total: usize) {
        self.0.subjects.lock().unwrap().push((done, total));
    }
    fn file_start(&self, f: &FileStart) {
        self.0
            .events
            .lock()
            .unwrap()
            .push((f.subject_id, format!("start {}", f.relative_path)));
    }
    fn file(&self, f: &FileEvent) {
        let event = serde_json::to_string(f).unwrap();
        self.0.events.lock().unwrap().push((f.subject_id, event));
        let mut files = self.0.files.lock().unwrap();
        files.push(f.clone());
        let after = self.0.cancel_after_files.load(Ordering::SeqCst);
        if after > 0 && files.len() >= after {
            self.0.cancel.store(true, Ordering::SeqCst);
        }
    }
    fn file_failed(&self, f: &FileFailed) {
        self.0
            .events
            .lock()
            .unwrap()
            .push((f.subject_id, format!("failed {}", f.relative_path)));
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
    }
}

/// One course's Canvas file: id, name, content type, bytes.
type Remote = (i64, String, &'static str, Vec<u8>);

/// Declared by `huge.pdf`, which is never downloaded.
const OVER_CAP: u64 = crate::sync::MAX_FILE_BYTES + 1;

fn remote_files(course: i64) -> Vec<Remote> {
    let id = |n: i64| course * 100 + n;
    vec![
        (id(10), "broken.pdf".into(), "application/pdf", pdf(id(10))),
        (id(11), "locked.pdf".into(), "application/pdf", pdf(id(11))),
        (id(12), "huge.pdf".into(), "application/pdf", pdf(id(12))),
        (
            id(13),
            "broken.png".into(),
            "image/png",
            format!("PNG-{}", id(13)).into_bytes(),
        ),
        (id(1), "notes.pdf".into(), "application/pdf", pdf(id(1))),
        (id(2), "notes.pdf".into(), "application/pdf", pdf(id(2))),
        (
            id(5),
            "deck.pptx".into(),
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            format!("PPTX-{}", id(5)).into_bytes(),
        ),
        (
            id(6),
            "marks.csv".into(),
            "text/csv",
            format!("name,mark\nada,{}\n", id(6)).into_bytes(),
        ),
        (id(7), "extra.pdf".into(), "application/pdf", pdf(id(7))),
        (
            id(9),
            "banner.png".into(),
            "image/png",
            format!("PNG-{}", id(9)).into_bytes(),
        ),
    ]
}

pub(super) fn pdf(id: i64) -> Vec<u8> {
    format!("%PDF-1.4 file {id}").into_bytes()
}

fn file_json((id, name, ct, bytes): &Remote) -> Value {
    let mut info = json!({
        "id": id,
        "filename": name,
        "display_name": name,
        "content-type": ct,
        "size": bytes.len(),
        "created_at": "2026-03-01T00:00:00Z",
        "modified_at": format!("2026-03-02T00:00:{:02}Z", id % 60),
        "updated_at": format!("2026-03-02T00:00:{:02}Z", id % 60),
    });
    match name.as_str() {
        "locked.pdf" => {
            info["locked_for_user"] = json!(true);
            info["lock_info"] = json!({"unlock_at": "2026-12-01T00:00:00Z"});
        }
        "huge.pdf" => info["size"] = json!(OVER_CAP),
        _ => {}
    }
    info
}

/// Canvas courses whose Ed phase has sent a request, and the condvar a held
/// modules listing waits on.
type EdSeen = (Mutex<BTreeSet<i64>>, std::sync::Condvar);

pub(super) fn reply(status: u16, headers: &[(&str, &str)], body: &[u8]) -> (Value, Vec<u8>) {
    let headers: Vec<[&str; 2]> = headers.iter().map(|(k, v)| [*k, *v]).collect();
    (json!({"status": status, "headers": headers}), body.to_vec())
}

fn json_reply(body: &Value) -> (Value, Vec<u8>) {
    reply(
        200,
        &[
            ("content-type", "application/json"),
            ("x-rate-limit-remaining", "650"),
        ],
        &serde_json::to_vec(body).unwrap(),
    )
}

/// The course a Canvas path belongs to, by its course or file id.
fn course_of(path: &str) -> Option<i64> {
    let digits = |s: &str| -> Option<i64> {
        s.split(|c: char| !c.is_ascii_digit())
            .next()
            .and_then(|n| n.parse().ok())
    };
    if let Some(rest) = path.split("/courses/").nth(1) {
        return digits(rest);
    }
    ["/api/v1/files/", "/download/"]
        .iter()
        .find_map(|p| path.strip_prefix(p))
        .and_then(digits)
        .map(|id| id / 100)
}

/// One course's answer for `path`, or `None` for a path it does not serve.
fn serve(course: i64, path: &str) -> Option<(Value, Vec<u8>)> {
    let files = remote_files(course);
    let find = |id: &str| files.iter().find(|f| f.0.to_string() == id);
    let img = course * 100 + 9;
    let base = format!("/api/v1/courses/{course}");
    let body = if path.starts_with(&format!("{base}?")) {
        json!({"name": format!("Course {course}"), "syllabus_body": format!("<p>Syllabus {course}</p>")})
    } else if path == format!("{base}/front_page") {
        json!({"url": "home", "title": "Home", "body": format!("<p>Home {course}</p>"),
               "created_at": "2026-03-01T00:00:00Z", "updated_at": "2026-03-01T00:00:00Z"})
    } else if path.starts_with(&format!("{base}/discussion_topics?")) {
        json!([
            {"id": course * 10 + 1, "title": "Welcome", "message": format!("<p>Hello {course}</p>"),
             "posted_at": "2026-03-01T00:00:00Z", "created_at": "2026-03-01T00:00:00Z"},
            {"id": course * 10 + 2, "title": "Week 2", "message": "<p>Readings are up</p>",
             "posted_at": "2026-03-08T00:00:00Z", "created_at": "2026-03-08T00:00:00Z"}
        ])
    } else if path.starts_with(&format!("{base}/quizzes?")) {
        json!([])
    } else if path.starts_with(&format!("{base}/assignments?")) {
        json!([{"id": course * 10 + 5, "name": "Essay", "description": "<p>Write it</p>",
                "created_at": "2026-03-01T00:00:00Z", "updated_at": "2026-03-01T00:00:00Z"}])
    } else if path.starts_with(&format!("{base}/modules?")) {
        let file = |n: i64, title: &str| json!({"type": "File", "content_id": course * 100 + n, "title": title});
        let page =
            |slug: &str, title: &str| json!({"type": "Page", "page_url": slug, "title": title});
        let shared: Vec<Value> = (3..=10)
            .map(|n| page(&format!("page-{n}"), &format!("Page {n}")))
            .collect();
        json!([
            {"name": "Week 1", "position": 1, "items": [
                page("page-1", "Page 1"), file(1, "Notes"), file(5, "Deck"),
                file(10, "Broken"), file(11, "Locked")
            ]},
            {"name": "Week 2", "position": 2, "items": [
                page("page-2", "Page 2"), file(2, "More notes"), file(6, "Marks"),
                file(12, "Huge"), page("home", "Home"),
                {"type": "File", "title": "Nowhere"}, file(1, "Notes again")
            ]},
            {"name": "Week 3", "position": 3, "items": shared}
        ])
    } else if path.starts_with(&format!("{base}/files?")) {
        if course == HIDDEN_FILES {
            return Some(reply(
                403,
                &[("content-type", "application/json")],
                b"{\"status\":\"unauthorized\"}",
            ));
        }
        Value::Array(files.iter().map(file_json).collect())
    } else if let Some(slug) = path.strip_prefix(&format!("{base}/pages/")) {
        let extra = if slug == "page-2" {
            let broken = course * 100 + 13;
            format!(
                "<p><a href=\"/courses/{course}/files/{}\">Extra</a></p>\
                 <img data-api-endpoint=\"/api/v1/courses/{course}/files/{broken}\" \
                 src=\"/courses/{course}/files/{broken}/preview\" alt=\"x\">",
                course * 100 + 7
            )
        } else {
            String::new()
        };
        json!({"url": slug, "title": slug, "created_at": "2026-03-01T00:00:00Z", "updated_at": "2026-03-02T00:00:00Z",
               "body": format!("<p>Notes {course}</p><img data-api-endpoint=\"/api/v1/courses/{course}/files/{img}\" src=\"/courses/{course}/files/{img}/preview\" alt=\"b\">{extra}")})
    } else if let Some(id) = path.strip_prefix(&format!("{base}/files/")) {
        file_json(find(id)?)
    } else if let Some(rest) = path.strip_prefix("/api/v1/files/") {
        match rest.strip_suffix("/public_url") {
            Some(id) => json!({"public_url": format!("/download/{id}")}),
            None => file_json(find(rest)?),
        }
    } else {
        let (_, name, ct, bytes) = find(path.strip_prefix("/download/")?)?;
        if name.starts_with("broken.") {
            return Some(reply(500, &[], b"{}"));
        }
        return Some(reply(200, &[("content-type", ct)], bytes));
    };
    Some(json_reply(&body))
}

pub(super) struct Rig {
    pub dir: Scratch,
    pub keyd: FakeKeyd,
    pub seen: Arc<Seen>,
    /// Paths the fake Canvas does not serve.
    pub unexpected: Arc<Mutex<Vec<String>>>,
    /// Modules listings answered without waiting for their course's Ed.
    pub unheld: Arc<AtomicUsize>,
    /// Serves the PDF slides while the rig lives.
    _slides: Option<FakeServer>,
    ed: bool,
}

impl Rig {
    pub fn new(name: &str, twists: Twists) -> Self {
        let dir = Scratch::new(name);
        crate::sources::institution::save(&dir, &crate::sources::institution::unimelb()).unwrap();
        let slides = twists.ed.then(ed_board::slide_server);
        let slide_origin = slides.as_ref().map(FakeServer::origin);
        if twists.ed {
            let state = crate::library::paths::state_dir(&dir);
            std::fs::create_dir_all(&state).unwrap();
            let launched = serde_json::to_vec(&ed_board::launched()).unwrap();
            std::fs::write(state.join("ed-courses.json"), launched).unwrap();
        }
        let ed_seen: Arc<EdSeen> = Arc::default();
        let unheld = Arc::new(AtomicUsize::new(0));
        let unheld_count = Arc::clone(&unheld);
        let unexpected = Arc::new(Mutex::new(Vec::new()));
        let seen_paths = Arc::clone(&unexpected);
        let rng = Mutex::new(twists.seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        let throttled = Mutex::new(BTreeSet::new());
        let failed: Mutex<BTreeMap<String, usize>> = Mutex::default();
        let downloads = AtomicUsize::new(0);
        let keyd = FakeKeyd::start_concurrent(&dir, move |header, _| {
            if header["op"] != "forward" {
                return (
                    json!({"canvas": true, "sso": false, "ed": twists.ed, "authenticated": true, "signed_out": false}),
                    vec![],
                );
            }
            let delay = {
                let mut x = rng.lock().unwrap();
                *x ^= *x << 13;
                *x ^= *x >> 7;
                *x ^= *x << 17;
                1 + *x % 20
            };
            std::thread::sleep(Duration::from_millis(delay));
            let path = header["path"].as_str().unwrap_or("").to_string();
            if header["secret"] == "ed" {
                if let Some(course) = ed_board::course_of(&path) {
                    let (courses, changed) = &*ed_seen;
                    courses.lock().unwrap().insert(course);
                    changed.notify_all();
                }
                let origin = slide_origin.as_deref().unwrap_or("");
                return ed_board::serve(&path, origin).unwrap_or_else(|| {
                    seen_paths.lock().unwrap().push(path);
                    reply(404, &[], b"{}")
                });
            }
            let course = course_of(&path);
            if twists.modules_wait_for_ed && path.contains("/modules?") {
                let (courses, changed) = &*ed_seen;
                let wanted = course.unwrap_or(0);
                let waited = changed
                    .wait_timeout_while(courses.lock().unwrap(), Duration::from_secs(10), |c| {
                        !c.contains(&wanted)
                    })
                    .unwrap();
                if waited.1.timed_out() {
                    unheld_count.fetch_add(1, Ordering::SeqCst);
                }
            }
            let expired = twists
                .expire_after_downloads
                .is_some_and(|n| downloads.load(Ordering::SeqCst) >= n);
            if path.starts_with("/download/") {
                downloads.fetch_add(1, Ordering::SeqCst);
            }
            if expired || (course.is_some() && course == twists.refuse_course) {
                let (mut header, body) = reply(401, &[], b"{}");
                header["signin"] =
                    json!({"result": "error", "code": "paused", "detail": "a bad password"});
                return (header, body);
            }
            if twists.throttle_once.contains(&path)
                && throttled.lock().unwrap().insert(path.clone())
            {
                return reply(
                    403,
                    &[("content-type", "text/plain")],
                    b"403 Forbidden (Rate Limit Exceeded)",
                );
            }
            if twists.fail_thrice.contains(&path) {
                let mut failed = failed.lock().unwrap();
                let count = failed.entry(path.clone()).or_default();
                *count += 1;
                if *count <= 3 {
                    return reply(500, &[], b"{}");
                }
            }
            match course.and_then(|c| serve(c, &path)) {
                Some(answer) => answer,
                None => {
                    seen_paths.lock().unwrap().push(path);
                    reply(404, &[], b"{}")
                }
            }
        });
        Rig {
            dir,
            keyd,
            seen: Arc::new(Seen::default()),
            unexpected,
            unheld,
            _slides: slides,
            ed: twists.ed,
        }
    }

    /// Courses `workers` at a time, with the run's download pool and each
    /// course's prefetch; Ed paced on its own virtual clock.
    pub fn engine(&self, workers: usize) -> Engine {
        let engine = Engine::new(&self.dir, Box::new(Spy(Arc::clone(&self.seen))))
            .with_pdf_parsing(false)
            .with_options(SyncOptions {
                ed: self.ed,
                ed_lessons: self.ed,
                ..SyncOptions::default()
            })
            .with_office_converter(|bytes, ext| {
                Ok(format!("%PDF-1.4 converted {ext} {}", bytes.len()).into_bytes())
            })
            .with_courses_in_flight(workers);
        self.pace_ed(engine, Pacer::for_tests())
    }

    /// Where the PDF slides are served, which `file-manifest.json` records.
    pub fn slide_origin(&self) -> String {
        self._slides
            .as_ref()
            .map(FakeServer::origin)
            .unwrap_or_default()
    }

    /// `engine` with its Ed requests waiting at `pacer`.
    pub fn pace_ed(&self, mut engine: Engine, pacer: Arc<Pacer>) -> Engine {
        let ed = std::mem::replace(&mut engine.ed, Ed::open(&self.dir));
        engine.ed = ed.with_pacer(pacer);
        engine
    }

    /// Every Ed path requested, in arrival order.
    pub fn ed_paths(&self) -> Vec<String> {
        self.keyd
            .requests()
            .into_iter()
            .filter(|(h, _)| h["op"] == "forward" && h["secret"] == "ed")
            .map(|(h, _)| h["path"].as_str().unwrap_or("").to_string())
            .collect()
    }

    /// One course at a time, every file downloaded on its course's thread
    /// as it is decided, and nothing requested ahead.
    pub fn sequential_engine(&self) -> Engine {
        self.engine(1)
            .with_download_workers(0)
            .with_prefetch_workers(0)
    }

    /// Every Canvas path requested, in arrival order.
    pub fn paths(&self) -> Vec<String> {
        self.keyd
            .requests()
            .into_iter()
            .filter(|(h, _)| h["op"] == "forward" && h["secret"] != "ed")
            .map(|(h, _)| h["path"].as_str().unwrap_or("").to_string())
            .collect()
    }

    /// Every file under `courses/`, symlinks as their targets.
    pub fn tree(&self) -> BTreeMap<String, Vec<u8>> {
        collect_tree(&self.dir.join("courses"))
    }

    /// How often Canvas was asked for `path`.
    pub fn asked(&self, path: &str) -> usize {
        self.paths().iter().filter(|p| *p == path).count()
    }

    /// Fails unless nothing half-written is left and every manifest entry's
    /// file is on disk: a placed file by `file-paths.json`, else an image.
    pub fn assert_consistent(&self) {
        let mut stack = vec![self.dir.to_path_buf()];
        while let Some(dir) = stack.pop() {
            for entry in std::fs::read_dir(&dir).unwrap().flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                assert!(
                    !name.ends_with(".tmp") && !name.ends_with(".part"),
                    "left behind: {}",
                    entry.path().display()
                );
                if entry.file_type().unwrap().is_dir() {
                    stack.push(entry.path());
                }
            }
        }
        let manifest: BTreeMap<String, Value> =
            serde_json::from_slice(&self.manifest()).unwrap_or_default();
        let placed: BTreeMap<String, i64> =
            serde_json::from_slice(&self.file_paths()).unwrap_or_default();
        let tree = self.tree();
        let on_disk = |folded: &str| {
            tree.keys()
                .any(|k| format!("courses/{k}").to_lowercase() == folded)
        };
        for id in manifest.keys() {
            let id_num: i64 = id.parse().unwrap();
            let image = tree
                .keys()
                .any(|k| k.contains(&format!("/Course/Images/{id}.")));
            let file = placed
                .iter()
                .any(|(path, owner)| *owner == id_num && on_disk(path));
            assert!(image || file, "manifest holds {id} with nothing on disk");
        }
    }

    pub fn state_file(&self, path: &Path) -> Vec<u8> {
        std::fs::read(path).unwrap_or_default()
    }

    pub fn manifest(&self) -> Vec<u8> {
        self.state_file(&crate::library::paths::file_manifest_path(&self.dir))
    }

    pub fn file_paths(&self) -> Vec<u8> {
        self.state_file(&crate::library::paths::file_paths_path(&self.dir))
    }

    /// Each course's events in the order it sent them.
    pub fn per_course(&self) -> BTreeMap<i64, Vec<String>> {
        let mut out: BTreeMap<i64, Vec<String>> = BTreeMap::new();
        for (course, event) in self.seen.events.lock().unwrap().iter() {
            out.entry(*course).or_default().push(event.clone());
        }
        out
    }

    /// [`Rig::per_course`], each course's sorted: its files download side
    /// by side, so their events interleave.
    pub fn per_course_sorted(&self) -> BTreeMap<i64, Vec<String>> {
        let mut out = self.per_course();
        for events in out.values_mut() {
            events.sort();
        }
        out
    }
}

fn collect_tree(root: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut out = BTreeMap::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let rel = crate::library::paths::slash_path(path.strip_prefix(root).unwrap());
            let kind = entry.file_type().unwrap();
            if kind.is_symlink() {
                // A Windows junction's target is absolute, so name the data dir.
                let target = std::fs::read_link(&path).unwrap();
                let target = target.display().to_string();
                let home = root.parent().unwrap().display().to_string();
                let target = target.replace(&home, "<data>");
                out.insert(rel, format!("-> {target}").into_bytes());
            } else if kind.is_dir() {
                stack.push(path);
            } else {
                out.insert(rel, std::fs::read(&path).unwrap());
            }
        }
    }
    out
}
