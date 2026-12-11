//! The app side: the Tauri commands and the startup reconcile.

use super::frames::{grab_frame, thumbnail_pick};
use super::run::{run, Step};
use super::{Run, LIVE_GRAB_WIDTH, THUMB_WIDTH};
use crate::lectures::lecture_jobs::{check_start, reconcile_status, spawn_job, Progress};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter};

/// Emitted once when a run ends. Not `lectures-changed`, which fires on
/// every playback-progress save.
pub const LECTURE_CHAPTERS_EVENT: &str = "lecture-chapters";

/// Emitted throughout a run; display only, never persisted.
pub const LECTURE_CHAPTER_PROGRESS_EVENT: &str = "lecture-chapter-progress";

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Finished {
    lecture_id: String,
    /// How this request ended. A refusal reports `error` while the row
    /// keeps its `ready`.
    status: &'static str,
    chapters: usize,
    error: Option<String>,
}

static CHAPTER_RUNS: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());
struct ChapterClaim(String);
impl ChapterClaim {
    fn take(id: &str) -> Result<Self, String> {
        let mut runs = CHAPTER_RUNS.lock().unwrap();
        if runs.iter().any(|run| run == id) {
            return Err("that lecture is already being chaptered".into());
        }
        runs.push(id.into());
        Ok(Self(id.into()))
    }
}
impl Drop for ChapterClaim {
    fn drop(&mut self) {
        CHAPTER_RUNS.lock().unwrap().retain(|id| id != &self.0);
    }
}

/// Chapter a lecture with the agent the `lectureChapters` job is
/// configured with. Returns once the run is claimed; the end arrives as
/// [`LECTURE_CHAPTERS_EVENT`].
#[tauri::command]
pub async fn lecture_find_chapters(
    app: AppHandle,
    lecture_id: String,
    force: Option<bool>,
    source: Option<u8>,
) -> Result<(), String> {
    let claim = ChapterClaim::take(&lecture_id)?;
    check_start(
        &lecture_id,
        source,
        "chapter_status",
        "that lecture is already being chaptered",
    )
    .await?;

    let data_dir = crate::library::paths::data_dir();
    let force = force.unwrap_or(false);
    spawn_job(
        "chapters",
        crate::harness::jobs::Job::LectureChapters,
        {
            let app = app.clone();
            let id = lecture_id.clone();
            move |error| {
                app.emit(
                    LECTURE_CHAPTERS_EVENT,
                    Finished {
                        lecture_id: id,
                        status: "error",
                        chapters: 0,
                        error: Some(error),
                    },
                )
                .ok();
            }
        },
        move |rt, pool, chain| {
            let _claim = claim;
            let emit = {
                let app = app.clone();
                move |p: Progress| {
                    app.emit(LECTURE_CHAPTER_PROGRESS_EVENT, p).ok();
                }
            };

            let step = {
                let id = lecture_id.clone();
                let emit = emit.clone();
                move |s: Step| {
                    let p = match s {
                        Step::Decoding { second, duration } => Progress {
                            done: Some(second),
                            total: (duration > 0).then_some(duration),
                            ..Progress::at(&id, "decoding")
                        },
                        Step::Detected {
                            title, candidates, ..
                        } => {
                            elog!("[oculus] chapters: {title} — {candidates} candidate(s)");
                            Progress {
                                done: Some(0),
                                total: Some(candidates as u32 + 1),
                                ..Progress::at(&id, "frames")
                            }
                        }
                        Step::Grabbing { done, total } => Progress {
                            done: Some(done as u32),
                            total: Some(total as u32),
                            ..Progress::at(&id, "frames")
                        },
                        Step::Asking => Progress::at(&id, "agent"),
                        Step::Writing => Progress::at(&id, "writing"),
                    };
                    emit(p);
                }
            };

            // The reply is the chapter JSON, so its first delta is the agent
            // having decided: report that once as `naming`.
            let naming = std::sync::atomic::AtomicBool::new(false);
            let event = {
                let id = lecture_id.clone();
                move |ev: &crate::harness::HarnessEvent| {
                    use crate::harness::HarnessEvent as E;
                    let p = match ev {
                        E::ToolStarted { kind, title, .. } => Progress {
                            detail: Some(title.clone()),
                            kind: Some(*kind),
                            ..Progress::at(&id, "agent")
                        },
                        E::AssistantDelta { .. } | E::AssistantMessage { .. } => {
                            if naming.swap(true, std::sync::atomic::Ordering::Relaxed) {
                                return;
                            }
                            Progress::at(&id, "naming")
                        }
                        _ => return,
                    };
                    emit(p);
                }
            };

            let outcome = run(
                rt.handle(),
                pool,
                &Run {
                    data_dir: &data_dir,
                    lecture_id: &lecture_id,
                    selections: &chain,
                    force,
                    source,
                },
                step,
                event,
            );
            let finished = match &outcome {
                Ok(o) => Finished {
                    lecture_id: lecture_id.clone(),
                    status: "ready",
                    chapters: o.chapters.len(),
                    error: None,
                },
                Err(e) => {
                    elog!("[oculus] chapters: {e}");
                    Finished {
                        lecture_id: lecture_id.clone(),
                        status: "error",
                        chapters: 0,
                        error: Some(e.clone()),
                    }
                }
            };
            app.emit(LECTURE_CHAPTERS_EVENT, finished).ok();
        },
    );
    Ok(())
}

