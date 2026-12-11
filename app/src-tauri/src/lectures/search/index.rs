//! bm25 over the windows, from an FTS5 table in a private in-memory database
//! that lives as long as its [`Index`]. Porter stemming over unicode61, so "entangled"
//! finds "entanglement".

use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, SqliteConnection};

use super::query::{matching, Words};
use super::windows::Window;

/// The FTS5 table of one set of windows, built once and asked many times.
pub(super) struct Index {
    db: SqliteConnection,
}

impl Index {
    /// Index `windows`; a window's rowid is its index + 1.
    pub(super) async fn build(windows: &[Window]) -> Result<Self, String> {
        let err = |e: sqlx::Error| e.to_string();
        let mut db = SqliteConnectOptions::new()
            .in_memory(true)
            .connect()
            .await
            .map_err(err)?;
        // Contentless: only the index is kept, and bm25 needs nothing else.
        sqlx::query(
            "CREATE VIRTUAL TABLE win USING fts5(text, content='', tokenize='porter unicode61')",
        )
        .execute(&mut db)
        .await
        .map_err(err)?;
        // One statement for every window.
        let texts: Vec<&str> = windows.iter().map(|w| w.text.as_str()).collect();
        let texts = serde_json::to_string(&texts).map_err(|e| e.to_string())?;
        sqlx::query("INSERT INTO win(rowid, text) SELECT key + 1, value FROM json_each(?1)")
            .bind(texts)
            .execute(&mut db)
            .await
            .map_err(err)?;
        Ok(Self { db })
    }

    /// The best `limit` windows holding `words` of `terms`, as (index into the
    /// windows built, bm25 score), best first; with `only`, just those
    /// window indices. FTS5's bm25 is lower for a better match; the score
    /// here is its negation, so higher is better. Document frequencies are
    /// those of every window built, whatever `only` keeps.
    pub(super) async fn rank(
        &mut self,
        terms: &[String],
        words: Words,
        limit: usize,
        only: Option<&[usize]>,
    ) -> Result<Vec<(usize, f64)>, String> {
        if terms.is_empty() {
            return Ok(Vec::new());
        }
        let rowids = only.map(|only| {
            let rowids: Vec<usize> = only.iter().map(|at| at + 1).collect();
            serde_json::to_string(&rowids).unwrap_or_else(|_| "[]".into())
        });
        let rows: Vec<(i64, f64)> = sqlx::query_as(
            "SELECT rowid, bm25(win) FROM win
              WHERE win MATCH ?1 AND (?3 IS NULL OR rowid IN (SELECT value FROM json_each(?3)))
              ORDER BY bm25(win) LIMIT ?2",
        )
        .bind(matching(terms, words))
        .bind(limit as i64)
        .bind(rowids)
        .fetch_all(&mut self.db)
        .await
        .map_err(|e| e.to_string())?;
        Ok(rows
            .into_iter()
            .map(|(rowid, bm25)| (rowid as usize - 1, -bm25))
            .collect())
    }
}

/// The best `limit` windows of `windows` for `terms`, from an index built for
/// this call.
pub(super) async fn rank(
    windows: &[Window],
    terms: &[String],
    limit: usize,
) -> Result<Vec<(usize, f64)>, String> {
    if windows.is_empty() || terms.is_empty() {
        return Ok(Vec::new());
    }
    Index::build(windows)
        .await?
        .rank(terms, Words::Any, limit, None)
        .await
}
