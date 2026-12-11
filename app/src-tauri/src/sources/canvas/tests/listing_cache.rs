//! Per-course file listing cache, inline image memo, front-page reuse,
//! byte-identical output parity, request counts, and fallback paths.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use super::{answer, rig, Rig, CANVAS};
use crate::sync::{Engine, FileEvent, Reporter, Silent, Subject, SyncOptions};

#[derive(Default)]
struct Capture {
    files: Mutex<Vec<FileEvent>>,
    logs: Mutex<Vec<(String, String, String)>>,
}

struct Spy(Arc<Capture>);

impl Reporter for Spy {
    fn file(&self, file: &FileEvent) {
        self.0.files.lock().unwrap().push(file.clone());
    }
    fn log(&self, level: &str, course: &str, message: &str) {
        self.0
            .logs
            .lock()
            .unwrap()
            .push((level.into(), course.into(), message.into()));
    }
}

fn subject() -> Subject {
    Subject {
        id: 1,
        code: "SUBJ".into(),
    }
}

fn modules_only() -> SyncOptions {
    SyncOptions {
        announcements: false,
        assignments: false,
        ed: false,
        ed_lessons: false,
        ..SyncOptions::default()
    }
}

fn file_json(id: i64, filename: &str, ct: &str, size: usize) -> Value {
    json!({
        "id": id,
        "filename": filename,
        "display_name": filename,
        "content-type": ct,
        "size": size,
        "created_at": "2026-03-01T00:00:00Z",
        "modified_at": format!("2026-03-02T00:{:02}:{:02}Z", (id / 60) % 60, id % 60),
        "updated_at": format!("2026-03-02T00:{:02}:{:02}Z", (id / 60) % 60, id % 60),
    })
}

