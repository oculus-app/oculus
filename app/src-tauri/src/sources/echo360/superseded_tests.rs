use std::path::Path;

use sqlx::sqlite::SqlitePoolOptions;
use sqlx::SqlitePool;

use super::{merge_superseded, save_lectures, Lecture};
use crate::test_support::Scratch;

const NINE: &str = "2026-09-30T16:05:00.000";

async fn pool() -> SqlitePool {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    for migration in crate::db::migrations::all() {
        sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
    }
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'SUBJ', 'S'), (2, 'OTH', 'O')")
        .execute(&pool)
        .await
        .unwrap();
    pool
}

fn lecture(id: &str, title: &str, date: &str) -> Lecture {
    Lecture {
        id: id.into(),
        lesson_id: format!("lesson-{id}"),
        title: title.into(),
        date: date.into(),
        duration_seconds: 3000,
        capture_secs: None,
        echo_intro_secs: Some(0.0),
        has_second_source: false,
        restrict_download: false,
    }
}

async fn ids(pool: &SqlitePool) -> Vec<String> {
    sqlx::query_scalar("SELECT id FROM lectures ORDER BY id")
        .fetch_all(pool)
        .await
        .unwrap()
}

async fn sync(pool: &SqlitePool, dir: &Path, lectures: &[Lecture]) {
    save_lectures(pool, dir, 1, lectures, None).await.unwrap();
}

async fn sql(pool: &SqlitePool, q: &str) {
    sqlx::raw_sql(q).execute(pool).await.unwrap();
}

/// A stored lecture with everything attached.
async fn attached(pool: &SqlitePool, dir: &Path) {
    sync(pool, dir, &[lecture("old", "WE GM15", NINE)]).await;
    sql(
        pool,
        "UPDATE lectures SET progress_seconds = 90, completed = 1, last_watched_at = '2026-10-01',
                chapter_status = 'ready', content_end_status = 'found', content_end_seconds = 2900
          WHERE id = 'old'",
    )
    .await;
    sql(
        pool,
        "INSERT INTO lecture_chapters VALUES ('old', 0, 5, 'Intro', 'sum')",
    )
    .await;
    sql(
        pool,
        "INSERT INTO harness_threads (provider, lecture_id) VALUES ('p', 'old')",
    )
    .await;
    sql(
        pool,
        "INSERT INTO harness_items (thread_id, kind, content) VALUES (1, 'assistant', 'see lecture old at 3:00')",
    )
    .await;
}

async fn worked_on(pool: &SqlitePool, id: &str) {
    sql(
        pool,
        &format!("UPDATE lectures SET progress_seconds = 5 WHERE id = '{id}'"),
    )
    .await;
}

