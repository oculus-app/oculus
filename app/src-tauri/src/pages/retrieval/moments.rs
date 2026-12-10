//! Lecture moments in the page ranking: `lecture_spans` whose slide frame
//! was embedded into the pages' space (`lectures::spans`), scored against the
//! same query vector and filtered on the same model and dim.

use std::path::Path;

use sqlx::Row;

use super::search::{among, score_blob};
use super::MomentHit;
use crate::db::store::pool;
use crate::sources::echo360::timeline::lecture_second;

/// The best `limit` spans in scope, best first, read in one snapshot.
/// Seconds come back in lecture time (the player's clock); they are stored on
/// the file's timeline.
pub(super) async fn rank_moments(
    db_file: &Path,
    qvec: &[f32],
    model: &str,
    dim: i64,
    limit: usize,
    subject_ids: &[i64],
) -> Result<Vec<MomentHit>, String> {
    let sql = format!(
        "SELECT s.id, s.embedding FROM lecture_spans s JOIN lectures l ON l.id = s.lecture_id
          WHERE s.embedding IS NOT NULL AND s.embed_model = ?1 AND s.embed_dim = ?2{}",
        among("l.subject_id", subject_ids)
    );
    let db = pool(db_file).await?;
    let mut tx = db.begin().await.map_err(|e| e.to_string())?;
    let rows = sqlx::query(&sql)
        .bind(model)
        .bind(dim)
        .fetch_all(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    let mut scored: Vec<(i64, f32)> = Vec::with_capacity(rows.len());
    for row in rows {
        let blob: &[u8] = row.try_get("embedding").map_err(|e| e.to_string())?;
        if let Some(score) = score_blob(blob, qvec) {
            scored.push((row.try_get("id").map_err(|e| e.to_string())?, score));
        }
    }
    // Stable, so equal scores keep the scan's order.
    scored.sort_by(|a, b| b.1.total_cmp(&a.1));
    scored.truncate(limit);

    let mut hits = Vec::with_capacity(scored.len());
    for (id, score) in scored {
        let row = sqlx::query(
            "SELECT s.lecture_id, s.start_seconds, s.end_seconds, s.frame,
                    l.title, l.date, l.subject_id, l.intro_secs, l.folder_rel
               FROM lecture_spans s JOIN lectures l ON l.id = s.lecture_id
              WHERE s.id = ?1",
        )
        .bind(id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
        let intro: Option<f64> = row.try_get("intro_secs").map_err(|e| e.to_string())?;
        let second = |column: &str| -> Result<u32, String> {
            let file: i64 = row.try_get(column).map_err(|e| e.to_string())?;
            Ok(lecture_second(file.max(0) as u32, intro))
        };
        hits.push(MomentHit {
            lecture_id: row.try_get("lecture_id").map_err(|e| e.to_string())?,
            title: row.try_get("title").map_err(|e| e.to_string())?,
            date: row.try_get("date").map_err(|e| e.to_string())?,
            subject_id: row.try_get("subject_id").map_err(|e| e.to_string())?,
            start_seconds: second("start_seconds")?,
            end_seconds: second("end_seconds")?,
            folder: row.try_get("folder_rel").map_err(|e| e.to_string())?,
            frame: row.try_get("frame").map_err(|e| e.to_string())?,
            score,
        });
    }
    tx.commit().await.map_err(|e| e.to_string())?;
    db.close().await;
    Ok(hits)
}