/// Fixture course: 12 modules, 40 file items (35 unique, 5 repeated across
/// modules, 2 colliding filenames), 10 pages each embedding the same 2 images,
/// and 6 listing-only files.
fn fixture_course(listing_status: u16) -> Rig {
    let mut all_files: Vec<(i64, String, &'static str, Vec<u8>)> = Vec::new();
    // 35 unique module files: ids 101..=135; 101 and 102 collide on "shared.pdf".
    for i in 0..35 {
        let id = 101 + i;
        let name = if i == 0 || i == 1 {
            "shared.pdf".to_string()
        } else {
            format!("doc-{id}.pdf")
        };
        let bytes = format!("%PDF-doc-{id}-payload").into_bytes();
        all_files.push((id, name, "application/pdf", bytes));
    }
    // 6 listing-only files: ids 201..=206.
    for i in 0..6 {
        let id = 201 + i;
        let name = format!("extra-{id}.pdf");
        let bytes = format!("%PDF-extra-{id}").into_bytes();
        all_files.push((id, name, "application/pdf", bytes));
    }
    // 2 inline images: ids 901, 902.
    all_files.push((
        901,
        "banner.png".into(),
        "image/png",
        b"PNG-901-bytes".to_vec(),
    ));
    all_files.push((
        902,
        "logo.jpg".into(),
        "image/jpeg",
        b"JPG-902-bytes".to_vec(),
    ));

    let mut modules = Vec::new();
    let mut next_unique = 0usize;
    let repeats = [101i64, 102, 105, 110, 115];
    for m in 0..12usize {
        let mut items = Vec::new();
        if m < 10 {
            items.push(json!({
                "type": "Page",
                "page_url": format!("page-{}", m + 1),
                "title": format!("Page {}", m + 1),
            }));
        }
        // Distribute 35 unique files: 3 per module for the first 11 modules, 2 in the 12th.
        let take = if m < 11 { 3 } else { 2 };
        for _ in 0..take {
            let id = 101 + next_unique as i64;
            next_unique += 1;
            items.push(json!({
                "type": "File",
                "content_id": id,
                "title": format!("Module file {id}"),
            }));
        }
        // Add 5 repeated file items in modules 7..12 (bringing total file items to 40).
        if m >= 7 {
            let repeat_id = repeats[m - 7];
            items.push(json!({
                "type": "File",
                "content_id": repeat_id,
                "title": format!("Repeat {repeat_id}"),
            }));
        }
        modules.push(json!({
            "name": format!("Week {}", m + 1),
            "position": m + 1,
            "items": items,
        }));
    }

    let modules_json = Value::Array(modules);
    rig(move |header, _| {
        let path = header["path"].as_str().unwrap_or("");
        let find = |id: &str| all_files.iter().find(|f| f.0.to_string() == id);
        let body: Value = if path.starts_with("/api/v1/courses/1?") {
            json!({"name": "Algorithms"})
        } else if path == "/api/v1/courses/1/front_page" {
            json!({"body": "<p>Course home</p>", "created_at": "2026-03-01T00:00:00Z", "updated_at": "2026-03-01T00:00:00Z"})
        } else if path.starts_with("/api/v1/courses/1/modules?") {
            modules_json.clone()
        } else if path.starts_with("/api/v1/courses/1/files?") {
            if listing_status != 200 {
                return answer(listing_status, &[], b"{}");
            }
            Value::Array(
                all_files
                    .iter()
                    .map(|(id, name, ct, bytes)| file_json(*id, name, ct, bytes.len()))
                    .collect(),
            )
        } else if let Some(slug) = path.strip_prefix("/api/v1/courses/1/pages/") {
            // Embed both images via both endpoint shapes (`/courses/1/files/901` and `/files/902`).
            json!({
                "url": slug,
                "title": slug,
                "updated_at": "2026-03-02T00:00:00Z",
                "created_at": "2026-03-01T00:00:00Z",
                "body": "<p>Notes</p>\
                    <img data-api-endpoint=\"/api/v1/courses/1/files/901\" src=\"/courses/1/files/901/preview\" alt=\"b\">\
                    <img data-api-endpoint=\"/api/v1/files/902\" src=\"/courses/1/files/902/preview\" alt=\"l\">"
            })
        } else if let Some(id) = path.strip_prefix("/api/v1/courses/1/files/") {
            match find(id) {
                Some((fid, name, ct, bytes)) => file_json(*fid, name, ct, bytes.len()),
                None => return answer(404, &[], b"{}"),
            }
        } else if let Some(rest) = path.strip_prefix("/api/v1/files/") {
            if let Some(id) = rest.strip_suffix("/public_url") {
                json!({"public_url": format!("/download/{id}")})
            } else {
                match find(rest) {
                    Some((fid, name, ct, bytes)) => file_json(*fid, name, ct, bytes.len()),
                    None => return answer(404, &[], b"{}"),
                }
            }
        } else if let Some(id) = path.strip_prefix("/download/") {
            return match find(id) {
                Some((_, _, ct, bytes)) => answer(200, &[("content-type", ct)], bytes),
                None => answer(404, &[], b""),
            };
        } else {
            panic!("unexpected request: {path}");
        };
        answer(
            200,
            &[("content-type", "application/json")],
            &serde_json::to_vec(&body).unwrap(),
        )
    })
}

fn collect_tree(root: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut out = BTreeMap::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else {
                let rel = path
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .into_owned();
                out.insert(rel, std::fs::read(&path).unwrap());
            }
        }
    }
    out
}

/// Sorted: files download side by side, so events arrive in any order.
fn event_tuples(events: &[FileEvent]) -> Vec<String> {
    let mut out: Vec<String> = events
        .iter()
        .map(|e| serde_json::to_string(e).unwrap())
        .collect();
    out.sort();
    out
}

fn sorted<T: Ord + Clone>(items: &[T]) -> Vec<T> {
    let mut out = items.to_vec();
    out.sort();
    out
}

