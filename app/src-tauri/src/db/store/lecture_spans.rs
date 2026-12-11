//! The `lecture_spans` rows (`lectures::spans` cuts and embeds them; the
//! page ranking and the index estimate read them).

use serde::Serialize;
use sqlx::{Row, SqlitePool};

/// One span to store: where it runs on the file's timeline, how it was cut,
/// and its frame (data-dir-relative), which only a slide span has.
pub struct NewSpan {
    pub start: u32,
    pub end: u32,
    pub cut: &'static str,
    pub frame: Option<String>,
}

/// Replace a lecture's spans in one transaction, so a failed cut keeps the
/// old set, and mark the lecture `ready`, whoever cut it. A re-cut drops the
/// old vectors with the old spans.
pub async fn save_spans(
    pool: &SqlitePool,
    lecture_id: &str,
    spans: &[NewSpan],
) -> Result<(), String> {
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    sqlx::query("DELETE FROM lecture_spans WHERE lecture_id = ?1")
        .bind(lecture_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    for new in spans {
        sqlx::query(
            "INSERT INTO lecture_spans (lecture_id, start_seconds, end_seconds, cut, frame)
             VALUES (?1, ?2, ?3, ?4, ?5)",
        )
        .bind(lecture_id)
        .bind(i64::from(new.start))
        .bind(i64::from(new.end))
        .bind(new.cut)
        .bind(&new.frame)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    }
    sqlx::query("UPDATE lectures SET span_status = 'ready', span_error = NULL WHERE id = ?1")
        .bind(lecture_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())
}

/// The app's background cut of a lecture: `running`, or `error` with why.
/// `ready` is [`save_spans`]' to write, with the spans.
pub async fn set_span_status(
    pool: &SqlitePool,
    lecture_id: &str,
    status: &str,
    error: Option<&str>,
) -> Result<(), String> {
    sqlx::query("UPDATE lectures SET span_status = ?1, span_error = ?2 WHERE id = ?3")
        .bind(status)
        .bind(error)
        .bind(lecture_id)
        .execute(pool)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Cuts killed mid-run, cleared at startup so the next download cuts again.
pub async fn reconcile_span_status(pool: &SqlitePool) -> Result<u64, String> {
    sqlx::query("UPDATE lectures SET span_status = NULL WHERE span_status = 'running'")
        .execute(pool)
        .await
        .map(|r| r.rows_affected())
        .map_err(|e| e.to_string())
}

/// Let a failed cut be tried again: its error goes, so the lecture reads as
/// never tried until the queue reaches it.
pub async fn clear_span_error(pool: &SqlitePool, lecture_id: &str) -> Result<(), String> {
    sqlx::query(
        "UPDATE lectures SET span_status = NULL, span_error = NULL
          WHERE id = ?1 AND span_status = 'error'",
    )
    .bind(lecture_id)
    .execute(pool)
    .await
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// Lectures with a slide video on record, no spans and no cut tried:
/// `(id, video_path)`, oldest first. A failed cut (`error`) is left out, so
/// it is retried only from its player; whether the file is still on disk is
/// the caller's to check.
pub async fn uncut_downloads(pool: &SqlitePool) -> Result<Vec<(String, String)>, String> {
    sqlx::query_as(
        "SELECT l.id, l.video_path FROM lectures l
          WHERE COALESCE(l.video_path, '') != ''
            AND COALESCE(l.span_status, '') = ''
            AND NOT EXISTS (SELECT 1 FROM lecture_spans s WHERE s.lecture_id = l.id)
          ORDER BY l.date, l.id",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())
}

/// How many spans a lecture has, whichever way it was cut.
pub async fn span_count(pool: &SqlitePool, lecture_id: &str) -> Result<i64, String> {
    sqlx::query_scalar("SELECT COUNT(*) FROM lecture_spans WHERE lecture_id = ?1")
        .bind(lecture_id)
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())
}

/// A lecture's spans with a frame and no vector in the space `(model, dim)`:
/// `(span id, data-dir-relative frame)`, in play order.
pub async fn pending_span_frames(
    pool: &SqlitePool,
    lecture_id: &str,
    model: &str,
    dim: i64,
) -> Result<Vec<(i64, String)>, String> {
    let rows = sqlx::query(
        "SELECT id, frame FROM lecture_spans
          WHERE lecture_id = ?1 AND frame IS NOT NULL
            AND NOT (embedding IS NOT NULL AND embed_model = ?2 AND embed_dim = ?3)
          ORDER BY start_seconds",
    )
    .bind(lecture_id)
    .bind(model)
    .bind(dim)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;
    rows.iter()
        .map(|row| Ok((row.try_get("id")?, row.try_get("frame")?)))
        .collect::<Result<_, sqlx::Error>>()
        .map_err(|e| e.to_string())
}

/// Store one span's vector, stamped with its space.
pub async fn set_span_vector(
    pool: &SqlitePool,
    id: i64,
    blob: &[u8],
    model: &str,
    dim: i64,
) -> Result<(), String> {
    sqlx::query(
        "UPDATE lecture_spans
            SET embedding = ?1, embed_model = ?2, embed_dim = ?3, embedded_at = datetime('now')
          WHERE id = ?4",
    )
    .bind(blob)
    .bind(model)
    .bind(dim)
    .bind(id)
    .execute(pool)
    .await
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// A lecture with frames still to embed in the current space.
#[derive(Debug, Clone, Serialize)]
pub struct SpanBacklog {
    pub lecture_id: String,
    pub title: String,
    pub subject_id: i64,
    /// Data-dir-relative frames, in play order.
    pub frames: Vec<String>,
}

/// Every lecture with cut frames and no vector for them in `(model, dim)`:
/// the lecture half of the index backlog, oldest lecture first. Only spans
/// already cut count, so nothing here was decoded to answer.
pub async fn outstanding_span_frames(
    pool: &SqlitePool,
    model: &str,
    dim: i64,
) -> Result<Vec<SpanBacklog>, String> {
    let rows = sqlx::query(
        "SELECT s.lecture_id, l.title, l.subject_id, s.frame
           FROM lecture_spans s JOIN lectures l ON l.id = s.lecture_id
          WHERE s.frame IS NOT NULL
            AND NOT (s.embedding IS NOT NULL AND s.embed_model = ?1 AND s.embed_dim = ?2)
          ORDER BY l.date, s.lecture_id, s.start_seconds",
    )
    .bind(model)
    .bind(dim)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;
    let mut out: Vec<SpanBacklog> = Vec::new();
    for row in &rows {
        let lecture_id: String = row.try_get("lecture_id").map_err(|e| e.to_string())?;
        let frame: String = row.try_get("frame").map_err(|e| e.to_string())?;
        match out.last_mut() {
            Some(last) if last.lecture_id == lecture_id => last.frames.push(frame),
            _ => out.push(SpanBacklog {
                lecture_id,
                title: row.try_get("title").map_err(|e| e.to_string())?,
                subject_id: row.try_get("subject_id").map_err(|e| e.to_string())?,
                frames: vec![frame],
            }),
        }
    }
    Ok(out)
}
