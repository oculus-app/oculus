//! Tauri commands over the Echo360 core: sync a course, download, read and clear transcripts.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};

use super::downloads::{cancel_key, DownloadCancels};
use super::{get_or_auth, Echo360Cache};
use crate::sources::echo360;

/// A lecture's recording folder (`store::recording_folder`), chosen now if
/// this is the first thing written into it.
async fn recording_dir(media_id: &str) -> Result<std::path::PathBuf, String> {
    let pool = crate::db::store::open_pool().await?;
    let dir =
        crate::db::store::recording_dir(&pool, &crate::library::paths::data_dir(), media_id).await;
    pool.close().await;
    dir
}

/// The capture length and stated intro a download's `intro_secs` is worked
/// out from. A lecture last synced before they were read has neither, so its
/// course is synced first; a sync that fails leaves the download to go on
/// without them.
async fn intro_facts(
    app: &AppHandle,
    cache: &Echo360Cache,
    media_id: &str,
    course_id: i64,
) -> Result<(Option<f64>, Option<f64>), String> {
    let read = || async move {
        let pool = crate::db::store::open_pool().await?;
        let facts = crate::db::store::intro_facts(&pool, media_id).await;
        pool.close().await;
        facts
    };
    let facts = read().await?;
    if facts.0.is_some() && facts.1.is_some() {
        return Ok(facts);
    }
    let step = echo360::cache::report(app, course_id);
    if let Err(e) =
        echo360::cache::sync_lectures(cache, course_id, echo360::cache::Transcripts::Skip, step)
            .await
    {
        elog!("[oculus] warn: could not sync {media_id}'s course for its intro: {e}");
        return Ok(facts);
    }
    read().await
}

/// Sync a course's lecture list and the transcripts it is missing into
/// `oculus.db`; answers how many lectures it has.
#[tauri::command]
pub async fn echo360_sync_lectures(
    app: AppHandle,
    cache: tauri::State<'_, Echo360Cache>,
    canvas_course_id: i64,
) -> Result<usize, String> {
    let step = echo360::cache::report(&app, canvas_course_id);
    echo360::cache::sync_lectures(
        cache.inner(),
        canvas_course_id,
        echo360::cache::Transcripts::Fetch { run_id: None },
        step,
    )
    .await
}

/// Fetch one stream of a lecture (`source` 1 = Presenter screen, 2 = room
/// camera); each has its own partial, so both can run at once. Records the
/// file on the row, then queues the lecture's background cut
/// (`spans::auto`), which the download never waits for.
#[tauri::command]
pub async fn echo360_download_video(
    app: AppHandle,
    cache: tauri::State<'_, Echo360Cache>,
    cancels: tauri::State<'_, DownloadCancels>,
    media_id: String,
    lesson_id: String,
    canvas_course_id: i64,
    source: Option<u8>,
) -> Result<String, String> {
    let cache = cache.inner().clone();
    let cancels = cancels.inner().clone();
    let dir = recording_dir(&media_id).await?;
    let (capture, stated) = intro_facts(&app, &cache, &media_id, canvas_course_id).await?;
    let id = media_id.clone();
    let source = source.unwrap_or(1);
    let (path, intro, ffmpeg) = crate::runtime::blocking::run(move || {
        let session = get_or_auth(&cache, canvas_course_id)?;
        let url = echo360::download_url(&session, &media_id, &lesson_id, source)?;

        // Removed on every exit path, so a late cancel cannot poison a retry.
        let key = cancel_key(&media_id, source);
        let flag = Arc::new(AtomicBool::new(false));
        cancels
            .0
            .lock()
            .unwrap()
            .insert(key.clone(), Arc::clone(&flag));

        let raw = echo360::partial_path(&dir, source);
        let final_ = echo360::source_path(&dir, source);

        let emit = |percent: u8, phase: &str| {
            app.emit(
                "lecture-download-progress",
                serde_json::json!({
                    "mediaId": &media_id,
                    "source": source,
                    "percent": percent,
                    "phase": phase,
                }),
            )
            .ok();
        };

        // On ANY error, clean up partial files so a retry starts fresh.
        let result = (|| -> Result<(String, Option<f64>, std::path::PathBuf), String> {
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let bytes = echo360::stream_to_file(&url, &raw, &|p| emit(p, "downloading"), &|| {
                flag.load(Ordering::Relaxed)
            })?;
            elog!(
                "[oculus] downloaded source {source}: {} MB",
                bytes / 1_000_000
            );

            emit(100, "compressing");
            let ffmpeg = echo360::find_ffmpeg(app.path().resource_dir().ok())
                .ok_or("ffmpeg not found — run `bun run ffmpeg` in app/")?;
            let sibling = echo360::source_path(&dir, if source == 1 { 2 } else { 1 });
            let cut = echo360::sibling_cut(&ffmpeg, &raw, &sibling);
            if !echo360::compress_download(&ffmpeg, &raw, &final_, cut) {
                return Err("ffmpeg could not compress the download".to_string());
            }
            std::fs::remove_file(&raw).ok();
            let intro = echo360::download_intro(&ffmpeg, &final_, &sibling, cut, capture, stated);

            emit(100, "complete");
            Ok((final_.to_string_lossy().to_string(), intro, ffmpeg))
        })();

        cancels.0.lock().unwrap().remove(&key);

        if let Err(e) = &result {
            std::fs::remove_file(&raw).ok();
            std::fs::remove_file(&final_).ok();
            // Not a fault: the frontend clears its bar without showing a failure.
            emit(
                0,
                if e == crate::runtime::stream::CANCELLED {
                    "cancelled"
                } else {
                    "error"
                },
            );
        }
        result
    })
    .await?;
    let pool = crate::db::store::open_pool().await?;
    let recorded = record_download(&pool, &id, source, &path, intro).await;
    pool.close().await;
    recorded?;
    crate::lectures::spans::auto::queue_cut(ffmpeg, &id);
    Ok(path)
}