#[test]
fn fixture_request_counts_drop_all_redundant_file_and_image_metadata_calls() {
    let r = fixture_course(200);
    Engine::new(&r.dir, Box::new(Silent))
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .scrape(&[subject()]);

    let paths = r.paths();
    let listing_reqs = paths
        .iter()
        .filter(|p| p.starts_with("/api/v1/courses/1/files?"))
        .count();
    let per_file_meta = paths
        .iter()
        .filter(|p| {
            (p.starts_with("/api/v1/files/") && !p.ends_with("/public_url"))
                || p.starts_with("/api/v1/courses/1/files/")
        })
        .count();
    let public_urls = paths
        .iter()
        .filter(|p| p.starts_with("/api/v1/files/") && p.ends_with("/public_url"))
        .count();
    let image_downloads = paths
        .iter()
        .filter(|p| p.as_str() == "/download/901" || p.as_str() == "/download/902")
        .count();
    let all_downloads = paths.iter().filter(|p| p.starts_with("/download/")).count();

    assert_eq!(listing_reqs, 1, "one listing request: {paths:?}");
    assert_eq!(
        per_file_meta, 0,
        "zero per-file or image metadata requests: {paths:?}"
    );
    assert_eq!(public_urls, 43, "one /public_url per downloaded file");
    assert_eq!(all_downloads, 43, "35 module + 6 listing-only + 2 images");
    assert_eq!(image_downloads, 2, "2 image downloads, not 20");
    assert_eq!(paths.len(), 100, "exact forward count: {paths:?}");

    // Same fixture with the cache off proves the before-change baseline count.
    let uncached = fixture_course(200);
    Engine::new(&uncached.dir, Box::new(Silent))
        .with_pdf_parsing(false)
        .with_file_listing_cache(false)
        .with_options(modules_only())
        .scrape(&[subject()]);
    let uncached_paths = uncached.paths();
    let uncached_meta = uncached_paths
        .iter()
        .filter(|p| {
            (p.starts_with("/api/v1/files/") && !p.ends_with("/public_url"))
                || p.starts_with("/api/v1/courses/1/files/")
        })
        .count();
    assert_eq!(
        uncached_meta, 56,
        "35 module + 1 still_named + 20 image metadata requests"
    );
    assert_eq!(uncached_paths.len(), 156);
}

#[test]
fn cached_scrape_is_byte_identical_to_uncached_scrape() {
    let cached_rig = fixture_course(200);
    let cached_cap = Arc::new(Capture::default());
    Engine::new(&cached_rig.dir, Box::new(Spy(cached_cap.clone())))
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .scrape(&[subject()]);

    let uncached_rig = fixture_course(200);
    let uncached_cap = Arc::new(Capture::default());
    Engine::new(&uncached_rig.dir, Box::new(Spy(uncached_cap.clone())))
        .with_pdf_parsing(false)
        .with_file_listing_cache(false)
        .with_options(modules_only())
        .scrape(&[subject()]);

    let cached_tree = collect_tree(&cached_rig.dir.join("courses/SUBJ"));
    let uncached_tree = collect_tree(&uncached_rig.dir.join("courses/SUBJ"));
    assert_eq!(
        cached_tree.keys().collect::<BTreeSet<_>>(),
        uncached_tree.keys().collect::<BTreeSet<_>>()
    );
    for (rel, bytes) in &cached_tree {
        assert_eq!(bytes, &uncached_tree[rel], "content mismatch for {rel}");
    }

    let manifest = |dir: &Path| -> Value {
        let raw = std::fs::read_to_string(crate::library::paths::file_manifest_path(dir)).unwrap();
        serde_json::from_str(&raw).unwrap()
    };
    assert_eq!(manifest(&cached_rig.dir), manifest(&uncached_rig.dir));

    let paths_json = |dir: &Path| -> String {
        std::fs::read_to_string(crate::library::paths::file_paths_path(dir)).unwrap()
    };
    assert_eq!(paths_json(&cached_rig.dir), paths_json(&uncached_rig.dir));

    let cached_events = event_tuples(&cached_cap.files.lock().unwrap());
    let uncached_events = event_tuples(&uncached_cap.files.lock().unwrap());
    assert_eq!(cached_events, uncached_events);
    assert_eq!(
        sorted(&cached_cap.logs.lock().unwrap()),
        sorted(&uncached_cap.logs.lock().unwrap())
    );
}

