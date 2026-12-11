//! The words the library says, for "did you mean" (`app/src/lib/search/suggest.ts`).
//! Two lists: the course's (parsed page text, file names, lecture and subject
//! titles, and what the lectures say) and the lectures' alone, which the
//! transcript find suggests from. Each word comes with how often it occurs and
//! whether it reads as a name.
//!
//! The page words are `pages_fts`'s own terms, read through `fts5vocab`: only
//! letters, three to twenty-four of them, on at least two pages, which leaves
//! out the typos of scanned text. They are held between calls and read again
//! when the stamp (page count, newest page, bytes of page text, and the
//! names of files, lectures and subjects) differs. The lecture words come
//! from the lecture search cache (`lectures::search::Cache`), which rebuilds
//! itself when a transcript changes, so no writer has to tell this one.

use std::collections::HashMap;
use std::path::Path;

use serde::Serialize;
use sqlx::{Row, SqlitePool};
use tokio::sync::Mutex;

use crate::lectures::search::{tally, Cache, SaidWord};

/// `(word, times it occurs, reads as a name)`.
pub type Word = (String, u32, bool);

/// What `library_vocabulary` returns: the lists are left out when the caller
/// already holds them (`since` equals `stamp`).
#[derive(Debug, Serialize, PartialEq)]
pub struct Vocabulary {
    pub stamp: String,
    pub course: Option<Vec<Word>>,
    pub lectures: Option<Vec<Word>>,
}

#[derive(Default)]
struct State {
    /// The page, file, lecture and subject words under the stamp they were read at.
    base: Option<(String, HashMap<String, u32>)>,
    /// Both lists under the stamp they were merged at.
    merged: Option<(String, Vec<Word>, Vec<Word>)>,
}

/// The vocabulary, held between calls.
#[derive(Default)]
pub struct Held(Mutex<State>);

/// The app's vocabulary.
pub fn shared() -> &'static Held {
    static SHARED: std::sync::OnceLock<Held> = std::sync::OnceLock::new();
    SHARED.get_or_init(Held::default)
}

impl Held {
    /// The vocabulary of `pool`'s library, rebuilt where its stamp moved.
    pub async fn read(
        &self,
        pool: &SqlitePool,
        data_dir: &Path,
        lectures: &Cache,
        since: Option<&str>,
    ) -> Result<Vocabulary, String> {
        let mut state = self.0.lock().await;
        let (said, builds) = lectures.words(pool, data_dir).await?;
        let pages = page_stamp(pool).await?;
        if state.base.as_ref().is_none_or(|(s, _)| *s != pages) {
            state.base = Some((pages.clone(), page_words(pool).await?));
        }
        let stamp = format!("{pages}|{builds}");
        if state.merged.as_ref().is_none_or(|(s, _, _)| *s != stamp) {
            let base = state.base.as_ref().map(|(_, w)| w).expect("read above");
            state.merged = Some((stamp.clone(), merge(base, &said), listed(&said)));
        }
        let (_, course, lectures) = state.merged.as_ref().expect("merged above");
        let held = since == Some(stamp.as_str());
        Ok(Vocabulary {
            stamp,
            course: (!held).then(|| course.clone()),
            lectures: (!held).then(|| lectures.clone()),
        })
    }
}

/// `base` plus what the lectures say, most frequent first.
fn merge(base: &HashMap<String, u32>, said: &[SaidWord]) -> Vec<Word> {
    let mut all: HashMap<&str, (u32, bool)> = base
        .iter()
        .map(|(w, n)| (w.as_str(), (*n, false)))
        .collect();
    for (word, n, proper) in said {
        let entry = all.entry(word).or_default();
        entry.0 = entry.0.saturating_add(*n);
        entry.1 |= *proper;
    }
    ordered(all.into_iter().map(|(w, (n, p))| (w.to_string(), n, p)))
}

fn listed(said: &[SaidWord]) -> Vec<Word> {
    ordered(said.iter().cloned())
}

fn ordered(words: impl Iterator<Item = Word>) -> Vec<Word> {
    let mut out: Vec<Word> = words.collect();
    out.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    out
}

/// What the page words and name words were read under. Cheap: counts, the
/// newest id, and lengths (a blob's length is in its record header, so no
/// page text is read).
async fn page_stamp(pool: &SqlitePool) -> Result<String, String> {
    let row = sqlx::query(
        "SELECT (SELECT count(*) || ':' || coalesce(max(id), 0) || ':'
                        || coalesce(sum(length(CAST(markdown AS BLOB))), 0) FROM pages) AS pages,
                (SELECT count(*) || ':' || coalesce(sum(length(filename)), 0) FROM files) AS files,
                (SELECT count(*) || ':' || coalesce(sum(length(title)), 0) FROM lectures) AS lectures,
                (SELECT count(*) || ':' || coalesce(sum(length(code) + length(name)), 0)
                   FROM subjects WHERE kind = 'subject') AS subjects",
    )
    .fetch_one(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(["pages", "files", "lectures", "subjects"]
        .iter()
        .map(|c| row.get::<String, _>(*c))
        .collect::<Vec<_>>()
        .join("|"))
}

/// Terms of `pages_fts`, plus the words of file names, lecture titles and
/// subject names and code letters.
async fn page_words(pool: &SqlitePool) -> Result<HashMap<String, u32>, String> {
    let mut words: HashMap<String, u32> = HashMap::new();
    let mut conn = pool.acquire().await.map_err(|e| e.to_string())?;
    // A temp table lives on its connection, so it is made and dropped here.
    sqlx::query(
        "CREATE VIRTUAL TABLE IF NOT EXISTS temp.pages_vocab USING fts5vocab(main, pages_fts, 'row')",
    )
    .execute(&mut *conn)
    .await
    .map_err(|e| e.to_string())?;
    let terms = sqlx::query(
        "SELECT term, cnt FROM temp.pages_vocab
          WHERE doc >= 2 AND length(term) BETWEEN 3 AND 24 AND term NOT GLOB '*[^a-z]*'",
    )
    .fetch_all(&mut *conn)
    .await;
    sqlx::query("DROP TABLE IF EXISTS temp.pages_vocab")
        .execute(&mut *conn)
        .await
        .ok();
    for row in terms.map_err(|e| e.to_string())? {
        let cnt: i64 = row.get("cnt");
        words.insert(row.get("term"), u32::try_from(cnt).unwrap_or(u32::MAX));
    }
    drop(conn);

    let mut names: Vec<String> = Vec::new();
    for sql in [
        "SELECT filename FROM files",
        "SELECT title FROM lectures",
        "SELECT name FROM subjects WHERE kind = 'subject'",
        // `MAST10006`'s letters: a word on its own.
        "SELECT code FROM subjects WHERE kind = 'subject'",
    ] {
        let rows: Vec<String> = sqlx::query_scalar(sql)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;
        let code = sql.starts_with("SELECT code");
        names.extend(rows.into_iter().map(|r| {
            if code {
                r.chars().take_while(|c| c.is_alphabetic()).collect()
            } else {
                r
            }
        }));
    }
    for (word, t) in tally(names.iter().map(String::as_str)) {
        let n = words.entry(word).or_default();
        *n = n.saturating_add(t.count);
    }
    Ok(words)
}