/// A lecture's downloaded streams, source 1 first, with what the frame
/// commands name and size them by.
struct Streams {
    title: String,
    /// Echo360's catalogue length.
    duration: u32,
    intro_secs: Option<f64>,
    /// The recording folder, data-dir-relative (`store::recording_folder`).
    folder: String,
    dir: PathBuf,
    sources: Vec<(crate::sources::echo360::SourceNum, PathBuf)>,
}

async fn downloaded_streams(lecture_id: &str) -> Result<Streams, String> {
    type StreamRow = (String, i64, Option<f64>, Option<String>, Option<String>);
    let pool = crate::db::store::open_pool().await?;
    let row: Option<StreamRow> = sqlx::query_as(
        "SELECT title, duration_seconds, intro_secs, video_path, video2_path FROM lectures WHERE id = ?1",
    )
    .bind(lecture_id)
    .fetch_optional(&pool)
    .await
    .map_err(|e| e.to_string())?;
    let (title, duration, intro_secs, first, second) =
        row.ok_or_else(|| format!("no lecture {lecture_id}"))?;

    let duration = u32::try_from(duration).unwrap_or(0);
    // Never downloaded: no folder is chosen just to find nothing in it.
    if first.is_none()
        && second.is_none()
        && crate::db::store::recorded_folder(&pool, lecture_id)
            .await?
            .is_none()
    {
        return Ok(Streams {
            title,
            duration,
            intro_secs,
            folder: String::new(),
            dir: PathBuf::new(),
            sources: Vec::new(),
        });
    }
    let data_dir = crate::library::paths::data_dir();
    let folder = crate::db::store::recording_folder(&pool, &data_dir, lecture_id).await?;
    let dir = crate::library::layout::recording_dir(&data_dir, &folder)?;
    // The column, else the stream's own path on disk (as `detect` does).
    let sources = [(1, first), (2, second)]
        .into_iter()
        .map(|(n, column)| {
            let path = column
                .map(PathBuf::from)
                .unwrap_or_else(|| crate::sources::echo360::source_path(&dir, n));
            (n, path)
        })
        .filter(|(_, path)| path.exists())
        .collect();
    Ok(Streams {
        title,
        duration,
        intro_secs,
        folder,
        dir,
        sources,
    })
}

/// The Up Next card's thumbnail (`docs/viewers.md`): one frame a quarter
/// of the way in ([`thumbnail_pick`]), probed like a chapter's, cached at
/// `thumb.jpg` in its recording folder. Returns its path for the asset protocol, or
/// `None` while the lecture is not downloaded.
#[tauri::command]
pub async fn lecture_thumbnail(lecture_id: String) -> Result<Option<String>, String> {
    let Streams {
        dir,
        duration,
        sources,
        ..
    } = downloaded_streams(&lecture_id).await?;
    let Some((video, second)) = thumbnail_pick(&sources, duration) else {
        return Ok(None);
    };
    let out = dir.join("thumb.jpg");
    if out.exists() {
        return Ok(Some(out.to_string_lossy().into_owned()));
    }
    let ffmpeg = crate::sources::echo360::find_ffmpeg(None)
        .ok_or("no ffmpeg found — install it, or run `bun run ffmpeg`")?;
    crate::runtime::blocking::run(move || {
        // Written aside and renamed, so a card never loads half a JPEG.
        std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        let part = dir.join("thumb.part.jpg");
        grab_frame(&ffmpeg, &video, second, THUMB_WIDTH, &part)?;
        std::fs::rename(&part, &out).map_err(|e| format!("{}: {e}", out.display()))?;
        Ok(Some(out.to_string_lossy().into_owned()))
    })
    .await
}

