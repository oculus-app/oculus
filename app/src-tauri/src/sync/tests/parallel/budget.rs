//! The download pool's byte budget against files the size of lecture decks.

use serde_json::{json, Value};

use super::reply;
use crate::sync::{Engine, Silent, Subject, SyncOptions, MAX_FILE_BYTES};
use crate::test_support::{FakeKeyd, Scratch};

const MB: u64 = 1024 * 1024;

fn sizes() -> Vec<(i64, u64)> {
    vec![
        (1, 40 * MB),
        (2, 40 * MB),
        (3, 40 * MB),
        (4, MAX_FILE_BYTES),
    ]
}

fn info(id: i64, size: u64) -> Value {
    json!({
        "id": id,
        "filename": format!("big-{id}.pdf"),
        "content-type": "application/pdf",
        "size": size,
        "modified_at": "2026-03-02T00:00:00Z",
    })
}

fn serve(path: &str) -> (Value, Vec<u8>) {
    let ok = |body: Value| {
        reply(
            200,
            &[("content-type", "application/json")],
            &serde_json::to_vec(&body).unwrap(),
        )
    };
    if path.starts_with("/api/v1/courses/1?") {
        return ok(json!({"name": "Big"}));
    }
    if path.starts_with("/api/v1/courses/1/modules?") {
        let items: Vec<Value> = sizes()
            .into_iter()
            .map(|(id, _)| json!({"type": "File", "content_id": id, "title": format!("Big {id}")}))
            .collect();
        return ok(json!([{"name": "Week 1", "position": 1, "items": items}]));
    }
    if path.starts_with("/api/v1/courses/1/files?") {
        return ok(Value::Array(
            sizes()
                .into_iter()
                .map(|(id, size)| info(id, size))
                .collect(),
        ));
    }
    if let Some(id) = path
        .strip_prefix("/api/v1/files/")
        .and_then(|rest| rest.strip_suffix("/public_url"))
    {
        return ok(json!({"public_url": format!("/download/{id}")}));
    }
    if let Some((_, size)) = path
        .strip_prefix("/download/")
        .and_then(|id| sizes().into_iter().find(|(f, _)| f.to_string() == id))
    {
        let mut body = vec![b'x'; size as usize];
        body[..5].copy_from_slice(b"%PDF-");
        return reply(200, &[("content-type", "application/pdf")], &body);
    }
    reply(404, &[], b"{}")
}

#[test]
fn forty_mb_files_take_a_sixty_four_mb_budget_one_at_a_time_and_one_at_the_cap_still_lands() {
    let dir = Scratch::new("parallel-budget");
    crate::sources::institution::save(&dir, &crate::sources::institution::unimelb()).unwrap();
    let _keyd = FakeKeyd::start_concurrent(&dir, |header, _| {
        if header["op"] != "forward" {
            return (json!({"canvas": true, "authenticated": true}), vec![]);
        }
        serve(header["path"].as_str().unwrap_or(""))
    });
    let engine = Engine::new(&dir, Box::new(Silent))
        .with_pdf_parsing(false)
        .with_options(SyncOptions {
            announcements: false,
            assignments: false,
            ed: false,
            ed_lessons: false,
            ..SyncOptions::default()
        })
        .with_download_budget(64 * MB);
    engine.scrape(&[Subject {
        id: 1,
        code: "BIG_2026_SM1".into(),
    }]);

    for (id, size) in sizes() {
        let path = dir.join(format!("courses/BIG_2026_SM1/Course/Files/big-{id}.pdf"));
        assert_eq!(
            std::fs::metadata(&path).unwrap().len(),
            size,
            "big-{id}.pdf"
        );
    }
    // Reservations as the pool granted and released them: never two bodies
    // of 40 MB or more at once, and the 100 MB file reserved the whole 64.
    let log = engine.budget_log();
    let (mut held, mut most) = (0, 0);
    for delta in &log {
        if delta.unsigned_abs() >= 40 * MB {
            held += delta.signum();
            most = most.max(held);
        }
    }
    assert_eq!(most, 1, "{log:?}");
    assert_eq!(log.iter().filter(|d| **d > 0).count(), 4, "{log:?}");
    assert!(log.contains(&(64 * MB as i64)), "{log:?}");
}
