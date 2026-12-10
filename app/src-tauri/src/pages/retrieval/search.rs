use std::collections::HashMap;
use std::path::Path;

use sqlx::Row;

use crate::db::store::pool;
use crate::embed;

use super::moments::rank_moments;
use super::plumbing::current_space;
use super::{Ranked, SearchHit};

/// Rank pages and lecture moments against a natural-language query.
///
/// `subject_id` scopes the scan to one subject; omit it to search everything.
pub async fn search(
    db_file: &Path,
    query: String,
    limit: i64,
    subject_id: Option<i64>,
) -> Result<Vec<Ranked>, String> {
    let ids: Vec<i64> = subject_id.into_iter().collect();
    search_in(db_file, query, limit, &ids, &[]).await
}

/// `search`, but over a set of subjects (empty means every subject), so the
/// CLI's prefix codes embed the query once, and over `file_ids` alone when it
/// names any (lecture moments are not files, so then none come back). Pages
/// and moments are scored against one query vector in one space and merged
/// by score into one list of at most `limit`. A scope with nothing in the
/// current space has no hits, and says so without embedding the query: that
/// call is billed and fails offline.
pub async fn search_in(
    db_file: &Path,
    query: String,
    limit: i64,
    subject_ids: &[i64],
    file_ids: &[i64],
) -> Result<Vec<Ranked>, String> {
    if !any_ranked(db_file, subject_ids, file_ids).await? {
        return Ok(Vec::new());
    }
    let (qvec, model, dim) = tauri::async_runtime::spawn_blocking(move || {
        let backend = embed::backend()?;
        // Before the query costs anything; also names the space to scan.
        let health = embed::preflight(backend.as_ref())?;
        let vector = backend.embed_query(&query)?;
        Ok::<_, embed::EmbedError>((vector, health.model, health.dim))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;

    if qvec.len() != dim {
        return Err(format!(
            "query vector is {} dims, the backend claims {dim}",
            qvec.len()
        ));
    }
    let pages = rank(
        db_file,
        &qvec,
        &model,
        dim as i64,
        limit,
        subject_ids,
        file_ids,
    )
    .await?;
    let moments = if file_ids.is_empty() {
        let limit = limit.clamp(1, 50) as usize;
        rank_moments(db_file, &qvec, &model, dim as i64, limit, subject_ids).await?
    } else {
        Vec::new()
    };
    Ok(merge(pages, moments, limit))
}

/// Both lists by score, best first, at most `limit` (as `rank` clamps it); a
/// tie keeps the page first.
pub(super) fn merge(
    pages: Vec<SearchHit>,
    moments: Vec<super::MomentHit>,
    limit: i64,
) -> Vec<Ranked> {
    let mut all: Vec<Ranked> = pages
        .into_iter()
        .map(Ranked::Page)
        .chain(moments.into_iter().map(Ranked::Moment))
        .collect();
    all.sort_by(|a, b| b.score().total_cmp(&a.score()));
    all.truncate(limit.clamp(1, 50) as usize);
    all
}

/// Whether the scope holds a page or (with no `file_ids`) a lecture moment
/// `search_in` would score.
pub(super) async fn any_ranked(
    db_file: &Path,
    subject_ids: &[i64],
    file_ids: &[i64],
) -> Result<bool, String> {
    let (model, dim) = current_space();
    let moments = if file_ids.is_empty() {
        format!(
            " OR EXISTS(SELECT 1 FROM lecture_spans s JOIN lectures l ON l.id = s.lecture_id
              WHERE s.embedding IS NOT NULL AND s.embed_model = ?1 AND s.embed_dim = ?2{})",
            among("l.subject_id", subject_ids)
        )
    } else {
        String::new()
    };
    let sql = format!(
        "SELECT EXISTS(SELECT 1 FROM pages p JOIN files f ON f.id = p.file_id
          WHERE p.embedding IS NOT NULL AND p.embed_model = ?1 AND p.embed_dim = ?2{}{}){moments}",
        among("f.subject_id", subject_ids),
        among("f.id", file_ids)
    );
    let db = pool(db_file).await?;
    let found = sqlx::query_scalar::<_, bool>(&sql)
        .bind(model)
        .bind(dim)
        .fetch_one(&db)
        .await
        .map_err(|e| e.to_string());
    db.close().await;
    found
}