#[test]
fn forbidden_files_tab_falls_back_cleanly_and_requests_listing_once() {
    let cached = fixture_course(403);
    let cached_cap = Arc::new(Capture::default());
    Engine::new(&cached.dir, Box::new(Spy(cached_cap.clone())))
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .scrape(&[subject()]);

    let uncached = fixture_course(403);
    let uncached_cap = Arc::new(Capture::default());
    Engine::new(&uncached.dir, Box::new(Spy(uncached_cap.clone())))
        .with_pdf_parsing(false)
        .with_file_listing_cache(false)
        .with_options(modules_only())
        .scrape(&[subject()]);

    let listing_reqs = cached
        .paths()
        .iter()
        .filter(|p| p.starts_with("/api/v1/courses/1/files?"))
        .count();
    assert_eq!(listing_reqs, 1, "listing is not requested a second time");
    assert_eq!(
        collect_tree(&cached.dir.join("courses/SUBJ")),
        collect_tree(&uncached.dir.join("courses/SUBJ"))
    );
    assert_eq!(
        event_tuples(&cached_cap.files.lock().unwrap()),
        event_tuples(&uncached_cap.files.lock().unwrap())
    );
    assert_eq!(
        sorted(&cached_cap.logs.lock().unwrap()),
        sorted(&uncached_cap.logs.lock().unwrap())
    );
}

#[test]
fn failed_listing_logs_the_same_warning_without_requesting_twice() {
    let cached = fixture_course(500);
    let cached_cap = Arc::new(Capture::default());
    Engine::new(&cached.dir, Box::new(Spy(cached_cap.clone())))
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .scrape(&[subject()]);

    let uncached = fixture_course(500);
    let uncached_cap = Arc::new(Capture::default());
    Engine::new(&uncached.dir, Box::new(Spy(uncached_cap.clone())))
        .with_pdf_parsing(false)
        .with_file_listing_cache(false)
        .with_options(modules_only())
        .scrape(&[subject()]);

    let cached_listing_reqs = cached
        .paths()
        .iter()
        .filter(|p| p.starts_with("/api/v1/courses/1/files?"))
        .count();
    let uncached_listing_reqs = uncached
        .paths()
        .iter()
        .filter(|p| p.starts_with("/api/v1/courses/1/files?"))
        .count();
    assert_eq!(
        cached_listing_reqs, uncached_listing_reqs,
        "failed listing is tried once (with retries), never repeated in the files phase"
    );
    assert_eq!(
        sorted(&cached_cap.logs.lock().unwrap()),
        sorted(&uncached_cap.logs.lock().unwrap())
    );
    assert!(
        cached_cap
            .logs
            .lock()
            .unwrap()
            .iter()
            .any(|(level, _, msg)| level == "warning" && msg.starts_with("files: HTTP 500")),
        "{:?}",
        cached_cap.logs.lock().unwrap()
    );
}

