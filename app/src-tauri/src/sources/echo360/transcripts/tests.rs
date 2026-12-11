use std::sync::{Arc, Mutex};

use sqlx::sqlite::SqlitePoolOptions;
use sqlx::SqlitePool;

use super::{
    captions_for_status, captions_from_body, sync_transcripts, Captions, FetchError, Tally,
};
use crate::db::store;
use crate::sources::echo360::Lecture;
use crate::test_support::Scratch;

const VTT: &str = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n";

async fn pool_with(lectures: &[Lecture]) -> SqlitePool {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    for migration in crate::db::migrations::all() {
        sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
    }
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'SUBJ', 'Subject')")
        .execute(&pool)
        .await
        .unwrap();
    store::upsert_lectures(&pool, 1, lectures).await.unwrap();
    pool
}

fn lecture(id: &str) -> Lecture {
    Lecture {
        id: id.into(),
        lesson_id: format!("lesson-{id}"),
        title: format!("Lecture {id}"),
        date: "2026-07-27T11:05:00.000".into(),
        duration_seconds: 3064,
        capture_secs: Some(3064.105),
        echo_intro_secs: Some(0.0),
        has_second_source: false,
        restrict_download: false,
    }
}

/// The pass over `lectures` with a fetch that answers from `answers` by
/// lecture id, and the ids it was asked for, in order.
async fn run(
    pool: &SqlitePool,
    dir: &Scratch,
    lectures: &[Lecture],
    answers: fn(&str) -> Result<Captions, FetchError>,
) -> (Result<Tally, String>, Vec<String>) {
    let asked = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&asked);
    let result = sync_transcripts(
        pool,
        dir,
        1,
        lectures,
        move |l: &Lecture| {
            log.lock().unwrap().push(l.id.clone());
            answers(&l.id)
        },
        None,
        |_, _| {},
    )
    .await;
    let asked = asked.lock().unwrap().clone();
    (result, asked)
}