/// Put a finished download on the row: its stream's path, then the intro
/// worked out from the file, which the background cut reads the transcript's
/// timeline from. The file is written either way; a lecture without its
/// intro reads 0.
pub(crate) async fn record_download(
    pool: &sqlx::SqlitePool,
    id: &str,
    source: u8,
    path: &str,
    intro: Option<f64>,
) -> Result<(), String> {
    let column = if source == 2 {
        "video2_path"
    } else {
        "video_path"
    };
    crate::db::store::set_lecture_path(pool, id, column, path).await?;
    if let Some(secs) = intro {
        if let Err(e) = crate::db::store::set_intro_secs(pool, id, secs).await {
            elog!("[oculus] warn: could not store {id}'s intro: {e}");
        }
    }
    Ok(())
}

/// Ask an in-flight download to stop; false when nothing runs under that key.
#[tauri::command]
pub fn echo360_cancel_download(
    cancels: tauri::State<'_, DownloadCancels>,
    media_id: String,
    source: Option<u8>,
) -> bool {
    let key = cancel_key(&media_id, source.unwrap_or(1));
    match cancels.0.lock().unwrap().get(&key) {
        Some(flag) => {
            flag.store(true, Ordering::Relaxed);
            elog!("[oculus] cancelling download {key}");
            true
        }
        None => false,
    }
}

/// Delete a lecture's downloaded video (both streams when `source` is
/// `None`) and return the bytes freed. Transcript, chapters and notes stay —
/// they are the expensive half to regenerate. With no file left, the intro
/// goes back to the stated one (`reset_intro`).
#[tauri::command]
pub async fn echo360_delete_video(
    cancels: tauri::State<'_, DownloadCancels>,
    media_id: String,
    source: Option<u8>,
) -> Result<u64, String> {
    let cancels = cancels.inner().clone();
    // A lecture with no folder yet has nothing on disk to delete.
    let pool = crate::db::store::open_pool().await?;
    let folder = crate::db::store::recorded_folder(&pool, &media_id).await?;
    pool.close().await;
    let Some(folder) = folder else {
        return Ok(0);
    };
    let dir = crate::library::layout::recording_dir(&crate::library::paths::data_dir(), &folder)?;
    let id = media_id.clone();
    let (freed, empty) = crate::runtime::blocking::run(move || {
        let sources: Vec<u8> = match source {
            Some(s) => vec![s],
            None => vec![1, 2],
        };

        let mut freed = 0u64;
        for s in sources {
            // A running download would write its file back, so stop it first.
            if let Some(flag) = cancels.0.lock().unwrap().get(&cancel_key(&media_id, s)) {
                flag.store(true, Ordering::Relaxed);
            }
            for path in [
                echo360::source_path(&dir, s),
                echo360::partial_path(&dir, s),
            ] {
                if let Ok(meta) = std::fs::metadata(&path) {
                    if std::fs::remove_file(&path).is_ok() {
                        freed += meta.len();
                    }
                }
            }
        }

        elog!(
            "[oculus] deleted lecture video {media_id}: {} MB freed",
            freed / 1_000_000
        );
        let empty = [1, 2]
            .iter()
            .all(|&s| !echo360::source_path(&dir, s).exists());
        Ok((freed, empty))
    })
    .await?;
    if empty {
        reset_intro(&id).await;
    }
    Ok(freed)
}