#[test]
fn cross_course_image_and_unlisted_file_fall_back_to_per_file_requests() {
    let r = rig(|header, _| {
        let path = header["path"].as_str().unwrap_or("");
        let body: Value = if path.starts_with("/api/v1/courses/1?") {
            json!({"name": "Subject"})
        } else if path == "/api/v1/courses/1/front_page" {
            json!({"body": ""})
        } else if path.starts_with("/api/v1/courses/1/modules?") {
            json!([{"name": "Week 1", "position": 1, "items": [
                {"type": "Page", "page_url": "p1", "title": "P1"},
                {"type": "Page", "page_url": "p2", "title": "P2"},
                {"type": "File", "content_id": 888, "title": "Hidden folder file"}
            ]}])
        } else if path.starts_with("/api/v1/courses/1/files?") {
            // Complete listing that does not hold file 888 or course 999's image 777.
            json!([file_json(10, "listed.pdf", "application/pdf", 9)])
        } else if path == "/api/v1/courses/1/pages/p1" || path == "/api/v1/courses/1/pages/p2" {
            json!({
                "title": "Page",
                "body": "<img data-api-endpoint=\"/api/v1/courses/999/files/777\" src=\"/courses/999/files/777/preview\" alt=\"x\">"
            })
        } else if path == "/api/v1/courses/999/files/777" {
            file_json(777, "other.png", "image/png", 7)
        } else if path == "/api/v1/files/888" {
            file_json(888, "hidden.pdf", "application/pdf", 10)
        } else if let Some(rest) = path.strip_prefix("/api/v1/files/") {
            if let Some(id) = rest.strip_suffix("/public_url") {
                json!({"public_url": format!("/download/{id}")})
            } else {
                return answer(404, &[], b"{}");
            }
        } else if path == "/download/10" {
            return answer(200, &[("content-type", "application/pdf")], b"%PDF-list");
        } else if path == "/download/777" {
            return answer(200, &[("content-type", "image/png")], b"PNG-777");
        } else if path == "/download/888" {
            return answer(200, &[("content-type", "application/pdf")], b"%PDF-88888");
        } else {
            panic!("unexpected request: {path}");
        };
        answer(
            200,
            &[("content-type", "application/json")],
            &serde_json::to_vec(&body).unwrap(),
        )
    });

    Engine::new(&r.dir, Box::new(Silent))
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .scrape(&[subject()]);

    let paths = r.paths();
    assert_eq!(
        paths
            .iter()
            .filter(|p| p.as_str() == "/api/v1/courses/999/files/777")
            .count(),
        1,
        "cross-course image fetched once via its own endpoint and memoized on p2: {paths:?}"
    );
    assert_eq!(
        paths
            .iter()
            .filter(|p| p.as_str() == "/api/v1/files/888")
            .count(),
        1,
        "file absent from complete listing falls back to per-file endpoint: {paths:?}"
    );
    assert_eq!(
        paths
            .iter()
            .filter(|p| p.as_str() == "/api/v1/files/10")
            .count(),
        0,
        "listed file does not trigger per-file metadata fetch"
    );
    assert!(r.dir.join("courses/SUBJ/Course/Images/777.png").is_file());
    assert!(r.dir.join("courses/SUBJ/Course/Files/hidden.pdf").is_file());
    assert!(r.dir.join("courses/SUBJ/Course/Files/listed.pdf").is_file());
}

#[test]
fn pagination_over_100_files_caches_every_page() {
    let all: Vec<Value> = (1..=105)
        .map(|id| file_json(id, &format!("f-{id}.pdf"), "application/pdf", 8))
        .collect();
    let page1 = Value::Array(all[..100].to_vec());
    let page2 = Value::Array(all[100..].to_vec());

    let r = rig(move |header, _| {
        let path = header["path"].as_str().unwrap_or("");
        if path == "/api/v1/courses/1/files?per_page=100" {
            return answer(
                200,
                &[
                    ("content-type", "application/json"),
                    (
                        "link",
                        &format!(
                            "<{CANVAS}/api/v1/courses/1/files?page=2&per_page=100>; rel=\"next\""
                        ),
                    ),
                ],
                &serde_json::to_vec(&page1).unwrap(),
            );
        }
        let body = if path == "/api/v1/courses/1/files?page=2&per_page=100" {
            page2.clone()
        } else if path.starts_with("/api/v1/courses/1?") {
            json!({"name": "Subject"})
        } else if path == "/api/v1/courses/1/front_page" {
            json!({"body": ""})
        } else if path.starts_with("/api/v1/courses/1/modules?") {
            json!([{"name": "Week 1", "position": 1, "items": [
                {"type": "File", "content_id": 1, "title": "First"},
                {"type": "File", "content_id": 105, "title": "Last"}
            ]}])
        } else if let Some(id) = path
            .strip_prefix("/api/v1/files/")
            .and_then(|rest| rest.strip_suffix("/public_url"))
        {
            json!({"public_url": format!("/download/{id}")})
        } else if path.starts_with("/download/") {
            return answer(200, &[("content-type", "application/pdf")], b"%PDF-123");
        } else {
            panic!("unexpected request: {path}");
        };
        answer(
            200,
            &[("content-type", "application/json")],
            &serde_json::to_vec(&body).unwrap(),
        )
    });

    Engine::new(&r.dir, Box::new(Silent))
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .scrape(&[subject()]);

    let paths = r.paths();
    assert_eq!(
        paths
            .iter()
            .filter(|p| p.starts_with("/api/v1/courses/1/files?"))
            .count(),
        2
    );
    assert_eq!(
        paths
            .iter()
            .filter(|p| p.starts_with("/api/v1/files/") && !p.ends_with("/public_url"))
            .count(),
        0,
        "neither page-1 nor page-2 files need per-file metadata calls: {paths:?}"
    );
    assert!(r.dir.join("courses/SUBJ/Course/Files/f-1.pdf").is_file());
    assert!(r.dir.join("courses/SUBJ/Course/Files/f-105.pdf").is_file());
}

