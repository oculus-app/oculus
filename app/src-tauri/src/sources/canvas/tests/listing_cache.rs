//! Per-course file listing cache, inline image memo, and front-page reuse.

use serde_json::json;

use super::{answer, rig};
use crate::sync::{Engine, Silent, Subject, SyncOptions};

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
        .with_options(SyncOptions {
            announcements: false,
            assignments: false,
            ed: false,
            ed_lessons: false,
            ..SyncOptions::default()
        })
        .scrape(&[Subject {
            id: 1,
            code: "SUBJ".into(),
        }]);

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
