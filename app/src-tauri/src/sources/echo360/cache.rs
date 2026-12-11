//! The app's Echo360 sessions, one per Canvas course, kept between commands
//! (`lectures::commands`) and the scrape's lecture sync.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

use super::Session;
use crate::runtime::clock::now_secs;
use crate::sources::echo360;

#[derive(Clone)]
pub struct Echo360Cache(pub Arc<Mutex<HashMap<i64, CachedSession>>>);

pub struct CachedSession {
    session: Session,
    saved_unix: u64,
}

/// Cached so each request does not re-run the LTI launch through Canvas.
const SESSION_TTL_SECS: u64 = 11 * 3600;

pub fn get_or_auth(cache: &Echo360Cache, course_id: i64) -> Result<Session, String> {
    {
        let g = cache.0.lock().unwrap();
        if let Some(c) = g.get(&course_id) {
            if now_secs() - c.saved_unix < SESSION_TTL_SECS {
                elog!("[oculus] echo360: reusing cached session for course {course_id}");
                return Ok(c.session.clone_fields());
            }
        }
    }
    let session = echo360::connect(
        &crate::sources::canvas::Canvas::open(&crate::library::paths::data_dir()),
        course_id,
    )?;
    cache.0.lock().unwrap().insert(
        course_id,
        CachedSession {
            session: session.clone_fields(),
            saved_unix: now_secs(),
        },
    );
    Ok(session)
}

/// Where a course's lecture sync is, sent to the frontend as
/// `lecture-sync-progress` (`report`) so the Lectures page can say so.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(tag = "step", rename_all = "camelCase")]
pub enum SyncStep {
    /// Signing in to Echo360 through the course's LTI launch, or reusing a session.
    Connecting,
    /// Reading the course's recordings and its copyright intro.
    Listing,
    /// Writing `total` lectures and measuring new downloads.
    Saving {
        total: usize,
    },
    /// Fetching Echo360's captions for the lectures with no transcript:
    /// `done` of `total` asked for so far (`transcripts::sync_transcripts`).
    Transcripts {
        done: usize,
        total: usize,
    },
    /// `added` of `total` lectures were not stored before.
    Done {
        total: usize,
        added: usize,
    },
    Failed,
}

/// A step reporter that emits `lecture-sync-progress` for `course_id`.
pub fn report(
    app: &tauri::AppHandle,
    course_id: i64,
) -> impl Fn(SyncStep) + Clone + Send + 'static {
    use tauri::Emitter;
    let app = app.clone();
    move |step| {
        let mut payload = serde_json::to_value(&step).unwrap_or_default();
        payload["courseId"] = course_id.into();
        app.emit("lecture-sync-progress", payload).ok();
    }
}

/// Whether a lecture sync goes on to the transcripts its lectures are missing
/// (`transcripts::sync_transcripts`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Transcripts {
    /// A transcript's failure is a `sync_log` line under `run_id`.
    Fetch { run_id: Option<i64> },
    /// The caller is waiting on the rows alone.
    Skip,
}

/// Sync a course's lectures into `oculus.db` through its cached session,
/// then the transcripts they are missing when `transcripts` asks for them,
/// and return how many lectures it has; none when the course has no Echo360
/// tool. Each step goes to `step`, ending in `Done` or `Failed`.
pub async fn sync_lectures(
    cache: &Echo360Cache,
    canvas_course_id: i64,
    transcripts: Transcripts,
    step: impl Fn(SyncStep) + Clone + Send + 'static,
) -> Result<usize, String> {
    let result = sync_steps(cache, canvas_course_id, transcripts, step.clone()).await;
    match &result {
        Ok((total, added)) => step(SyncStep::Done {
            total: *total,
            added: *added,
        }),
        Err(_) => step(SyncStep::Failed),
    }
    result.map(|(total, _)| total)
}

/// `sync_lectures`' work: the course's lecture count and how many are new.
async fn sync_steps(
    cache: &Echo360Cache,
    canvas_course_id: i64,
    transcripts: Transcripts,
    step: impl Fn(SyncStep) + Send + 'static,
) -> Result<(usize, usize), String> {
    let sessions = cache.clone();
    let cache = cache.clone();
    let (lectures, ffmpeg, session, step) = crate::runtime::blocking::run(move || {
        step(SyncStep::Connecting);
        let session = match get_or_auth(&cache, canvas_course_id) {
            Err(e) if e == echo360::NO_TOOL => return Ok((Vec::new(), None, None, step)),
            other => other?,
        };
        step(SyncStep::Listing);
        let ffmpeg = echo360::find_ffmpeg(None);
        let lectures =
            echo360::syllabus(&session, &canvas_course_id.to_string(), ffmpeg.as_deref())?;
        Ok((lectures, ffmpeg, Some(session), step))
    })
    .await?;
    let Some(session) = session.filter(|_| !lectures.is_empty()) else {
        return Ok((0, 0));
    };
    step(SyncStep::Saving {
        total: lectures.len(),
    });
    let pool = crate::db::store::open_pool().await?;
    let data_dir = crate::library::paths::data_dir();
    let saved = async {
        let known: HashSet<String> = crate::db::store::lectures(&pool, canvas_course_id)
            .await?
            .into_iter()
            .map(|l| l.id)
            .collect();
        echo360::save_lectures(
            &pool,
            &data_dir,
            canvas_course_id,
            &lectures,
            ffmpeg.as_deref(),
        )
        .await?;
        let added = lectures.iter().filter(|l| !known.contains(&l.id)).count();
        if let Transcripts::Fetch { run_id } = transcripts {
            let fetched = echo360::transcripts::sync_transcripts(
                &pool,
                &data_dir,
                canvas_course_id,
                &lectures,
                move |l| echo360::fetch_transcript(&session, &l.lesson_id, &l.id),
                run_id,
                move |done, total| step(SyncStep::Transcripts { done, total }),
            )
            .await;
            if fetched.is_err() {
                // The pass ends early on a refused session: the next sync
                // signs in again instead of reusing it.
                sessions.0.lock().unwrap().remove(&canvas_course_id);
            }
            fetched?;
        }
        Ok::<_, String>((lectures.len(), added))
    }
    .await;
    pool.close().await;
    saved
}