#[test]
fn still_named_rechecks_unlisted_owner_and_trusts_renamed_owner_in_complete_listing() {
    // Owner 500 is recorded for `notes.pdf`, absent from course 1's complete listing
    // (e.g. another course's file), and Canvas still says 500 is named `notes.pdf`.
    let r = rig(|header, _| {
        let path = header["path"].as_str().unwrap_or("");
        let body = if path.starts_with("/api/v1/courses/1?") {
            json!({"name": "Subject"})
        } else if path == "/api/v1/courses/1/front_page" {
            json!({"body": ""})
        } else if path.starts_with("/api/v1/courses/1/modules?") {
            json!([{"name": "Week 1", "position": 1, "items": [
                {"type": "File", "content_id": 501, "title": "New notes"},
                {"type": "File", "content_id": 601, "title": "Renamed collision"}
            ]}])
        } else if path.starts_with("/api/v1/courses/1/files?") {
            json!([
                file_json(501, "notes.pdf", "application/pdf", 10),
                // Owner 600 was renamed to `old-slides.pdf`, so 601 takes `slides.pdf` without asking Canvas.
                file_json(600, "old-slides.pdf", "application/pdf", 10),
                file_json(601, "slides.pdf", "application/pdf", 10)
            ])
        } else if path == "/api/v1/files/500" {
            file_json(500, "notes.pdf", "application/pdf", 10)
        } else if let Some(id) = path
            .strip_prefix("/api/v1/files/")
            .and_then(|rest| rest.strip_suffix("/public_url"))
        {
            json!({"public_url": format!("/download/{id}")})
        } else if path.starts_with("/download/") {
            return answer(200, &[("content-type", "application/pdf")], b"%PDF-12345");
        } else {
            panic!("unexpected request: {path}");
        };
        answer(
            200,
            &[("content-type", "application/json")],
            &serde_json::to_vec(&body).unwrap(),
        )
    });

    // Seed file-paths.json with recorded owners 500 (unlisted) and 600 (renamed in listing).
    let paths_file = crate::library::paths::file_paths_path(&r.dir);
    std::fs::create_dir_all(paths_file.parent().unwrap()).unwrap();
    std::fs::write(
        &paths_file,
        serde_json::to_string(&json!({
            "courses/subj/course/files/notes.pdf": 500,
            "courses/subj/course/files/slides.pdf": 600,
        }))
        .unwrap(),
    )
    .unwrap();

    Engine::new(&r.dir, Box::new(Silent))
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .scrape(&[subject()]);

    let paths = r.paths();
    assert_eq!(
        paths
            .iter()
            .filter(|p| p.as_str() == "/api/v1/files/500")
            .count(),
        1,
        "absent owner is verified with Canvas, not assumed deleted: {paths:?}"
    );
    assert_eq!(
        paths
            .iter()
            .filter(|p| p.as_str() == "/api/v1/files/600")
            .count(),
        0,
        "renamed owner in complete listing needs no per-file check: {paths:?}"
    );
    assert!(
        r.dir
            .join("courses/SUBJ/Course/Files/notes-501.pdf")
            .is_file(),
        "500 still owns notes.pdf, so 501 takes its suffixed path"
    );
    assert!(
        r.dir.join("courses/SUBJ/Course/Files/slides.pdf").is_file(),
        "600 gave up slides.pdf, so 601 takes the plain path"
    );
}

