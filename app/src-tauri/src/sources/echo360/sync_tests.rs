//! A course's lecture sync against a fake Echo360: the second-source probes
//! side by side.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use super::media::download_url;
use super::slots::MAX_IN_FLIGHT;
use super::syllabus::{in_parallel, syllabus};
use super::{save_lectures, Lecture, Session};
use crate::test_support::{FakeServer, Hit, Reply, Scratch};

fn session(base: &str) -> Session {
    Session {
        base: base.to_string(),
        jwt: "jwt".into(),
        play_session: "play".into(),
        cf_key_pair_id: "pair".into(),
        cf_policy: "policy".into(),
        cf_signature: "signature".into(),
        cf_tracking: "tracking".into(),
        section_id: "section-1".into(),
    }
}

/// A syllabus of `n` finished lessons with no file lists, so each is probed.
fn syllabus_body(n: usize) -> serde_json::Value {
    let items: Vec<_> = (0..n)
        .map(|i| {
            serde_json::json!({ "lesson": {
                "hasVideo": true,
                "isPast": true,
                "medias": [{ "id": format!("m{i}"), "isAvailable": true, "isProcessing": false }],
                "captureStartedAt": "2026-03-02T10:00:00.000",
                "captureEndedAt": format!("2026-03-02T10:50:{:02}.250", i),
                "lesson": {
                    "id": format!("l{i}"),
                    "name": format!("Lecture {i}"),
                    "timing": { "start": format!("2026-03-{:02}T10:00:00", i + 1) },
                },
            }})
        })
        .collect();
    serde_json::json!({ "data": items })
}

/// Lecture `i` of the probe fixture: every third has a camera, except 9,
/// whose probe fails.
fn camera(i: usize) -> bool {
    i.is_multiple_of(3) && i != 9
}

/// The fake for [`syllabus_body`]: probes answer slowest first, so they
/// finish out of order, and `in_flight`/`peak` count them.
fn probe_server(n: usize, in_flight: Arc<AtomicUsize>, peak: Arc<AtomicUsize>) -> FakeServer {
    FakeServer::start_concurrent(move |hit: &Hit| {
        let path = hit.url.split('?').next().unwrap_or("");
        if path.ends_with("/syllabus") {
            return Reply::json(syllabus_body(n));
        }
        if let Some(media) = path
            .strip_prefix("/media/download/m")
            .and_then(|rest| rest.strip_suffix("/hd2.mp4"))
        {
            let i: usize = media.parse().unwrap();
            let now = in_flight.fetch_add(1, Ordering::SeqCst) + 1;
            peak.fetch_max(now, Ordering::SeqCst);
            std::thread::sleep(Duration::from_millis(((n - i) * 3) as u64));
            in_flight.fetch_sub(1, Ordering::SeqCst);
            return if i == 9 {
                Reply::status(503, serde_json::json!({}))
            } else if camera(i) {
                Reply::status(302, serde_json::json!({}))
                    .with_header("location", "https://cdn.example/hd2.mp4")
            } else {
                Reply::status(500, serde_json::json!({}))
            };
        }
        Reply::status(404, serde_json::json!({}))
    })
}

#[test]
fn probes_run_four_at_a_time_and_each_lecture_keeps_its_own_answer() {
    let (in_flight, peak) = (Arc::default(), Arc::<AtomicUsize>::default());
    let server = probe_server(25, Arc::clone(&in_flight), Arc::clone(&peak));
    let lectures = syllabus(&session(&server.origin()), None).unwrap();

    assert_eq!(lectures.len(), 25);
    for (i, l) in lectures.iter().enumerate() {
        assert_eq!(l.id, format!("m{i}"));
        assert_eq!(l.has_second_source, camera(i), "lecture {i}");
    }
    let peak = peak.load(Ordering::SeqCst);
    assert!(peak <= MAX_IN_FLIGHT, "{peak} probes in flight");
    assert!(peak >= 2, "the probes never overlapped");
    let probes = server
        .hits()
        .iter()
        .filter(|h| h.url.contains("/hd2.mp4"))
        .count();
    assert_eq!(probes, 25);
}

#[test]
fn a_failed_item_leaves_the_others_answers_in_place() {
    let items: Vec<usize> = (0..25).collect();
    let answers = in_parallel(&items, |&i| {
        std::thread::sleep(Duration::from_millis(((25 - i) * 2) as u64));
        if i == 4 {
            Err(format!("probe {i} failed"))
        } else {
            Ok(i * 10)
        }
    });
    for (i, answer) in answers.iter().enumerate() {
        match i {
            4 => assert!(answer.is_err()),
            _ => assert_eq!(answer, &Ok(i * 10)),
        }
    }
}

async fn migrated_pool() -> sqlx::SqlitePool {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    for migration in crate::db::migrations::all() {
        sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
    }
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (7, 'SUBJ', 'S')")
        .execute(&pool)
        .await
        .unwrap();
    pool
}

type Row = (
    String,
    String,
    String,
    String,
    i64,
    i64,
    Option<f64>,
    Option<f64>,
    Option<f64>,
);

async fn saved(lectures: &[Lecture]) -> Vec<Row> {
    let pool = migrated_pool().await;
    let dir = Scratch::new("echo360-saved");
    save_lectures(&pool, &dir, 7, lectures, None).await.unwrap();
    sqlx::query_as(
        "SELECT id, lesson_id, title, date, duration_seconds, has_source2, capture_secs,
                echo_intro_secs, intro_secs
           FROM lectures ORDER BY id",
    )
    .fetch_all(&pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn parallel_probes_store_the_rows_one_at_a_time_probes_would() {
    let server = probe_server(25, Arc::default(), Arc::default());
    let session = session(&server.origin());
    let parallel = syllabus(&session, None).unwrap();
    // The sequential path: one probe after another, in syllabus order.
    let sequential: Vec<Lecture> = parallel
        .iter()
        .map(|l| Lecture {
            has_second_source: download_url(&session, &l.id, &l.lesson_id, 2).is_ok(),
            ..l.clone()
        })
        .collect();
    assert_eq!(
        serde_json::to_value(&parallel).unwrap(),
        serde_json::to_value(&sequential).unwrap()
    );
    let rows = saved(&parallel).await;
    assert_eq!(rows.len(), 25);
    assert_eq!(rows, saved(&sequential).await);
}
