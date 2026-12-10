use std::path::PathBuf;

use sqlx::sqlite::SqlitePoolOptions;
use sqlx::SqlitePool;

use super::vocabulary::{Held, Word};
use crate::lectures::search::Cache;
use crate::pages::retrieval::{PAGES_FTS_CHANGED_SQL, PAGES_FTS_SQL};

/// A scratch folder that is removed when the test ends.
struct Scratch(PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn scratch(name: &str) -> Scratch {
    let dir = std::env::temp_dir().join(format!("oculus-vocab-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    Scratch(dir)
}

/// One subject with a lecture that has a transcript, a file, and the pages
/// every test adds to.
async fn library(dir: &std::path::Path) -> SqlitePool {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    sqlx::raw_sql(
        "CREATE TABLE subjects (id INTEGER PRIMARY KEY, code TEXT, name TEXT,
            kind TEXT NOT NULL DEFAULT 'subject');
         CREATE TABLE files (id INTEGER PRIMARY KEY, filename TEXT);
         CREATE TABLE pages (id INTEGER PRIMARY KEY AUTOINCREMENT, file_id INTEGER NOT NULL,
            page_no INTEGER NOT NULL, markdown TEXT NOT NULL DEFAULT '', embedding BLOB,
            UNIQUE(file_id, page_no));
         CREATE TABLE lectures (id TEXT PRIMARY KEY, subject_id INTEGER, title TEXT, date TEXT,
            transcript_path TEXT, folder_rel TEXT, intro_secs REAL, echo_intro_secs REAL);
         INSERT INTO subjects (id, code, name) VALUES (1, 'MAST10006', 'Calculus Two');
         INSERT INTO subjects (id, code, name, kind) VALUES (2, 'TOPLEVEL', 'Loose files', 'top');
         INSERT INTO files VALUES (1, 'partial_fractions_notes.pdf');",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::raw_sql(PAGES_FTS_SQL).execute(&pool).await.unwrap();
    sqlx::raw_sql(PAGES_FTS_CHANGED_SQL)
        .execute(&pool)
        .await
        .unwrap();
    let vtt = dir.join("a.vtt");
    std::fs::write(
        &vtt,
        "WEBVTT\n\n00:00:05.000 --> 00:00:09.000\nso Fubini lets us swap the order\n\n\
         00:01:05.000 --> 00:01:09.000\nand Fubini again, the order of integration\n",
    )
    .unwrap();
    sqlx::query(
        "INSERT INTO lectures VALUES ('a', 1, 'Iterated integrals', '2026-03-02T09:00:00Z', ?1, NULL, NULL, NULL)",
    )
    .bind(vtt.to_string_lossy().to_string())
    .execute(&pool)
    .await
    .unwrap();
    pool
}

async fn page(pool: &SqlitePool, no: i64, markdown: &str) {
    sqlx::query("INSERT INTO pages (file_id, page_no, markdown) VALUES (1, ?1, ?2)")
        .bind(no)
        .bind(markdown)
        .execute(pool)
        .await
        .unwrap();
}

fn find<'a>(words: &'a [Word], word: &str) -> Option<&'a Word> {
    words.iter().find(|w| w.0 == word)
}

#[tokio::test]
async fn page_words_are_letters_on_two_pages_and_names_come_from_titles() {
    let dir = scratch("filters");
    let pool = library(&dir.0).await;
    page(
        &pool,
        1,
        "Integrals of fractions, then x2y and of; singleton",
    )
    .await;
    page(
        &pool,
        2,
        "More fractions and integrals; also in 1234 and abcdefghijklmnopqrstuvwxyzabc",
    )
    .await;
    page(&pool, 3, "abcdefghijklmnopqrstuvwxyzabc fractions").await;
    let held = Held::default();
    let v = held.read(&pool, &dir.0, &Cache::new(), None).await.unwrap();
    let course = v.course.unwrap();
    // Two or more pages, letters only, three to twenty-four of them.
    assert!(find(&course, "fractions").is_some());
    assert!(find(&course, "integrals").is_some());
    assert!(find(&course, "singleton").is_none());
    assert!(find(&course, "x2y").is_none());
    assert!(find(&course, "of").is_none());
    assert!(find(&course, "1234").is_none());
    assert!(find(&course, "abcdefghijklmnopqrstuvwxyzabc").is_none());
    // File, lecture and subject names, and the subject code's letters.
    for word in ["partial", "notes", "iterated", "calculus", "mast"] {
        assert!(find(&course, word).is_some(), "{word}");
    }
    assert!(find(&course, "mast10006").is_none());
    // The reserved top-level row is no subject.
    assert!(find(&course, "toplevel").is_none() && find(&course, "loose").is_none());
    // The frequency is the occurrence count, the list is most frequent first.
    assert!(find(&course, "fractions").unwrap().1 >= 3);
    assert!(course.windows(2).all(|w| w[0].1 >= w[1].1));
}

#[tokio::test]
async fn the_lecture_list_holds_only_what_the_lectures_say_and_marks_names() {
    let dir = scratch("lectures");
    let pool = library(&dir.0).await;
    page(&pool, 1, "pages only word").await;
    page(&pool, 2, "pages only word").await;
    let v = Held::default()
        .read(&pool, &dir.0, &Cache::new(), None)
        .await
        .unwrap();
    let lectures = v.lectures.unwrap();
    let course = v.course.unwrap();
    // Said twice, capitalised both times.
    assert_eq!(
        find(&lectures, "fubini").map(|w| (w.1, w.2)),
        Some((2, true))
    );
    assert_eq!(
        find(&lectures, "order").map(|w| (w.1, w.2)),
        Some((2, false))
    );
    // Said once, or only written down.
    assert!(find(&lectures, "swap").is_none());
    assert!(find(&lectures, "pages").is_none());
    assert!(find(&lectures, "iterated").is_none());
    // The course has them all.
    assert!(find(&course, "fubini").is_some());
    assert!(find(&course, "pages").is_some());
}

#[tokio::test]
async fn the_words_are_kept_until_the_stamp_moves() {
    let dir = scratch("stamp");
    let pool = library(&dir.0).await;
    page(&pool, 1, "limits everywhere").await;
    page(&pool, 2, "limits everywhere").await;
    let held = Held::default();
    let cache = Cache::new();
    let first = held.read(&pool, &dir.0, &cache, None).await.unwrap();
    assert!(find(first.course.as_ref().unwrap(), "limits").is_some());

    // Nothing moved: the stamp alone comes back, and the lectures were not rebuilt.
    let same = held
        .read(&pool, &dir.0, &cache, Some(&first.stamp))
        .await
        .unwrap();
    assert_eq!(same.stamp, first.stamp);
    assert!(same.course.is_none() && same.lectures.is_none());
    assert_eq!(cache.builds(), 1);

    // A page the index gains.
    page(&pool, 3, "series series").await;
    page(&pool, 4, "series").await;
    let more = held
        .read(&pool, &dir.0, &cache, Some(&first.stamp))
        .await
        .unwrap();
    assert_ne!(more.stamp, first.stamp);
    assert!(find(more.course.as_ref().unwrap(), "series").is_some());

    // A file renamed, and a transcript rewritten.
    sqlx::query("UPDATE files SET filename = 'sequences.pdf'")
        .execute(&pool)
        .await
        .unwrap();
    let renamed = held
        .read(&pool, &dir.0, &cache, Some(&more.stamp))
        .await
        .unwrap();
    assert!(find(renamed.course.as_ref().unwrap(), "sequences").is_some());
    std::fs::write(
        dir.0.join("a.vtt"),
        "WEBVTT\n\n00:00:05.000 --> 00:00:09.000\nconvergence convergence\n",
    )
    .unwrap();
    let said = held
        .read(&pool, &dir.0, &cache, Some(&renamed.stamp))
        .await
        .unwrap();
    assert_ne!(said.stamp, renamed.stamp);
    assert!(find(said.lectures.as_ref().unwrap(), "convergence").is_some());
    assert!(find(said.lectures.as_ref().unwrap(), "fubini").is_none());
}
