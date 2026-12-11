//! The index run's lecture half: what waits, and embedding one lecture. Only
//! lectures already cut reach the queue (`app/src/stores/sync/indexStore.ts`):
//! by the app after a download (`auto`), or by `oculus lecture spans`.

use crate::db::store::{db_path, outstanding_span_frames, pool, SpanBacklog};
use crate::embed::{EMBED_DIM, EMBED_MODEL};

/// Lectures whose cut frames have no vector in the current space, oldest
/// first. Reads the database only; sends nothing.
#[tauri::command]
pub async fn lecture_span_backlog() -> Result<Vec<SpanBacklog>, String> {
    let db = pool(&db_path()).await?;
    let found = outstanding_span_frames(&db, EMBED_MODEL, EMBED_DIM as i64).await;
    db.close().await;
    found
}

/// Embed one lecture's outstanding frames (billed). Returns the count.
#[tauri::command]
pub async fn lecture_embed_spans(lecture_id: String) -> Result<super::EmbedOutcome, String> {
    let data_dir = crate::library::paths::data_dir();
    let db = pool(&db_path()).await?;
    let rt = tokio::runtime::Handle::current();
    let result = tauri::async_runtime::spawn_blocking({
        let db = db.clone();
        move || super::embed(&rt, &db, &data_dir, &lecture_id, |_, _| {})
    })
    .await
    .map_err(|e| e.to_string())?;
    db.close().await;
    result
}
