//! The index run's lecture half: what waits, and embedding one lecture. Only
//! lectures already cut reach the queue (`app/src/stores/sync/indexStore.ts`):
//! by the app after a download (`auto`), or by `oculus lecture spans`. Also
//! the local cut's own commands: Settings' count and button for lectures
//! downloaded before the app cut, and the player's retry. None of them embed.

use std::path::PathBuf;

use serde::Serialize;
use tauri::{AppHandle, Manager};

use super::auto;
use crate::db::store::{clear_span_error, db_path, outstanding_span_frames, pool, SpanBacklog};
use crate::embed::{EMBED_DIM, EMBED_MODEL};

/// Settings' cut row: lectures never cut, and the cuts queued now.
#[derive(Debug, Serialize)]
pub struct CutState {
    pub uncut: usize,
    pub queued: usize,
}

/// Reads the database and the disk only; decodes and sends nothing.
#[tauri::command]
pub async fn lecture_cut_state() -> Result<CutState, String> {
    let db = pool(&db_path()).await?;
    let uncut = auto::uncut(&db).await;
    db.close().await;
    Ok(CutState {
        uncut: uncut?.len(),
        queued: auto::queued(),
    })
}

/// Queue the cut of every lecture downloaded before the app cut by itself.
/// Local and free; returns how many were queued.
#[tauri::command]
pub async fn lecture_cut_uncut(app: AppHandle) -> Result<usize, String> {
    let ffmpeg = ffmpeg(&app).await?;
    let db = pool(&db_path()).await?;
    let queued = auto::queue_uncut(&db, |id| auto::queue_cut(ffmpeg.clone(), id)).await;
    db.close().await;
    queued
}

/// Cut one lecture again after its cut failed: its error is cleared, then it
/// joins the queue.
#[tauri::command]
pub async fn lecture_cut_retry(app: AppHandle, lecture_id: String) -> Result<(), String> {
    let ffmpeg = ffmpeg(&app).await?;
    let db = pool(&db_path()).await?;
    let cleared = clear_span_error(&db, &lecture_id).await;
    db.close().await;
    cleared?;
    auto::queue_cut(ffmpeg, &lecture_id);
    Ok(())
}

/// `find_ffmpeg` runs each candidate, so it stays off the async runtime.
async fn ffmpeg(app: &AppHandle) -> Result<PathBuf, String> {
    let resources = app.path().resource_dir().ok();
    tauri::async_runtime::spawn_blocking(move || crate::sources::echo360::find_ffmpeg(resources))
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "ffmpeg not found — run `bun run ffmpeg` in app/".to_string())
}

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
