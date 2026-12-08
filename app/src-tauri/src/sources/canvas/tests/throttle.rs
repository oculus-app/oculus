//! Throttle detection, transport retries, tracing, and phase-level recovery.

use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use crate::sources::canvas::{CanvasError, SessionProbe};
use crate::sync::trace::Trace;
use crate::sync::{Engine, Reporter, Subject, SyncOptions};
use crate::test_support::Scratch;

use super::{answer, rig, CANVAS};

fn throttle_403() -> (Value, Vec<u8>) {
    answer(
        403,
        &[("content-type", "text/plain")],
        b"403 Forbidden (Rate Limit Exceeded)",
    )
}

fn permission_403() -> (Value, Vec<u8>) {
    answer(
        403,
        &[
            ("content-type", "application/json"),
            ("x-rate-limit-remaining", "650.0"),
        ],
        br#"{"status":"unauthorized","errors":[{"message":"user not authorised"}]}"#,
    )
}

#[derive(Default)]
struct SpyLogs(Arc<Mutex<Vec<(String, String, String)>>>);

impl Reporter for SpyLogs {
    fn log(&self, level: &str, course: &str, message: &str) {
        self.0
            .lock()
            .unwrap()
            .push((level.into(), course.into(), message.into()));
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

#[test]
fn rate_limit_headers_reach_hop_and_res() {
    let r = rig(|h, _| match h["path"].as_str().unwrap() {
        "/ok" => answer(
            200,
            &[
                ("x-rate-limit-remaining", " 684.25 "),
                ("x-request-cost", "0.18"),
            ],
            b"{}",
        ),
        "/absent" => answer(200, &[], b"{}"),
        "/bad" => answer(
            200,
            &[
                ("x-rate-limit-remaining", "not-a-number"),
                ("x-request-cost", "NaN"),
            ],
            b"{}",
        ),
        _ => answer(
            200,
            &[
                ("x-rate-limit-remaining", "inf"),
                ("x-request-cost", "-inf"),
            ],
            b"{}",
        ),
    });

    let ok = r.canvas.get("/ok").unwrap();
    assert_eq!(ok.rate_limit_remaining, Some(684.25));
    assert_eq!(ok.request_cost, Some(0.18));

    let absent = r.canvas.get("/absent").unwrap();
    assert_eq!(absent.rate_limit_remaining, None);
    assert_eq!(absent.request_cost, None);

    let bad = r.canvas.get("/bad").unwrap();
    assert_eq!(bad.rate_limit_remaining, None);
    assert_eq!(bad.request_cost, None);

    let inf = r.canvas.get("/inf").unwrap();
    assert_eq!(inf.rate_limit_remaining, None);
    assert_eq!(inf.request_cost, None);
}

#[test]
fn throttle_403_mid_get_all_returns_full_list_and_expected_forwards() {
    let page2_hits = AtomicUsize::new(0);
    let r = rig(move |h, _| match h["path"].as_str().unwrap() {
        "/api/v1/items?page=1" => answer(
            200,
            &[
                (
                    "link",
                    &format!("<{CANVAS}/api/v1/items?page=2>; rel=\"next\""),
                ),
                ("x-rate-limit-remaining", "690"),
            ],
            b"[1,2]",
        ),
        "/api/v1/items?page=2" => {
            if page2_hits.fetch_add(1, Ordering::SeqCst) < 2 {
                throttle_403()
            } else {
                answer(200, &[("x-rate-limit-remaining", "600")], b"[3,4]")
            }
        }
        other => panic!("unexpected {other}"),
    });

    let items = r.canvas.get_all("/api/v1/items?page=1").unwrap();
    assert_eq!(items, vec![json!(1), json!(2), json!(3), json!(4)]);
    assert_eq!(
        r.paths(),
        vec![
            "/api/v1/items?page=1",
            "/api/v1/items?page=2",
            "/api/v1/items?page=2",
            "/api/v1/items?page=2",
        ]
    );
}

#[test]
fn permission_403_with_positive_remaining_is_not_retried_in_get_all() {
    let r = rig(|h, _| match h["path"].as_str().unwrap() {
        "/a" => answer(
            200,
            &[("link", &format!("<{CANVAS}/b>; rel=\"next\""))],
            b"[1]",
        ),
        "/b" => permission_403(),
        other => panic!("unexpected {other}"),
    });

    assert_eq!(r.canvas.get_all("/a").unwrap(), vec![json!(1)]);
    assert_eq!(r.paths(), vec!["/a", "/b"]);
}

#[test]
fn status_429_and_zero_remaining_403_are_retried_like_body_throttle() {
    let step = AtomicUsize::new(0);
    let r = rig(move |_, _| match step.fetch_add(1, Ordering::SeqCst) {
        0 => answer(429, &[("retry-after", "3")], b"too many requests"),
        1 => answer(403, &[("x-rate-limit-remaining", "0")], b"{}"),
        2 => answer(403, &[("x-rate-limit-remaining", "-12.5")], b"{}"),
        3 => answer(403, &[], b"rate limit exceeded"),
        _ => answer(200, &[("x-rate-limit-remaining", "650")], b"\"ok\""),
    });

    assert_eq!(r.canvas.get_json("/api/v1/x").unwrap(), json!("ok"));
    assert_eq!(r.paths().len(), 5);
}

#[test]
fn eight_throttles_in_a_row_fail_with_throttled_error() {
    let r = rig(|_, _| throttle_403());
    let err = r.canvas.get("/api/v1/courses").unwrap_err();
    assert_eq!(err, CanvasError::Throttled);
    assert!(
        err.to_string().to_lowercase().contains("limiting requests"),
        "{err}"
    );
    assert_eq!(r.paths().len(), 8);
    assert!(r.canvas.expired().is_none());
    assert!(matches!(r.canvas.probe(), SessionProbe::Unreachable(_)));
}

#[test]
fn post_throttled_is_retried_and_succeeds() {
    let tries = AtomicUsize::new(0);
    let r = rig(move |h, body| {
        assert_eq!(h["method"], "POST");
        assert_eq!(body, b"lti=1");
        if tries.fetch_add(1, Ordering::SeqCst) < 2 {
            answer(429, &[], b"slow down")
        } else {
            answer(200, &[("x-rate-limit-remaining", "680")], b"launched")
        }
    });

    let url = r
        .canvas
        .resolve("/courses/1/external_tools/launch")
        .unwrap();
    let hop = r
        .canvas
        .hop(
            "POST",
            &url,
            &[("content-type", "application/x-www-form-urlencoded")],
            b"lti=1",
        )
        .unwrap();
    assert_eq!(hop.status, 200);
    assert_eq!(hop.body, b"launched");
    assert_eq!(r.forwards().len(), 3);
}

#[test]
fn streamed_download_retries_throttles_and_respects_permission_403() {
    let tries = AtomicUsize::new(0);
    let r = rig(move |h, _| match h["path"].as_str().unwrap() {
        "/throttled-then-ok" => match tries.fetch_add(1, Ordering::SeqCst) {
            0 => throttle_403(),
            1 => answer(429, &[], b"slow"),
            _ => answer(
                200,
                &[
                    ("content-type", "video/mp4"),
                    ("content-length", "4"),
                    ("x-rate-limit-remaining", "650"),
                ],
                b"mp4!",
            ),
        },
        "/forbidden" => permission_403(),
        "/always-throttled" => throttle_403(),
        other => panic!("unexpected {other}"),
    });

    let dest = r.dir.join("ok.mp4");
    let n = r
        .canvas
        .download_to("/throttled-then-ok", &dest, &|_| {}, &|| false)
        .unwrap();
    assert_eq!(n, 4);
    assert_eq!(std::fs::read(&dest).unwrap(), b"mp4!");

    let forbidden = r
        .canvas
        .download_to("/forbidden", &r.dir.join("no.mp4"), &|_| {}, &|| false)
        .unwrap_err();
    assert_eq!(forbidden, "download HTTP 403");
    assert_eq!(
        r.paths().iter().filter(|p| *p == "/forbidden").count(),
        1,
        "permission 403 must not retry"
    );

    let exhausted = r
        .canvas
        .download_to(
            "/always-throttled",
            &r.dir.join("never.mp4"),
            &|_| {},
            &|| false,
        )
        .unwrap_err();
    assert!(
        exhausted.to_lowercase().contains("limiting requests"),
        "{exhausted}"
    );
    assert_eq!(
        r.paths()
            .iter()
            .filter(|p| *p == "/always-throttled")
            .count(),
        8
    );
}

#[test]
fn trace_records_each_throttled_attempt_and_canvas_throttle_wait_spans() {
    let trace_dir = Scratch::new("canvas-throttle-trace");
    let guard = Trace::to(&trace_dir, false);
    let tries = AtomicUsize::new(0);
    let r = rig(move |_, _| {
        if tries.fetch_add(1, Ordering::SeqCst) < 2 {
            throttle_403()
        } else {
            answer(200, &[("x-rate-limit-remaining", "680")], b"[]")
        }
    });

    assert_eq!(r.canvas.get("/api/v1/courses").unwrap().status, 200);
    guard.finish();

    let raw = std::fs::read_to_string(trace_dir.join("trace.ndjson")).unwrap();
    let events: Vec<Value> = raw
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    let reqs: Vec<&Value> = events.iter().filter(|e| e["kind"] == "req").collect();
    let waits: Vec<&Value> = events
        .iter()
        .filter(|e| e["kind"] == "span" && e["name"] == "canvas_throttle_wait")
        .collect();

    assert_eq!(reqs.len(), 3);
    assert_eq!(reqs[0]["status"], 403);
    assert_eq!(reqs[0]["attempt"], 0);
    assert_eq!(reqs[1]["status"], 403);
    assert_eq!(reqs[1]["attempt"], 1);
    assert_eq!(reqs[2]["status"], 200);
    assert_eq!(reqs[2]["attempt"], 2);
    assert_eq!(waits.len(), 2);
    assert_eq!(waits[0]["label"], "/api/v1/courses");
}

#[test]
fn phases_recover_from_throttles_across_page_file_image_home_and_still_named() {
    let counts: Arc<Mutex<HashMap<String, usize>>> = Arc::new(Mutex::new(HashMap::new()));
    let c = Arc::clone(&counts);
    let r = rig(move |h, _| {
        let path = h["path"].as_str().unwrap().to_string();
        let seen = {
            let mut map = c.lock().unwrap();
            let entry = map.entry(path.clone()).or_insert(0);
            *entry += 1;
            *entry
        };
        // First hit on every key Canvas endpoint is throttled once.
        if seen == 1
            && (path.starts_with("/api/v1/courses/1?")
                || path == "/api/v1/courses/1/front_page"
                || path == "/api/v1/courses/1/pages/intro"
                || path == "/api/v1/files/10"
                || path == "/api/v1/files/20"
                || path == "/api/v1/files/30"
                || path == "/api/v1/files/99")
        {
            return throttle_403();
        }
        let body: Value = match path.as_str() {
            p if p.starts_with("/api/v1/courses/1?") => json!({
                "name": "Subject",
                "syllabus_body": "<p>Syllabus text</p>"
            }),
            "/api/v1/courses/1/front_page" => json!({"body": "<p>Front page text</p>"}),
            p if p.starts_with("/api/v1/courses/1/modules?") => json!([{
                "name": "Week 1",
                "position": 1,
                "items": [
                    {"type": "Page", "page_url": "intro", "title": "Intro"},
                    {"type": "File", "content_id": 20, "title": "Slides"},
                    {"type": "File", "content_id": 30, "title": "Notes"}
                ]
            }]),
            "/api/v1/courses/1/pages/intro" => json!({
                "title": "Intro",
                "body": format!("<p>Hello <img src=\"/courses/1/files/10/preview\" data-api-endpoint=\"{CANVAS}/api/v1/files/10\"></p>")
            }),
            "/api/v1/files/10" => json!({
                "id": 10, "filename": "pic.png", "content-type": "image/png", "size": 4,
                "modified_at": "2026-01-01T00:00:00Z"
            }),
            "/api/v1/files/10/public_url" => json!({"public_url": "/dl/10"}),
            "/dl/10" => return answer(200, &[("content-type", "image/png")], b"PNG!"),
            "/api/v1/files/20" => json!({
                "id": 20, "filename": "slides.pdf", "content-type": "application/pdf", "size": 4,
                "modified_at": "2026-01-01T00:00:00Z"
            }),
            "/api/v1/files/20/public_url" => json!({"public_url": "/dl/20"}),
            "/dl/20" => return answer(200, &[("content-type", "application/pdf")], b"%PDF"),
            "/api/v1/files/30" => json!({
                "id": 30, "filename": "notes.pdf", "content-type": "application/pdf", "size": 5,
                "modified_at": "2026-01-01T00:00:00Z"
            }),
            "/api/v1/files/30/public_url" => json!({"public_url": "/dl/30"}),
            "/dl/30" => return answer(200, &[("content-type", "application/pdf")], b"%PDF2"),
            // Recorded owner 99 of notes.pdf has been deleted (404 after throttle retry).
            "/api/v1/files/99" => return answer(404, &[], b"{}"),
            "/api/v1/users/self" => json!({"name": "Test"}),
            p if p.starts_with("/api/v1/courses/1/files?") => json!([]),
            other => panic!("unexpected {other}"),
        };
        answer(
            200,
            &[
                ("content-type", "application/json"),
                ("x-rate-limit-remaining", "650"),
            ],
            &serde_json::to_vec(&body).unwrap(),
        )
    });

    // Pre-record file 99 as owning notes.pdf so placing file 30 calls `still_named(99)`.
    let paths_file = crate::library::paths::file_paths_path(&r.dir);
    std::fs::create_dir_all(paths_file.parent().unwrap()).unwrap();
    std::fs::write(
        &paths_file,
        r#"{"courses/subj/course/files/notes.pdf": 99}"#,
    )
    .unwrap();

    let logs = Arc::new(Mutex::new(Vec::new()));
    Engine::new(&r.dir, Box::new(SpyLogs(Arc::clone(&logs))))
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .scrape(&[Subject {
            id: 1,
            code: "SUBJ".into(),
        }]);

    assert!(r.dir.join("courses/SUBJ/Course/syllabus.md").is_file());
    assert!(r.dir.join("courses/SUBJ/Course/home.md").is_file());
    assert!(r.dir.join("courses/SUBJ/Course/Pages/intro.md").is_file());
    assert!(r.dir.join("courses/SUBJ/Course/Images/10.png").is_file());
    assert!(r.dir.join("courses/SUBJ/Course/Files/slides.pdf").is_file());
    // File 99 was deleted (404 after retry), so file 30 took the plain notes.pdf path.
    assert!(r.dir.join("courses/SUBJ/Course/Files/notes.pdf").is_file());
    assert!(!r
        .dir
        .join("courses/SUBJ/Course/Files/notes-30.pdf")
        .is_file());
    assert!(
        logs.lock()
            .unwrap()
            .iter()
            .all(|(lvl, _, _)| lvl != "warning" && lvl != "error"),
        "{:?}",
        logs.lock().unwrap()
    );
}

#[test]
fn phases_treat_permission_403_as_skip_without_retrying() {
    let r = rig(|h, _| {
        let path = h["path"].as_str().unwrap();
        let body: Value = match path {
            p if p.starts_with("/api/v1/courses/1?") => json!({"name": "Subject"}),
            "/api/v1/courses/1/front_page" => return permission_403(),
            p if p.starts_with("/api/v1/courses/1/modules?") => json!([{
                "name": "Week 1",
                "position": 1,
                "items": [
                    {"type": "Page", "page_url": "locked", "title": "Locked"},
                    {"type": "Page", "page_url": "open", "title": "Open"},
                    {"type": "File", "content_id": 20, "title": "Locked File"},
                    {"type": "File", "content_id": 30, "title": "Notes"}
                ]
            }]),
            "/api/v1/courses/1/pages/locked" => return permission_403(),
            "/api/v1/courses/1/pages/open" => json!({
                "title": "Open",
                "body": format!("<p>Body <img src=\"/courses/1/files/10/preview\" data-api-endpoint=\"{CANVAS}/api/v1/files/10\"></p>")
            }),
            "/api/v1/files/10" => return permission_403(),
            "/api/v1/files/20" => return permission_403(),
            "/api/v1/files/30" => json!({
                "id": 30, "filename": "notes.pdf", "content-type": "application/pdf", "size": 5,
                "modified_at": "2026-01-01T00:00:00Z"
            }),
            "/api/v1/files/30/public_url" => json!({"public_url": "/dl/30"}),
            "/dl/30" => return answer(200, &[("content-type", "application/pdf")], b"%PDF"),
            // Recorded owner 99 is forbidden: must keep the plain path without retry.
            "/api/v1/files/99" => return permission_403(),
            p if p.starts_with("/api/v1/courses/1/files?") => return permission_403(),
            other => panic!("unexpected {other}"),
        };
        answer(
            200,
            &[
                ("content-type", "application/json"),
                ("x-rate-limit-remaining", "650"),
            ],
            &serde_json::to_vec(&body).unwrap(),
        )
    });

    let paths_file = crate::library::paths::file_paths_path(&r.dir);
    std::fs::create_dir_all(paths_file.parent().unwrap()).unwrap();
    std::fs::write(
        &paths_file,
        r#"{"courses/subj/course/files/notes.pdf": 99}"#,
    )
    .unwrap();

    let logs = Arc::new(Mutex::new(Vec::new()));
    Engine::new(&r.dir, Box::new(SpyLogs(Arc::clone(&logs))))
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .scrape(&[Subject {
            id: 1,
            code: "SUBJ".into(),
        }]);

    // Locked items skipped cleanly with no warnings; owner 99 kept plain path so 30 suffixed.
    assert!(!r.dir.join("courses/SUBJ/Course/Pages/locked.md").is_file());
    assert!(r.dir.join("courses/SUBJ/Course/Pages/open.md").is_file());
    assert!(!r.dir.join("courses/SUBJ/Course/Images/10.png").is_file());
    assert!(r
        .dir
        .join("courses/SUBJ/Course/Files/notes-30.pdf")
        .is_file());
    assert!(
        logs.lock()
            .unwrap()
            .iter()
            .all(|(lvl, _, _)| lvl != "warning" && lvl != "error"),
        "{:?}",
        logs.lock().unwrap()
    );

    // Every permission-403 endpoint was sent exactly once (never retried).
    let paths = r.paths();
    for forbidden in [
        "/api/v1/courses/1/front_page",
        "/api/v1/courses/1/pages/locked",
        "/api/v1/files/10",
        "/api/v1/files/20",
        "/api/v1/files/99",
    ] {
        assert_eq!(
            paths.iter().filter(|p| p.as_str() == forbidden).count(),
            1,
            "{forbidden} was retried"
        );
    }
}

#[test]
fn phases_surface_exhausted_throttles_as_warnings_not_silent_skips() {
    let r = rig(|h, _| {
        let path = h["path"].as_str().unwrap();
        let body: Value = match path {
            p if p.starts_with("/api/v1/courses/1?") => return throttle_403(),
            "/api/v1/courses/1/front_page" => return throttle_403(),
            p if p.starts_with("/api/v1/courses/1/modules?") => json!([{
                "name": "Week 1",
                "position": 1,
                "items": [
                    {"type": "Page", "page_url": "throttled-page", "title": "Throttled"},
                    {"type": "Page", "page_url": "with-img", "title": "With Img"},
                    {"type": "File", "content_id": 20, "title": "Throttled File"},
                    {"type": "File", "content_id": 30, "title": "Notes"}
                ]
            }]),
            "/api/v1/courses/1/pages/throttled-page" => return throttle_403(),
            "/api/v1/courses/1/pages/with-img" => json!({
                "title": "With Img",
                "body": format!("<p>Pic <img src=\"/courses/1/files/10/preview\" data-api-endpoint=\"{CANVAS}/api/v1/files/10\"></p>")
            }),
            "/api/v1/files/10" => return throttle_403(),
            "/api/v1/files/20" => return throttle_403(),
            "/api/v1/files/30" => json!({
                "id": 30, "filename": "notes.pdf", "content-type": "application/pdf", "size": 5,
                "modified_at": "2026-01-01T00:00:00Z"
            }),
            "/api/v1/files/99" => return throttle_403(),
            p if p.starts_with("/api/v1/courses/1/files?") => return throttle_403(),
            other => panic!("unexpected {other}"),
        };
        answer(
            200,
            &[("content-type", "application/json")],
            &serde_json::to_vec(&body).unwrap(),
        )
    });

    let paths_file = crate::library::paths::file_paths_path(&r.dir);
    std::fs::create_dir_all(paths_file.parent().unwrap()).unwrap();
    std::fs::write(
        &paths_file,
        r#"{"courses/subj/course/files/notes.pdf": 99}"#,
    )
    .unwrap();

    let logs = Arc::new(Mutex::new(Vec::new()));
    Engine::new(&r.dir, Box::new(SpyLogs(Arc::clone(&logs))))
        .with_pdf_parsing(false)
        .with_options(modules_only())
        .scrape(&[Subject {
            id: 1,
            code: "SUBJ".into(),
        }]);

    let warnings: Vec<String> = logs
        .lock()
        .unwrap()
        .iter()
        .filter(|(lvl, _, _)| lvl == "warning")
        .map(|(_, _, msg)| msg.clone())
        .collect();

    for expected in [
        "home:",
        "front page:",
        "page throttled-page:",
        "/api/v1/files/10:",
        "file 20:",
        "file 30:",
        "files:",
    ] {
        assert!(
            warnings
                .iter()
                .any(|w| w.contains(expected) && w.to_lowercase().contains("limiting requests")),
            "missing warning for {expected} in {warnings:?}"
        );
    }
}
