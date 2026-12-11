use std::path::{Path, PathBuf};

use sqlx::SqlitePool;

use super::{find, load, Cache};

fn vtt(cues: &[(&str, &str)]) -> String {
    let mut out = String::from("WEBVTT\n\n");
    for (at, text) in cues {
        out.push_str(&format!("{at} --> {at}\n{text}\n\n"));
    }
    out
}

/// A scratch folder that is removed when the test ends.
struct Scratch(PathBuf);

impl std::ops::Deref for Scratch {
    type Target = Path;
    fn deref(&self) -> &Path {
        &self.0
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn scratch(name: &str) -> Scratch {
    let dir =
        std::env::temp_dir().join(format!("oculus-lecture-find-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    Scratch(dir)
}

/// Two subjects; MATH has a readable transcript, STAT one on record whose
/// file is gone, and a third lecture has no transcript at all.
async fn library(dir: &Path) -> SqlitePool {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    sqlx::raw_sql(
        "CREATE TABLE subjects (id INTEGER PRIMARY KEY, code TEXT);
         CREATE TABLE lectures (id TEXT PRIMARY KEY, subject_id INTEGER, title TEXT, date TEXT,
            transcript_path TEXT, folder_rel TEXT, intro_secs REAL, echo_intro_secs REAL);
         INSERT INTO subjects VALUES (1, 'MATH1'), (2, 'STAT1');",
    )
    .execute(&pool)
    .await
    .unwrap();
    let math = dir.join("math.vtt");
    std::fs::write(
        &math,
        vtt(&[
            ("00:00:05.000", "today we do partial fractions"),
            ("00:01:40.000", "then a word on the weekly quiz"),
        ]),
    )
    .unwrap();
    sqlx::query(
        "INSERT INTO lectures VALUES
         ('m1', 1, 'Fractions', '2026-03-02T09:00:00Z', ?1, 'courses/MATH1/Recordings/m1', NULL, NULL),
         ('s1', 2, 'Gone', '2026-03-03T09:00:00Z', ?2, NULL, NULL, NULL),
         ('s2', 2, 'No transcript', '2026-03-04T09:00:00Z', NULL, NULL, NULL, NULL)",
    )
    .bind(math.to_string_lossy().to_string())
    .bind(dir.join("gone.vtt").to_string_lossy().to_string())
    .execute(&pool)
    .await
    .unwrap();
    pool
}

#[tokio::test]
async fn a_hit_names_its_recording_its_lecture_time_and_its_citation() {
    let dir = scratch("hit");
    let pool = library(&dir).await;
    let hits = find(&pool, &dir, None, "partial fractions", 8)
        .await
        .unwrap();
    assert_eq!(hits.len(), 1);
    let hit = &hits[0];
    assert_eq!((hit.id.as_str(), hit.title.as_str()), ("m1", "Fractions"));
    assert_eq!(hit.subject.as_deref(), Some("MATH1"));
    assert_eq!(hit.date, "2026-03-02");
    assert_eq!((hit.from, hit.to), (5, 5));
    assert!(hit.text.contains("partial fractions"));
    assert_eq!(
        hit.reference.as_deref(),
        Some("courses/MATH1/Recordings/m1#t=5-5")
    );
}

#[tokio::test]
async fn a_scope_keeps_to_its_subject_and_a_scope_without_transcripts_is_empty() {
    let dir = scratch("scope");
    let pool = library(&dir).await;
    assert_eq!(
        find(&pool, &dir, Some(1), "quiz", 8).await.unwrap().len(),
        1
    );
    assert!(find(&pool, &dir, Some(2), "quiz", 8)
        .await
        .unwrap()
        .is_empty());
    assert!(find(&pool, &dir, Some(99), "quiz", 8)
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn no_passage_and_no_searchable_word_are_empty_lists() {
    let dir = scratch("empty");
    let pool = library(&dir).await;
    assert!(find(&pool, &dir, None, "photosynthesis", 8)
        .await
        .unwrap()
        .is_empty());
    assert!(find(&pool, &dir, None, "what is it about?", 8)
        .await
        .unwrap()
        .is_empty());
    assert!(find(&pool, &dir, None, "", 8).await.unwrap().is_empty());
}

#[tokio::test]
async fn a_transcript_gone_from_disk_is_counted_and_a_database_failure_rejects() {
    let dir = scratch("errors");
    let pool = library(&dir).await;
    let lib = load(&pool, &dir, None).await.unwrap();
    assert_eq!((lib.recordings.len(), lib.unreadable), (2, 1));

    sqlx::query("DROP TABLE lectures")
        .execute(&pool)
        .await
        .unwrap();
    let err = find(&pool, &dir, None, "fractions", 8).await.unwrap_err();
    assert!(err.contains("no such table"), "{err}");
    // A query with nothing to rank never reaches the database.
    assert!(find(&pool, &dir, None, "the", 8).await.unwrap().is_empty());
}

fn words(hits: &[super::Hit]) -> Vec<(String, u32, u32, String)> {
    hits.iter()
        .map(|h| (h.id.clone(), h.from, h.to, h.text.clone()))
        .collect()
}

#[tokio::test]
async fn a_repeat_search_reuses_the_table_and_returns_what_a_fresh_one_does() {
    let dir = scratch("hit-cache");
    let pool = library(&dir).await;
    let cache = Cache::new();
    let first = cache
        .find(&pool, &dir, None, "partial fractions", 8)
        .await
        .unwrap();
    let again = cache
        .find(&pool, &dir, None, "weekly quiz", 8)
        .await
        .unwrap();
    assert_eq!(cache.builds(), 1);
    assert_eq!(again.len(), 1);
    let fresh = Cache::new();
    let built = fresh
        .find(&pool, &dir, None, "partial fractions", 8)
        .await
        .unwrap();
    assert_eq!(words(&first), words(&built));
    assert_eq!(first[0].score, built[0].score);
}

#[tokio::test]
async fn one_table_serves_every_scope() {
    let dir = scratch("scope-cache");
    let pool = library(&dir).await;
    let stat = dir.join("stat.vtt");
    std::fs::write(&stat, vtt(&[("00:00:10.000", "a quiz about variance")])).unwrap();
    sqlx::query("UPDATE lectures SET transcript_path = ?1 WHERE id = 's1'")
        .bind(stat.to_string_lossy().to_string())
        .execute(&pool)
        .await
        .unwrap();
    let cache = Cache::new();
    let all = cache.find(&pool, &dir, None, "quiz", 8).await.unwrap();
    let math = cache.find(&pool, &dir, Some(1), "quiz", 8).await.unwrap();
    let stats = cache.find(&pool, &dir, Some(2), "quiz", 8).await.unwrap();
    let none = cache.find(&pool, &dir, Some(99), "quiz", 8).await.unwrap();
    assert_eq!(cache.builds(), 1);
    assert_eq!(all.len(), 2);
    assert_eq!(
        math.iter().map(|h| h.id.as_str()).collect::<Vec<_>>(),
        ["m1"]
    );
    assert_eq!(
        stats.iter().map(|h| h.id.as_str()).collect::<Vec<_>>(),
        ["s1"]
    );
    assert!(none.is_empty());
}

#[tokio::test]
async fn a_transcript_saved_changed_or_removed_shows_in_the_next_search() {
    let dir = scratch("stale");
    let pool = library(&dir).await;
    let cache = Cache::new();
    let search = |q: &'static str| cache.find(&pool, &dir, None, q, 8);
    assert!(search("photosynthesis").await.unwrap().is_empty());

    // Changed in place.
    let math = dir.join("math.vtt");
    std::fs::write(
        &math,
        vtt(&[("00:00:05.000", "now photosynthesis in the leaf")]),
    )
    .unwrap();
    assert_eq!(search("photosynthesis").await.unwrap().len(), 1);
    assert!(search("fractions").await.unwrap().is_empty());

    // Saved for a lecture that had none.
    let new = dir.join("new.vtt");
    std::fs::write(&new, vtt(&[("00:00:07.000", "osmosis across a membrane")])).unwrap();
    sqlx::query("UPDATE lectures SET transcript_path = ?1 WHERE id = 's2'")
        .bind(new.to_string_lossy().to_string())
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(search("osmosis").await.unwrap().len(), 1);

    // Removed from disk, then cleared from the database.
    std::fs::remove_file(&new).unwrap();
    assert!(search("osmosis").await.unwrap().is_empty());
    sqlx::query("UPDATE lectures SET transcript_path = NULL WHERE id = 'm1'")
        .execute(&pool)
        .await
        .unwrap();
    assert!(search("photosynthesis").await.unwrap().is_empty());
    assert!(cache.builds() >= 5);
}

#[tokio::test]
async fn searches_that_start_together_build_the_table_once() {
    let dir = scratch("race");
    let pool = library(&dir).await;
    let cache = Cache::new();
    let one = || cache.find(&pool, &dir, None, "fractions", 8);
    let (a, b, c, d) = tokio::join!(one(), one(), one(), one());
    for hits in [a, b, c, d] {
        assert_eq!(hits.unwrap().len(), 1);
    }
    assert_eq!(cache.builds(), 1);
}

#[tokio::test]
async fn the_app_search_needs_every_word_in_one_stretch() {
    let dir = scratch("every-word");
    let pool = library(&dir).await;
    let cache = Cache::new();
    let both = cache
        .find(&pool, &dir, None, "partial fractions", 8)
        .await
        .unwrap();
    assert_eq!(both.len(), 1);
    // "weekly" is said 95 s later, in another window: no stretch has both.
    let apart = cache
        .find(&pool, &dir, None, "fractions weekly", 8)
        .await
        .unwrap();
    assert!(apart.is_empty());
}