/// With no file left, a lecture's `intro_secs` goes back to the stated
/// intro, which its next whole download will have (as a sync sets it for a
/// lecture never downloaded); its file-time rows move with it.
async fn reset_intro(id: &str) {
    let reset = async {
        let pool = crate::db::store::open_pool().await?;
        let (_, stated) = crate::db::store::intro_facts(&pool, id).await?;
        let result = match stated {
            Some(secs) => crate::db::store::set_intro_secs(&pool, id, secs).await,
            None => Ok(()),
        };
        pool.close().await;
        result
    };
    if let Err(e) = reset.await {
        elog!("[oculus] warn: could not reset {id}'s intro: {e}");
    }
}

/// Fetch a lecture's Echo360 transcript, save it in lecture time and record
/// it on the row (`timeline::save_transcript`); answers its path.
#[tauri::command]
pub async fn echo360_download_transcript(
    cache: tauri::State<'_, Echo360Cache>,
    lesson_id: String,
    media_id: String,
    canvas_course_id: i64,
) -> Result<String, String> {
    let cache = cache.inner().clone();
    let dir = recording_dir(&media_id).await?;
    let id = media_id.clone();
    let vtt = crate::runtime::blocking::run(move || {
        let session = get_or_auth(&cache, canvas_course_id)?;
        echo360::transcript(&session, &lesson_id, &media_id)
    })
    .await?;
    let pool = crate::db::store::open_pool().await?;
    let saved = echo360::timeline::save_transcript(
        &pool,
        &crate::library::paths::data_dir(),
        &id,
        &dir,
        vtt,
    )
    .await;
    pool.close().await;
    let path = saved?;
    elog!("[oculus] transcript saved: {}", path.display());
    Ok(path.to_string_lossy().to_string())
}

/// Record a finished transcription of a lecture's `source1.mp4` as its
/// transcript, converted to lecture time (`timeline::record_transcript`).
#[tauri::command]
pub async fn lecture_record_transcription(lecture_id: String, path: String) -> Result<(), String> {
    let data_dir = crate::library::paths::data_dir();
    let path = std::path::Path::new(&path);
    // Stored as the run named it, as every transcript path is; only checked here.
    crate::library::layout::resolve_absolute(&data_dir, path)?;
    let pool = crate::db::store::open_pool().await?;
    let recorded = echo360::timeline::record_transcript(&pool, &data_dir, &lecture_id, path).await;
    pool.close().await;
    recorded
}

/// A transcript by the absolute path its lecture row stores; only one inside
/// the data dir (`layout::resolve_absolute`).
#[tauri::command]
pub async fn echo360_read_transcript(path: String) -> Result<String, String> {
    crate::runtime::blocking::run(move || {
        let path = crate::library::layout::resolve_absolute(
            &crate::library::paths::data_dir(),
            std::path::Path::new(&path),
        )?;
        std::fs::read_to_string(path).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn echo360_clear_transcripts() -> Result<u32, String> {
    crate::runtime::blocking::run(move || {
        let mut deleted = 0u32;
        for dir in crate::library::layout::recording_dirs(&crate::library::paths::data_dir()) {
            let transcript = dir.join("transcript.vtt");
            if transcript.exists() {
                std::fs::remove_file(&transcript).ok();
                deleted += 1;
            }
        }
        elog!("[oculus] cleared {deleted} transcript files");
        Ok(deleted)
    })
    .await
}

/// The best passages of the lecture transcripts for `query`, of one subject
/// or all (`lectures::search::find`). No match, no searchable word in the
/// query and no transcript in scope are an empty list; a failure rejects.
#[tauri::command]
pub async fn search_lecture_text(
    query: String,
    subject_id: Option<i64>,
    limit: Option<usize>,
) -> Result<Vec<super::search::Hit>, String> {
    let pool = crate::db::store::open_pool().await?;
    let found = super::search::find(
        &pool,
        &crate::library::paths::data_dir(),
        subject_id,
        &query,
        limit.unwrap_or(8),
    )
    .await;
    pool.close().await;
    found
}

/// The library's words for "did you mean" (`vocabulary`). Pass the last
/// `stamp` as `since` to get the stamp alone while nothing has changed.
#[tauri::command]
pub async fn library_vocabulary(
    since: Option<String>,
) -> Result<super::vocabulary::Vocabulary, String> {
    let pool = crate::db::store::open_pool().await?;
    let read = super::vocabulary::shared()
        .read(
            &pool,
            &crate::library::paths::data_dir(),
            super::search::shared_cache(),
            since.as_deref(),
        )
        .await;
    pool.close().await;
    read
}
