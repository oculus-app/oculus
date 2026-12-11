//! Writing a sync's lectures to `oculus.db`, the app's and the CLI's alike.

use std::path::{Path, PathBuf};

use sqlx::SqlitePool;

use super::ffmpeg::duration_of;
use super::intro::leftover;
use super::media::source_path;
use super::timeline::settle_transcripts;
use super::Lecture;
use crate::db::store;

/// Store a course's synced lectures, fold into them the stored lectures
/// Echo360 re-issued under a new id (`superseded`), give each downloaded one
/// whose intro is not known yet its leftover (`measure_downloads`), then bring
/// transcripts already on disk to lecture time, which needs both.
pub async fn save_lectures(
    pool: &SqlitePool,
    data_dir: &Path,
    subject_id: i64,
    lectures: &[Lecture],
    ffmpeg: Option<&Path>,
) -> Result<(), String> {
    let _span = crate::sync::trace::span("lectures", &subject_id.to_string(), "save");
    store::upsert_lectures(pool, subject_id, lectures).await?;
    super::superseded::merge_superseded(pool, data_dir, subject_id, lectures).await?;
    if let Some(ffmpeg) = ffmpeg {
        measure_downloads(pool, data_dir, subject_id, ffmpeg).await?;
    }
    settle_transcripts(pool, data_dir).await
}

/// `intro_secs` for each downloaded lecture that lacks one: `file − capture`
/// of its file on disk, source 1 when there is one (the two share a clock).
/// Runs once per file, since a measured row is never picked again.
async fn measure_downloads(
    pool: &SqlitePool,
    data_dir: &Path,
    subject_id: i64,
    ffmpeg: &Path,
) -> Result<(), String> {
    let pending = store::intro_needing_probe(pool, subject_id).await?;
    if pending.is_empty() {
        return Ok(());
    }
    let data_dir = data_dir.to_path_buf();
    let ffmpeg: PathBuf = ffmpeg.to_path_buf();
    let measured = crate::runtime::blocking::run(move || {
        Ok(pending
            .into_iter()
            .filter_map(|row| {
                let dir = crate::library::layout::recording_dir(&data_dir, &row.folder).ok()?;
                let file = [1, 2]
                    .into_iter()
                    .map(|s| source_path(&dir, s))
                    .find(|p| p.exists())?;
                let secs = leftover(duration_of(&ffmpeg, &file)?, row.capture_secs);
                Some((row.id, secs))
            })
            .collect::<Vec<_>>())
    })
    .await?;
    for (id, secs) in &measured {
        store::set_intro_secs(pool, id, *secs).await?;
    }
    elog!(
        "[oculus] echo360: measured the intro left in {} downloaded lecture(s)",
        measured.len()
    );
    Ok(())
}
