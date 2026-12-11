//! The app's own cut: a lecture is queued when one of its streams finishes
//! downloading, and one worker thread cuts the queue in order, so a batch of
//! downloads never decodes two lectures at once nor cuts one twice. Only the
//! local step ([`cut`]) runs here; embedding the frames waits for the Index
//! button. No timeout: a cut takes a minute or more. A failed cut is logged
//! and kept on the lecture (`span_status = 'error'`, `span_error`). Lectures
//! downloaded before the app cut are queued only from Settings ([`uncut`]),
//! and a failed one only from its player. Each cut's start and end is the
//! [`CUT_EVENT`].

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use sqlx::SqlitePool;
use tauri::{AppHandle, Emitter};

use super::cut;
use crate::db::store::{set_span_status, span_count, uncut_downloads};
use crate::lectures::lecture_jobs::{reconcile_status, source, spawn_with_pool};

/// The lecture being cut and those waiting, in download order.
struct State {
    current: Option<String>,
    waiting: VecDeque<String>,
}

pub(crate) struct CutQueue(Mutex<State>);

/// What [`CutQueue::push`] did with a lecture.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Push {
    /// Nothing was running: the caller starts the worker with it.
    Start,
    /// Behind the running cut.
    Queued,
    /// Already running or waiting.
    Already,
}

impl CutQueue {
    pub(crate) const fn new() -> Self {
        CutQueue(Mutex::new(State {
            current: None,
            waiting: VecDeque::new(),
        }))
    }

    pub(crate) fn push(&self, lecture_id: &str) -> Push {
        let mut state = self.0.lock().unwrap();
        if state.current.as_deref() == Some(lecture_id)
            || state.waiting.iter().any(|id| id == lecture_id)
        {
            return Push::Already;
        }
        if state.current.is_none() {
            state.current = Some(lecture_id.to_string());
            return Push::Start;
        }
        state.waiting.push_back(lecture_id.to_string());
        Push::Queued
    }

    /// The running cut is over: the next waiting lecture, now running, or
    /// `None` with the queue idle, so the next push starts a worker.
    pub(crate) fn next(&self) -> Option<String> {
        let mut state = self.0.lock().unwrap();
        state.current = state.waiting.pop_front();
        state.current.clone()
    }

    /// The running cut and those waiting.
    pub(crate) fn len(&self) -> usize {
        let state = self.0.lock().unwrap();
        state.current.iter().count() + state.waiting.len()
    }

    /// Run `first`, then every lecture pushed meanwhile, until none waits.
    pub(crate) fn drain(&self, first: String, mut run: impl FnMut(&str)) {
        let mut next = Some(first);
        while let Some(id) = next {
            run(&id);
            next = self.next();
        }
    }
}

static QUEUE: CutQueue = CutQueue::new();

/// Lectures cutting or waiting to, for Settings' progress.
pub fn queued() -> usize {
    QUEUE.len()
}

/// Emitted as each queued cut starts and ends; Settings counts the queue down
/// and the player re-reads the lecture's `span_status`.
pub const CUT_EVENT: &str = "lecture-cut";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CutEvent<'a> {
    lecture_id: &'a str,
    /// `running`, then `ready`, `error` or `skipped` (no video, or cut already).
    status: &'static str,
    /// Lectures still to cut, this one included while it runs.
    queued: usize,
}

static APP: OnceLock<AppHandle> = OnceLock::new();

/// Bind once in app setup; the CLI leaves it unbound.
pub fn bind(app: AppHandle) {
    let _ = APP.set(app);
}

fn emit(lecture_id: &str, status: &'static str, queued: usize) {
    if let Some(app) = APP.get() {
        let event = CutEvent {
            lecture_id,
            status,
            queued,
        };
        app.emit(CUT_EVENT, event).ok();
    }
}