static CLIP_PART_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Where a clip poster for whole lecture second `seconds` is cached.
fn clip_poster_path(dir: &Path, seconds: u32) -> PathBuf {
    dir.join("frames")
        .join("clip")
        .join(format!("{seconds}.jpg"))
}

/// Convert a whole lecture-time second to the file-time second to seek in the
/// recording, using the lecture's `intro_secs`.
fn clip_file_second(seconds: u32, intro_secs: Option<f64>) -> u32 {
    crate::sources::echo360::timeline::file_time(f64::from(seconds), intro_secs).floor() as u32
}

/// Return `<dir>/frames/clip/<seconds>.jpg`, grabbing it through a `.part`
/// rename only when it is not already on disk.
fn ensure_clip_poster(
    dir: &Path,
    seconds: u32,
    grab: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<PathBuf, String> {
    let out = clip_poster_path(dir, seconds);
    if out.exists() {
        return Ok(out);
    }
    let out_dir = out.parent().expect("clip poster path has a parent");
    // Written aside and renamed, so the webview never loads half a JPEG.
    std::fs::create_dir_all(out_dir).map_err(|e| format!("{}: {e}", out_dir.display()))?;
    let seq = CLIP_PART_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let part = out_dir.join(format!("{seconds}.part.{seq}.jpg"));
    if let Err(e) = grab(&part) {
        std::fs::remove_file(&part).ok();
        return Err(e);
    }
    std::fs::rename(&part, &out).map_err(|e| format!("{}: {e}", out.display()))?;
    Ok(out)
}

/// One JPEG poster frame of a downloaded lecture at **lecture** second
/// `seconds`, cached at `<recording dir>/frames/clip/<seconds>.jpg`. Returns
/// its path for the asset protocol, or `None` while the lecture is not
/// downloaded.
#[tauri::command]
pub async fn lecture_clip_poster(
    lecture_id: String,
    seconds: u32,
) -> Result<Option<String>, String> {
    let Streams {
        dir,
        intro_secs,
        sources,
        ..
    } = downloaded_streams(&lecture_id).await?;
    let Some((_, video)) = sources.iter().min_by_key(|(n, _)| *n).cloned() else {
        return Ok(None);
    };
    let out = clip_poster_path(&dir, seconds);
    if out.exists() {
        return Ok(Some(out.to_string_lossy().into_owned()));
    }
    let ffmpeg = crate::sources::echo360::find_ffmpeg(None)
        .ok_or("no ffmpeg found — install it, or run `bun run ffmpeg`")?;
    let file_second = clip_file_second(seconds, intro_secs);
    crate::runtime::blocking::run(move || {
        let out = ensure_clip_poster(&dir, seconds, |part| {
            grab_frame(&ffmpeg, &video, file_second, LIVE_GRAB_WIDTH, part)
        })?;
        Ok(Some(out.to_string_lossy().into_owned()))
    })
    .await
}

/// One stream's frame of the moment a dock message carries.
#[derive(serde::Serialize, Clone)]
pub struct MomentFrame {
    pub source: crate::sources::echo360::SourceNum,
    /// Relative to `agents/`, the thread's cwd.
    pub path: String,
}

/// One JPEG per downloaded stream of the playhead's moment, for a message
/// sent from the lecture player's dock (`docs/harness.md`).
///
/// Every source is grabbed, not the one on screen: either stream may be the
/// one with the teaching on it. Returns paths the agent reads
/// (`../../<recording folder>/frames/live/<seconds>-source<n>.jpg`), in `live/` so
/// they never collide with a chaptering run's. A stream that fails to decode
/// is skipped; only no frame at all is an error.
#[tauri::command]
pub async fn lecture_grab_frames(
    lecture_id: String,
    seconds: u32,
) -> Result<Vec<MomentFrame>, String> {
    let Streams {
        title,
        folder,
        dir,
        sources,
        ..
    } = downloaded_streams(&lecture_id).await?;
    if sources.is_empty() {
        return Err(format!(
            "{title} is not downloaded — `oculus run -l --videos` fetches it"
        ));
    }
    let ffmpeg = crate::sources::echo360::find_ffmpeg(None)
        .ok_or("no ffmpeg found — install it, or run `bun run ffmpeg`")?;

    let out_dir = dir.join("frames").join("live");
    std::fs::create_dir_all(&out_dir).map_err(|e| format!("{}: {e}", out_dir.display()))?;
    let grabbed: Vec<crate::sources::echo360::SourceNum> = tokio::task::spawn_blocking(move || {
        sources
            .into_iter()
            .filter_map(|(n, video)| {
                let out = out_dir.join(format!("{seconds}-source{n}.jpg"));
                match grab_frame(&ffmpeg, &video, seconds, LIVE_GRAB_WIDTH, &out) {
                    Ok(()) => Some(n),
                    Err(e) => {
                        elog!("[oculus] frame: source {n} at {seconds}s: {e}");
                        None
                    }
                }
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())?;
    if grabbed.is_empty() {
        return Err(format!("no frame of {title} at {seconds}s"));
    }
    Ok(grabbed
        .into_iter()
        .map(|source| MomentFrame {
            source,
            path: crate::agents::from_workspace(&format!(
                "{folder}/frames/live/{seconds}-source{source}.jpg"
            )),
        })
        .collect())
}

/// Startup: clear `running` left by a killed run.
pub fn reconcile(_app: &AppHandle) {
    reconcile_status("chapters", |pool| async move {
        crate::db::store::reconcile_chapter_status(&pool).await
    });
}

#[cfg(test)]
mod claim_tests {
    use super::*;
    #[test]
    fn one_chapter_job_per_lecture_is_claimed_before_spawning() {
        let first = ChapterClaim::take("claim-test-lecture").unwrap();
        assert!(ChapterClaim::take("claim-test-lecture").is_err());
        assert!(ChapterClaim::take("claim-test-other").is_ok());
        drop(first);
        assert!(ChapterClaim::take("claim-test-lecture").is_ok());
    }
}

#[cfg(test)]
mod clip_poster_tests {
    use super::*;

    #[test]
    fn clip_poster_converts_lecture_time_to_file_time() {
        assert_eq!(clip_file_second(0, None), 0);
        assert_eq!(clip_file_second(1445, None), 1445);
        assert_eq!(clip_file_second(1445, Some(0.0)), 1445);
        assert_eq!(clip_file_second(0, Some(14.08)), 14);
        assert_eq!(clip_file_second(1445, Some(14.08)), 1459);
        assert_eq!(clip_file_second(60, Some(14.9)), 74);
        assert_eq!(clip_file_second(100, Some(-5.0)), 100);
        assert_eq!(clip_file_second(100, Some(f64::NAN)), 100);
    }

    #[test]
    fn clip_poster_returns_existing_file_without_grabbing() {
        let dir = crate::test_support::Scratch::new("clip-poster-hit");
        let clip_dir = dir.join("frames").join("clip");
        std::fs::create_dir_all(&clip_dir).unwrap();
        let existing = clip_dir.join("1445.jpg");
        std::fs::write(&existing, b"cached-jpeg").unwrap();

        let got = ensure_clip_poster(&dir, 1445, |_| {
            panic!("grab must not run when the poster already exists")
        })
        .unwrap();

        assert_eq!(got, existing);
        assert_eq!(std::fs::read(&existing).unwrap(), b"cached-jpeg");
    }

    #[test]
    fn clip_poster_writes_part_file_and_renames_into_place() {
        let dir = crate::test_support::Scratch::new("clip-poster-miss");
        let expected = dir.join("frames").join("clip").join("90.jpg");
        let mut saw_part = None;

        let got = ensure_clip_poster(&dir, 90, |part| {
            saw_part = Some(part.to_path_buf());
            assert_ne!(part, expected);
            let name = part.file_name().unwrap().to_str().unwrap();
            assert!(name.contains(".part.") && name.ends_with(".jpg"), "{name}");
            std::fs::write(part, b"fresh-jpeg").map_err(|e| e.to_string())
        })
        .unwrap();

        assert_eq!(got, expected);
        assert_eq!(std::fs::read(&expected).unwrap(), b"fresh-jpeg");
        assert!(!saw_part.unwrap().exists());
    }

    #[test]
    fn clip_poster_removes_part_file_when_grab_fails() {
        let dir = crate::test_support::Scratch::new("clip-poster-err");
        let mut saw_part = None;

        let err = ensure_clip_poster(&dir, 90, |part| {
            saw_part = Some(part.to_path_buf());
            std::fs::write(part, b"half").unwrap();
            Err("no frame at 90s".into())
        })
        .unwrap_err();

        assert_eq!(err, "no frame at 90s");
        assert!(!dir.join("frames").join("clip").join("90.jpg").exists());
        assert!(!saw_part.unwrap().exists());
    }
}