#[tokio::test]
async fn a_lecture_reissued_at_the_same_start_is_renamed_with_everything_attached() {
    let pool = pool().await;
    let scratch = Scratch::new("superseded-rename");
    attached(&pool, &scratch).await;
    let old_dir = scratch.join("courses/S/Course/Recordings/2026-09-30-we");
    std::fs::create_dir_all(&old_dir).unwrap();
    std::fs::write(old_dir.join("source1.mp4"), b"v").unwrap();
    sql(
        &pool,
        &format!(
            "UPDATE lectures SET folder_rel = 'courses/S/Course/Recordings/2026-09-30-we',
                    video_path = '{}', intro_secs = 12 WHERE id = 'old'",
            old_dir.join("source1.mp4").display()
        ),
    )
    .await;

    sync(&pool, &scratch, &[lecture("new", "W10 L2", NINE)]).await;

    assert_eq!(ids(&pool).await, ["new"]);
    let row: (
        String,
        i64,
        i64,
        Option<String>,
        Option<String>,
        String,
        f64,
        String,
    ) = sqlx::query_as(
        "SELECT title, progress_seconds, completed, folder_rel, video_path, chapter_status,
                    intro_secs, last_watched_at FROM lectures",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(row.0, "W10 L2");
    assert_eq!((row.1, row.2), (90, 1));
    assert_eq!(
        row.3.as_deref(),
        Some("courses/S/Course/Recordings/2026-09-30-we")
    );
    // Path::ends_with compares components, so it holds with \ on Windows too.
    assert!(std::path::Path::new(&row.4.unwrap()).ends_with("2026-09-30-we/source1.mp4"));
    assert_eq!(
        (row.5.as_str(), row.6, row.7.as_str()),
        ("ready", 12.0, "2026-10-01")
    );
    let chapters: Vec<String> = sqlx::query_scalar("SELECT lecture_id FROM lecture_chapters")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert_eq!(chapters, ["new"]);
    let thread: String = sqlx::query_scalar("SELECT lecture_id FROM harness_threads")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(thread, "new");
    let said: String = sqlx::query_scalar("SELECT content FROM harness_items")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(said, "see lecture new at 3:00");
    assert!(old_dir.join("source1.mp4").exists());
}

#[tokio::test]
async fn lectures_at_different_starts_are_not_folded() {
    let pool = pool().await;
    let scratch = Scratch::new("superseded-times");
    sync(&pool, &scratch, &[lecture("old", "A", NINE)]).await;
    worked_on(&pool, "old").await;
    sync(
        &pool,
        &scratch,
        &[lecture("new", "B", "2026-09-30T17:05:00.000")],
    )
    .await;
    assert_eq!(ids(&pool).await, ["new", "old"]);
}

#[tokio::test]
async fn a_slot_whose_old_lecture_is_still_listed_keeps_both() {
    let pool = pool().await;
    let scratch = Scratch::new("superseded-listed");
    let two = [lecture("a", "Geela", NINE), lecture("b", "Simon", NINE)];
    sync(&pool, &scratch, &two).await;
    sync(&pool, &scratch, &two).await;
    assert_eq!(ids(&pool).await, ["a", "b"]);
}

#[tokio::test]
async fn a_stale_row_beside_two_listed_lectures_is_not_guessed_at() {
    let pool = pool().await;
    let scratch = Scratch::new("superseded-ambiguous");
    sync(&pool, &scratch, &[lecture("old", "A", NINE)]).await;
    worked_on(&pool, "old").await;
    sync(
        &pool,
        &scratch,
        &[lecture("a", "Geela", NINE), lecture("b", "Simon", NINE)],
    )
    .await;
    assert_eq!(ids(&pool).await, ["a", "b", "old"]);
}

#[tokio::test]
async fn a_repair_folds_an_old_row_into_the_one_that_has_the_transcript() {
    let pool = pool().await;
    let scratch = Scratch::new("superseded-repair");
    attached(&pool, &scratch).await;
    // An older sync stored `new` beside `old`, before the fold existed.
    sql(
        &pool,
        &format!(
            "INSERT INTO lectures (id, lesson_id, subject_id, title, date, progress_seconds,
                                   transcript_path, folder_rel)
             VALUES ('new', 'lesson-new', 1, 'W10', '{NINE}', 30, '/t/transcript.vtt', 'courses/S/Course/Recordings/w10')"
        ),
    )
    .await;
    let n = merge_superseded(&pool, &scratch, 1, &[lecture("new", "W10", NINE)])
        .await
        .unwrap();
    assert_eq!(n, 1);
    assert_eq!(ids(&pool).await, ["new"]);
    let row: (i64, i64, String, String) = sqlx::query_as(
        "SELECT progress_seconds, completed, transcript_path, chapter_status FROM lectures",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(row, (90, 1, "/t/transcript.vtt".into(), "ready".into()));
    let thread: String = sqlx::query_scalar("SELECT lecture_id FROM harness_threads")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(thread, "new");
}

#[tokio::test]
async fn a_repair_moves_the_old_recording_into_the_new_folder() {
    let pool = pool().await;
    let scratch = Scratch::new("superseded-move");
    let root: &Path = &scratch;
    let (old_rel, new_rel) = (
        "courses/S/Course/Recordings/old",
        "courses/S/Course/Recordings/new",
    );
    for (rel, files) in [
        (old_rel, &["source1.mp4", "transcript.vtt"][..]),
        (new_rel, &["transcript.vtt"][..]),
    ] {
        std::fs::create_dir_all(root.join(rel)).unwrap();
        for f in files {
            std::fs::write(root.join(rel).join(f), rel).unwrap();
        }
    }
    sql(
        &pool,
        &format!(
            "INSERT INTO lectures (id, lesson_id, subject_id, title, date, video_path, folder_rel)
             VALUES ('old', 'lo', 1, 'a', '{NINE}', '{}', '{old_rel}');
             INSERT INTO lectures (id, lesson_id, subject_id, title, date, transcript_path, folder_rel)
             VALUES ('new', 'ln', 1, 'b', '{NINE}', '{}', '{new_rel}')",
            root.join(old_rel).join("source1.mp4").display(),
            root.join(new_rel).join("transcript.vtt").display()
        ),
    )
    .await;
    merge_superseded(&pool, root, 1, &[lecture("new", "b", NINE)])
        .await
        .unwrap();
    let (video, folder): (String, String) =
        sqlx::query_as("SELECT video_path, folder_rel FROM lectures")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(folder, new_rel);
    assert_eq!(
        video,
        root.join(new_rel).join("source1.mp4").to_string_lossy()
    );
    assert!(root.join(new_rel).join("source1.mp4").exists());
    // Its own transcript stood, so the old one stays where it was.
    assert_eq!(
        std::fs::read_to_string(root.join(old_rel).join("transcript.vtt")).unwrap(),
        old_rel
    );
}

#[tokio::test]
async fn two_downloaded_videos_are_never_folded() {
    let pool = pool().await;
    let scratch = Scratch::new("superseded-two-videos");
    sql(
        &pool,
        &format!(
            "INSERT INTO lectures (id, lesson_id, subject_id, title, date, video_path)
             VALUES ('old', 'lo', 1, 'a', '{NINE}', '/a.mp4'), ('new', 'ln', 1, 'b', '{NINE}', '/b.mp4')"
        ),
    )
    .await;
    let n = merge_superseded(&pool, &scratch, 1, &[lecture("new", "b", NINE)])
        .await
        .unwrap();
    assert_eq!(n, 0);
    assert_eq!(ids(&pool).await, ["new", "old"]);
}

#[tokio::test]
async fn an_old_row_with_no_listed_twin_and_other_subjects_are_untouched() {
    let pool = pool().await;
    let scratch = Scratch::new("superseded-unmatched");
    sync(&pool, &scratch, &[lecture("lone", "A", NINE)]).await;
    worked_on(&pool, "lone").await;
    sql(
        &pool,
        &format!(
            "INSERT INTO lectures (id, lesson_id, subject_id, title, date)
             VALUES ('elsewhere', 'le', 2, 'x', '{NINE}')"
        ),
    )
    .await;
    sync(
        &pool,
        &scratch,
        &[lecture("other", "B", "2026-10-02T09:05:00.000")],
    )
    .await;
    assert_eq!(ids(&pool).await, ["elsewhere", "lone", "other"]);
}

const LATER: &str = "2026-10-02T09:05:00.000";

/// Three listed lectures and one stale row with nothing on it, which `attach`
/// is run on first.
async fn with_stale(attach: &str) -> (SqlitePool, Scratch) {
    let pool = pool().await;
    let scratch = Scratch::new("superseded-prune");
    sync(
        &pool,
        &scratch,
        &[
            lecture("a", "A", "2026-10-03T09:05:00.000"),
            lecture("b", "B", "2026-10-04T09:05:00.000"),
            lecture("c", "C", "2026-10-05T09:05:00.000"),
        ],
    )
    .await;
    sql(
        &pool,
        &format!(
            "INSERT INTO lectures (id, lesson_id, subject_id, title, date)
             VALUES ('stale', 'ls', 1, 's', '{LATER}')"
        ),
    )
    .await;
    if !attach.is_empty() {
        sql(&pool, attach).await;
    }
    let listed = [
        lecture("a", "A", "2026-10-03T09:05:00.000"),
        lecture("b", "B", "2026-10-04T09:05:00.000"),
        lecture("c", "C", "2026-10-05T09:05:00.000"),
    ];
    merge_superseded(&pool, &scratch, 1, &listed).await.unwrap();
    (pool, scratch)
}

#[tokio::test]
async fn an_unlisted_lecture_with_nothing_on_it_is_deleted() {
    let (pool, _s) = with_stale("").await;
    assert_eq!(ids(&pool).await, ["a", "b", "c"]);
}

#[tokio::test]
async fn an_unlisted_lecture_with_anything_on_it_is_kept() {
    for attach in [
        "UPDATE lectures SET video_path = '/v.mp4' WHERE id = 'stale'",
        "UPDATE lectures SET video2_path = '/v.mp4' WHERE id = 'stale'",
        "UPDATE lectures SET transcript_path = '/t.vtt' WHERE id = 'stale'",
        "UPDATE lectures SET progress_seconds = 3 WHERE id = 'stale'",
        "UPDATE lectures SET completed = 1 WHERE id = 'stale'",
        "UPDATE lectures SET chapter_status = 'ready' WHERE id = 'stale'",
        "UPDATE lectures SET content_end_seconds = 9 WHERE id = 'stale'",
        "INSERT INTO lecture_chapters VALUES ('stale', 0, 1, 't', 's')",
        "INSERT INTO harness_threads (provider, lecture_id) VALUES ('p', 'stale')",
        "INSERT INTO harness_threads (provider) VALUES ('p');
         INSERT INTO harness_items (thread_id, kind, content) VALUES (1, 'user', 'about stale')",
    ] {
        let (pool, _s) = with_stale(attach).await;
        assert_eq!(ids(&pool).await, ["a", "b", "c", "stale"], "{attach}");
    }
}

#[tokio::test]
async fn an_unlisted_lecture_with_a_file_in_its_folder_is_kept() {
    let pool = pool().await;
    let scratch = Scratch::new("superseded-folder");
    let rel = "courses/S/Course/Recordings/x";
    std::fs::create_dir_all(scratch.join(rel)).unwrap();
    std::fs::write(scratch.join(rel).join("notes.txt"), b"n").unwrap();
    sync(
        &pool,
        &scratch,
        &[lecture("a", "A", NINE), lecture("b", "B", LATER)],
    )
    .await;
    sql(
        &pool,
        &format!(
            "INSERT INTO lectures (id, lesson_id, subject_id, title, date, folder_rel)
             VALUES ('stale', 'ls', 1, 's', '2026-10-09T09:05:00.000', '{rel}')"
        ),
    )
    .await;
    let listed = [lecture("a", "A", NINE), lecture("b", "B", LATER)];
    merge_superseded(&pool, &scratch, 1, &listed).await.unwrap();
    assert_eq!(ids(&pool).await, ["a", "b", "stale"]);
}

#[tokio::test]
async fn an_empty_listing_prunes_nothing() {
    let pool = pool().await;
    let scratch = Scratch::new("superseded-empty");
    sync(&pool, &scratch, &[lecture("a", "A", NINE)]).await;
    sync(&pool, &scratch, &[]).await;
    assert_eq!(ids(&pool).await, ["a"]);
}

#[tokio::test]
async fn more_than_half_a_subjects_rows_is_never_pruned_at_once() {
    let pool = pool().await;
    let scratch = Scratch::new("superseded-bulk");
    let all: Vec<Lecture> = (1..=4)
        .map(|i| lecture(&format!("l{i}"), "L", &format!("2026-10-0{i}T09:05:00.000")))
        .collect();
    sync(&pool, &scratch, &all).await;
    sync(&pool, &scratch, &all[..1]).await;
    assert_eq!(ids(&pool).await, ["l1", "l2", "l3", "l4"]);
    // Half is allowed.
    sync(&pool, &scratch, &all[..2]).await;
    assert_eq!(ids(&pool).await, ["l1", "l2"]);
}

#[tokio::test]
async fn a_renamed_lecture_is_folded_before_the_rest_are_pruned() {
    let pool = pool().await;
    let scratch = Scratch::new("superseded-order");
    attached(&pool, &scratch).await;
    sync(&pool, &scratch, &[lecture("new", "W10", NINE)]).await;
    assert_eq!(ids(&pool).await, ["new"]);
    let progress: i64 = sqlx::query_scalar("SELECT progress_seconds FROM lectures")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(progress, 90);
}
