//! bm25 over the windows, from an FTS5 table in a private in-memory database
//! that lives for one call. Porter stemming over unicode61, so "entangled"
//! finds "entanglement".

use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection};

use super::query::match_any;
use super::windows::Window;

/// The best `limit` windows holding any of `terms`, as (index into
/// `windows`, bm25 score), best first. FTS5's bm25 is lower for a better
/// match; the score here is its negation, so higher is better.
pub(super) async fn rank(
    windows: &[Window],
    terms: &[String],
    limit: usize,
) -> Result<Vec<(usize, f64)>, String> {
    if windows.is_empty() || terms.is_empty() {
        return Ok(Vec::new());
    }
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
    // One statement for every window: rowid is the window's index + 1.
    let texts: Vec<&str> = windows.iter().map(|w| w.text.as_str()).collect();
    let texts = serde_json::to_string(&texts).map_err(|e| e.to_string())?;
    sqlx::query("INSERT INTO win(rowid, text) SELECT key + 1, value FROM json_each(?1)")
        .bind(texts)
        .execute(&mut db)
        .await
        .map_err(err)?;
    let rows: Vec<(i64, f64)> = sqlx::query_as(
        "SELECT rowid, bm25(win) FROM win WHERE win MATCH ?1 ORDER BY bm25(win) LIMIT ?2",
    )
    .bind(match_any(terms))
    .bind(limit as i64)
    .fetch_all(&mut db)
    .await
    .map_err(err)?;
    db.close().await.map_err(err)?;
    Ok(rows
        .into_iter()
        .map(|(rowid, bm25)| (rowid as usize - 1, -bm25))
        .collect())
}