async fn transcript_path(pool: &SqlitePool, id: &str) -> Option<String> {
    sqlx::query_scalar("SELECT transcript_path FROM lectures WHERE id = ?1")
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn folder(pool: &SqlitePool, id: &str) -> Option<String> {
    store::recorded_folder(pool, id).await.unwrap()
}

#[tokio::test]
async fn skips_lectures_that_have_a_transcript() {
    let dir = Scratch::new("echo360-transcripts");
    let lectures = [lecture("a"), lecture("b")];
    let pool = pool_with(&lectures).await;
    // Our own transcription of `a`, as `lecture_record_transcription` records it.
    store::set_lecture_path(&pool, "a", "transcript_path", "/x/source1.mp4.vtt")
        .await
        .unwrap();

    let (result, asked) = run(&pool, &dir, &lectures, |_| Ok(Captions::Vtt(VTT.into()))).await;

    assert_eq!(asked, ["b"]);
    assert_eq!(result.unwrap().fetched, 1);
    assert_eq!(
        transcript_path(&pool, "a").await.as_deref(),
        Some("/x/source1.mp4.vtt")
    );
    let saved = transcript_path(&pool, "b").await.expect("b is recorded");
    assert!(saved.ends_with("transcript.vtt"), "{saved}");
    let written = std::fs::read_to_string(&saved).unwrap();
    assert!(written.contains("Hello"), "{written}");
    assert!(
        written.contains(crate::sources::echo360::timeline::MARKER),
        "saved in lecture time: {written}"
    );
}

#[tokio::test]
async fn carries_on_after_a_failure_and_logs_it() {
    let dir = Scratch::new("echo360-transcripts");
    let lectures = [lecture("a"), lecture("b"), lecture("c")];
    let pool = pool_with(&lectures).await;

    let (result, asked) = run(&pool, &dir, &lectures, |id| match id {
        "b" => Err(FetchError::Failed("Echo360 answered HTTP 500".into())),
        _ => Ok(Captions::Vtt(VTT.into())),
    })
    .await;

    assert_eq!(asked, ["a", "b", "c"]);
    let tally = result.unwrap();
    assert_eq!((tally.fetched, tally.not_ready), (2, 0));
    assert_eq!(tally.failed.len(), 1);
    assert_eq!(tally.failed[0].title, "Lecture b");
    assert_eq!(tally.failed[0].error, "Echo360 answered HTTP 500");
    assert!(transcript_path(&pool, "c").await.is_some());
    let logged: Vec<(String, String)> = sqlx::query_as("SELECT level, message FROM sync_log")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert_eq!(
        logged,
        [(
            "warning".to_string(),
            "Transcript of Lecture b (2026-07-27): Echo360 answered HTTP 500".to_string()
        )]
    );
}

#[tokio::test]
async fn counts_not_ready_apart_from_failed_and_chooses_no_folder() {
    let dir = Scratch::new("echo360-transcripts");
    let lectures = [lecture("a"), lecture("b")];
    let pool = pool_with(&lectures).await;

    let (result, _) = run(&pool, &dir, &lectures, |id| match id {
        "a" => Ok(Captions::NotReady),
        _ => Err(FetchError::Failed("connection reset".into())),
    })
    .await;

    let tally = result.unwrap();
    assert_eq!(
        (tally.fetched, tally.not_ready, tally.failed.len()),
        (0, 1, 1)
    );
    assert_eq!(transcript_path(&pool, "a").await, None);
    assert_eq!(folder(&pool, "a").await, None, "nothing written, no folder");
    let logged: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sync_log")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(logged, 1, "only the failure is logged");
}

#[tokio::test]
async fn a_not_ready_lecture_is_asked_again_next_pass() {
    let dir = Scratch::new("echo360-transcripts");
    let lectures = [lecture("a")];
    let pool = pool_with(&lectures).await;

    let (_, first) = run(&pool, &dir, &lectures, |_| Ok(Captions::NotReady)).await;
    let (result, second) = run(&pool, &dir, &lectures, |_| Ok(Captions::Vtt(VTT.into()))).await;

    assert_eq!(
        (first, second),
        (vec!["a".to_string()], vec!["a".to_string()])
    );
    assert_eq!(result.unwrap().fetched, 1);
}

#[tokio::test]
async fn stops_on_a_dead_session() {
    let dir = Scratch::new("echo360-transcripts");
    let lectures = [lecture("a"), lecture("b"), lecture("c"), lecture("d")];
    let pool = pool_with(&lectures).await;

    let (result, asked) = run(&pool, &dir, &lectures, |_| Err(FetchError::Refused(401))).await;

    assert_eq!(asked, ["a", "b", "c"], "no call after the third refusal");
    let error = result.unwrap_err();
    assert!(error.contains("HTTP 401"), "{error}");
}

#[tokio::test]
async fn two_refusals_in_a_short_pass_are_failures() {
    let dir = Scratch::new("echo360-transcripts");
    let lectures = [lecture("a"), lecture("b")];
    let pool = pool_with(&lectures).await;

    let (result, asked) = run(&pool, &dir, &lectures, |_| Err(FetchError::Refused(403))).await;

    assert_eq!(asked, ["a", "b"]);
    let tally = result.unwrap();
    assert_eq!((tally.fetched, tally.failed.len()), (0, 2));
}

#[tokio::test]
async fn one_refused_lecture_among_answers_is_a_failure() {
    let dir = Scratch::new("echo360-transcripts");
    let lectures = [lecture("a"), lecture("b"), lecture("c")];
    let pool = pool_with(&lectures).await;

    let (result, asked) = run(&pool, &dir, &lectures, |id| match id {
        "b" => Err(FetchError::Refused(403)),
        _ => Ok(Captions::Vtt(VTT.into())),
    })
    .await;

    assert_eq!(asked.len(), 3);
    let tally = result.unwrap();
    assert_eq!((tally.fetched, tally.failed.len()), (2, 1));
}

#[tokio::test]
async fn reports_progress_before_each_fetch_and_at_the_end() {
    let dir = Scratch::new("echo360-transcripts");
    let lectures = [lecture("a"), lecture("b")];
    let pool = pool_with(&lectures).await;
    let steps = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&steps);

    sync_transcripts(
        &pool,
        &dir,
        1,
        &lectures,
        |_: &Lecture| Ok(Captions::NotReady),
        None,
        move |done, total| seen.lock().unwrap().push((done, total)),
    )
    .await
    .unwrap();

    assert_eq!(*steps.lock().unwrap(), [(0, 2), (1, 2), (2, 2)]);
}

#[test]
fn classes_the_transcript_call_answers() {
    assert_eq!(captions_for_status(404), Ok(Captions::NotReady));
    assert_eq!(captions_for_status(401), Err(FetchError::Refused(401)));
    assert_eq!(captions_for_status(403), Err(FetchError::Refused(403)));
    assert_eq!(
        captions_for_status(500),
        Err(FetchError::Failed("Echo360 answered HTTP 500".into()))
    );
    assert_eq!(captions_from_body(String::new()), Ok(Captions::NotReady));
    assert_eq!(captions_from_body(" \n".into()), Ok(Captions::NotReady));
    assert_eq!(
        captions_from_body(format!("\u{feff}{VTT}")),
        Ok(Captions::Vtt(format!("\u{feff}{VTT}")))
    );
    assert!(matches!(
        captions_from_body("<!doctype html><title>Sign in</title>".into()),
        Err(FetchError::Failed(_))
    ));
}