/// Queue a lecture's cut and return at once. The first push into an idle
/// queue starts the worker, which keeps its `ffmpeg`.
pub fn queue_cut(ffmpeg: PathBuf, lecture_id: &str) {
    if QUEUE.push(lecture_id) != Push::Start {
        return;
    }
    let first = lecture_id.to_string();
    let data_dir = crate::library::paths::data_dir();
    let on_error = {
        let first = first.clone();
        // Without a runtime or pool nothing can be recorded; the log is all.
        move |e: String| {
            QUEUE.drain(first, |id| elog!("[oculus] spans: could not cut {id}: {e}"));
        }
    };
    spawn_with_pool("spans", on_error, move |rt, pool| {
        QUEUE.drain(first, |id| {
            emit(id, "running", QUEUE.len());
            // A panic would end the worker with the queue still claimed.
            let run = || cut_one(rt.handle(), pool, &data_dir, &ffmpeg, id);
            let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(run))
                .unwrap_or_else(|_| failed(rt.handle(), pool, id, "the cut panicked".into()));
            // The running one is still counted until `drain` moves on.
            emit(id, done.status(), QUEUE.len().saturating_sub(1));
        });
    });
}

/// How one queued cut ended.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Done {
    Cut {
        spans: usize,
        frames: usize,
    },
    /// No source-1 file on record and on disk: a lecture with no video is
    /// never cut.
    NoVideo,
    /// Spans exist, from this queue or `oculus lecture spans`.
    AlreadyCut,
    Failed(String),
}

impl Done {
    fn status(&self) -> &'static str {
        match self {
            Done::Cut { .. } => "ready",
            Done::NoVideo | Done::AlreadyCut => "skipped",
            Done::Failed(_) => "error",
        }
    }
}

/// Lectures [`uncut_downloads`] lists whose slide video is still on disk:
/// those downloaded before the app cut by itself. Settings counts them and
/// its button queues them; reading them decodes nothing.
pub(crate) async fn uncut(pool: &SqlitePool) -> Result<Vec<String>, String> {
    Ok(uncut_downloads(pool)
        .await?
        .into_iter()
        .filter(|(_, video)| Path::new(video).exists())
        .map(|(id, _)| id)
        .collect())
}

/// Push every [`uncut`] lecture through `queue` ([`queue_cut`] in the app),
/// returning how many.
pub(crate) async fn queue_uncut(
    pool: &SqlitePool,
    mut queue: impl FnMut(&str),
) -> Result<usize, String> {
    let ids = uncut(pool).await?;
    for id in &ids {
        queue(id);
    }
    Ok(ids.len())
}

/// Cut one lecture unless it has no video or is already cut, recording
/// `running` first and `error` on failure (`save_spans` writes `ready`).
pub(crate) fn cut_one(
    rt: &tokio::runtime::Handle,
    pool: &SqlitePool,
    data_dir: &Path,
    ffmpeg: &Path,
    lecture_id: &str,
) -> Done {
    let check = rt.block_on(async {
        let lecture = source(pool, lecture_id).await?;
        let spans = span_count(pool, lecture_id).await?;
        Ok::<_, String>((lecture, spans))
    });
    let (lecture, spans) = match check {
        Ok(found) => found,
        Err(e) => return failed(rt, pool, lecture_id, e),
    };
    if lecture.video().is_err() {
        return Done::NoVideo;
    }
    if spans > 0 {
        return Done::AlreadyCut;
    }
    if let Err(e) = rt.block_on(set_span_status(pool, lecture_id, "running", None)) {
        return failed(rt, pool, lecture_id, e);
    }
    match cut(rt, pool, data_dir, ffmpeg, lecture_id, |_, _| {}) {
        Ok(outcome) => {
            elog!(
                "[oculus] spans: cut {} at {} changes — {} span(s), {} frame(s)",
                outcome.title,
                outcome.cut,
                outcome.spans,
                outcome.frames
            );
            Done::Cut {
                spans: outcome.spans,
                frames: outcome.frames,
            }
        }
        Err(e) => failed(rt, pool, lecture_id, e),
    }
}

fn failed(rt: &tokio::runtime::Handle, pool: &SqlitePool, lecture_id: &str, e: String) -> Done {
    elog!("[oculus] spans: could not cut {lecture_id}: {e}");
    if let Err(write) = rt.block_on(set_span_status(pool, lecture_id, "error", Some(&e))) {
        elog!("[oculus] spans: could not record {lecture_id}'s failed cut: {write}");
    }
    Done::Failed(e)
}

/// Startup sweep: a cut the app was killed in reads `running` no longer.
pub fn reconcile() {
    reconcile_status("spans", |pool| async move {
        crate::db::store::reconcile_span_status(&pool).await
    });
}