/// ` AND column IN (…)`, or nothing for an empty list. Inlined: sqlx has no
/// list binding, and these are i64s.
pub(super) fn among(column: &str, ids: &[i64]) -> String {
    if ids.is_empty() {
        return String::new();
    }
    let list: Vec<String> = ids.iter().map(|i| i.to_string()).collect();
    format!(" AND {column} IN ({})", list.join(","))
}

pub(super) fn score_blob(blob: &[u8], qvec: &[f32]) -> Option<f32> {
    if blob.len() / 2 != qvec.len() {
        return None;
    }
    Some(
        blob.as_chunks::<2>()
            .0
            .iter()
            .zip(qvec)
            .map(|(&bytes, query)| half::f16::from_le_bytes(bytes).to_f32() * query)
            .sum(),
    )
}

/// Score on a blocking worker, keep only the requested matches, and hydrate
/// their markdown after ranking. Both reads share one SQLite snapshot.
pub(super) async fn rank(
    db_file: &Path,
    qvec: &[f32],
    model: &str,
    dim: i64,
    limit: i64,
    subject_ids: &[i64],
    file_ids: &[i64],
) -> Result<Vec<SearchHit>, String> {
    let limit = limit.clamp(1, 50) as usize;
    let db = pool(db_file).await?;
    let mut tx = db.begin().await.map_err(|e| e.to_string())?;
    // In SQL, so both narrow the scan before the best `limit` are taken.
    let filter = format!(
        "{}{}",
        among("f.subject_id", subject_ids),
        among("f.id", file_ids)
    );
    // The space predicate, in SQL so retired vectors are never decoded.
    let sql = format!(
        r#"
        SELECT p.id, p.embedding
        FROM pages p
        JOIN files f ON f.id = p.file_id
        WHERE p.embedding IS NOT NULL
          AND p.embed_model = ?1
          AND p.embed_dim   = ?2{filter}
    "#
    );
    let rows = sqlx::query(&sql)
        .bind(model)
        .bind(dim)
        .fetch_all(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    let qvec = qvec.to_vec();
    let best = tauri::async_runtime::spawn_blocking(move || {
        let mut scored: Vec<(i64, f32)> = Vec::with_capacity(rows.len());
        for row in rows {
            let blob: &[u8] = row.try_get("embedding").map_err(|e| e.to_string())?;
            let Some(score) = score_blob(blob, &qvec) else {
                continue;
            };
            scored.push((row.try_get("id").map_err(|e| e.to_string())?, score));
        }
        // Stable, so equal scores keep the scan's order.
        scored.sort_by(|a, b| b.1.total_cmp(&a.1));
        scored.truncate(limit);
        Ok::<_, String>(scored)
    })
    .await
    .map_err(|e| e.to_string())??;

    let mut hits = Vec::with_capacity(best.len());
    if !best.is_empty() {
        let ids = best
            .iter()
            .map(|(id, _)| id.to_string())
            .collect::<Vec<_>>()
            .join(",");
        let sql = format!(
            "SELECT p.id, p.file_id, p.page_no, p.markdown, f.filename, f.relative_path, f.subject_id
             FROM pages p JOIN files f ON f.id = p.file_id WHERE p.id IN ({ids})"
        );
        let rows = sqlx::query(&sql)
            .fetch_all(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;
        let mut rows: HashMap<i64, _> = rows
            .into_iter()
            .map(|row| row.try_get("id").map(|id| (id, row)))
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?;
        for (id, score) in best {
            let row = rows
                .remove(&id)
                .ok_or_else(|| format!("ranked page {id} vanished"))?;
            hits.push(SearchHit {
                file_id: row.try_get("file_id").map_err(|e| e.to_string())?,
                page_no: row.try_get("page_no").map_err(|e| e.to_string())?,
                score,
                filename: row.try_get("filename").map_err(|e| e.to_string())?,
                relative_path: row.try_get("relative_path").map_err(|e| e.to_string())?,
                subject_id: row.try_get("subject_id").map_err(|e| e.to_string())?,
                markdown: row.try_get("markdown").map_err(|e| e.to_string())?,
            });
        }
    }
    tx.commit().await.map_err(|e| e.to_string())?;
    db.close().await;
    Ok(hits)
}