#[test]
fn image_re_downloads_when_deleted_from_disk_and_skips_when_manifest_matches() {
    let r = rig(|header, _| {
        let path = header["path"].as_str().unwrap_or("");
        let body = if path.starts_with("/api/v1/courses/1?") {
            json!({"name": "Subject"})
        } else if path == "/api/v1/courses/1/front_page" {
            json!({"body": "<img data-api-endpoint=\"/api/v1/courses/1/files/901\" src=\"/courses/1/files/901/preview\" alt=\"b\">"})
        } else if path.starts_with("/api/v1/courses/1/modules?") {
            json!([])
        } else if path.starts_with("/api/v1/courses/1/files?") {
            json!([file_json(901, "banner.png", "image/png", 13)])
        } else if path == "/api/v1/files/901/public_url" {
            json!({"public_url": "/download/901"})
        } else if path == "/download/901" {
            return answer(200, &[("content-type", "image/png")], b"PNG-901-bytes");
        } else {
            panic!("unexpected request: {path}");
        };
        answer(
            200,
            &[("content-type", "application/json")],
            &serde_json::to_vec(&body).unwrap(),
        )
    });

    let run = || {
        Engine::new(&r.dir, Box::new(Silent))
            .with_pdf_parsing(false)
            .with_options(modules_only())
            .scrape(&[subject()]);
    };
    let dl_count = || {
        r.paths()
            .iter()
            .filter(|p| p.as_str() == "/download/901")
            .count()
    };

    run();
    assert_eq!(dl_count(), 1);
    run();
    assert_eq!(dl_count(), 1, "manifest + on_disk skips re-download");
    std::fs::remove_file(r.dir.join("courses/SUBJ/Course/Images/901.png")).unwrap();
    run();
    assert_eq!(dl_count(), 2, "missing file on disk triggers re-download");
}

#[test]
fn front_page_in_a_module_writes_the_page_file_without_fetching_it_twice() {
    let r = rig(|header, _| {
        let path = header["path"].as_str().unwrap_or("");
        let body = if path.starts_with("/api/v1/courses/1?") {
            json!({"name": "Subject"})
        } else if path == "/api/v1/courses/1/front_page" {
            json!({
                "url": "welcome",
                "title": "Welcome",
                "body": "<p>Hello from front page</p>",
                "created_at": "2026-10-01T00:00:00Z",
                "updated_at": "2026-10-02T00:00:00Z"
            })
        } else if path.starts_with("/api/v1/courses/1/modules?") {
            json!([{"name": "Week 1", "position": 1, "items": [
                {"type": "Page", "page_url": "welcome", "title": "Welcome"}
            ]}])
        } else if path.starts_with("/api/v1/courses/1/files?") {
            json!([])
        } else {
            panic!("unexpected request: {path}");
        };
        answer(
            200,
            &[("content-type", "application/json")],
            &serde_json::to_vec(&body).unwrap(),
        )
    });

    Engine::new(&r.dir, Box::new(Silent))
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .scrape(&[subject()]);

    let paths = r.paths();
    assert!(
        !paths.iter().any(|p| p == "/api/v1/courses/1/pages/welcome"),
        "front page must not be fetched a second time: {paths:?}"
    );
    let home = std::fs::read_to_string(r.dir.join("courses/SUBJ/Course/home.md")).unwrap();
    assert!(home.contains("Hello from front page"), "{home}");
    let page = std::fs::read_to_string(r.dir.join("courses/SUBJ/Course/Pages/welcome.md")).unwrap();
    assert!(page.contains("# Welcome"), "{page}");
    assert!(page.contains("Hello from front page"), "{page}");
    let toc =
        std::fs::read_to_string(r.dir.join("courses/SUBJ/Course/Modules/01-week-1.md")).unwrap();
    assert!(toc.contains("[Welcome](../Pages/welcome.md)"), "{toc}");
}
