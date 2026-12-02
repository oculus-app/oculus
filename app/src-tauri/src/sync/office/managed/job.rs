//! The one LibreOffice download this process runs: a second start waits for
//! it and gets its result, a cancel stops it, and Settings reads its progress.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, PoisonError};

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    /// Bytes arriving.
    Downloading,
    /// Checked, being unpacked and started once.
    Installing,
}

/// Display only, never persisted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Progress {
    pub phase: Phase,
    pub received: u64,
    pub total: u64,
}

impl Progress {
    pub fn new(phase: Phase, received: u64, total: u64) -> Self {
        Self {
            phase,
            received,
            total,
        }
    }
}

pub struct Job {
    cancel: AtomicBool,
    progress: Mutex<Option<Progress>>,
    outcome: Mutex<Option<Result<(), String>>>,
    ended: Condvar,
}

impl Job {
    pub fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::Relaxed)
    }

    pub fn set_progress(&self, progress: Progress) {
        *self.progress.lock().unwrap_or_else(PoisonError::into_inner) = Some(progress);
    }

    fn wait(&self) -> Result<(), String> {
        let mut outcome = self.outcome.lock().unwrap_or_else(PoisonError::into_inner);
        loop {
            if let Some(result) = outcome.as_ref() {
                return result.clone();
            }
            outcome = self
                .ended
                .wait(outcome)
                .unwrap_or_else(PoisonError::into_inner);
        }
    }
}

static CURRENT: Mutex<Option<Arc<Job>>> = Mutex::new(None);

fn current() -> Option<Arc<Job>> {
    CURRENT
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone()
}

/// Ends the job however `work` ends, a panic included, so no joiner waits
/// forever and the next start begins afresh.
struct Ending(Arc<Job>);

impl Drop for Ending {
    fn drop(&mut self) {
        let mut current = CURRENT.lock().unwrap_or_else(PoisonError::into_inner);
        if current.as_ref().is_some_and(|j| Arc::ptr_eq(j, &self.0)) {
            *current = None;
        }
        drop(current);
        let mut outcome = self
            .0
            .outcome
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        outcome.get_or_insert_with(|| Err("the LibreOffice download stopped".into()));
        self.0.ended.notify_all();
    }
}

/// Run `work` as the download, or wait for the one already running and take
/// its result.
pub fn run_or_join(work: impl FnOnce(&Job) -> Result<(), String>) -> Result<(), String> {
    let job = {
        let mut current = CURRENT.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(running) = current.as_ref() {
            let running = Arc::clone(running);
            drop(current);
            return running.wait();
        }
        let job = Arc::new(Job {
            cancel: AtomicBool::new(false),
            progress: Mutex::new(None),
            outcome: Mutex::new(None),
            ended: Condvar::new(),
        });
        *current = Some(Arc::clone(&job));
        job
    };
    let ending = Ending(Arc::clone(&job));
    let result = work(&job);
    *job.outcome.lock().unwrap_or_else(PoisonError::into_inner) = Some(result.clone());
    drop(ending);
    result
}

/// Ask the running download to stop; false when none runs.
pub fn cancel() -> bool {
    match current() {
        Some(job) => {
            job.cancel.store(true, Ordering::Relaxed);
            true
        }
        None => false,
    }
}

/// Stop the running download, if any, and return once it has cleaned up.
pub fn cancel_and_wait() {
    if let Some(job) = current() {
        job.cancel.store(true, Ordering::Relaxed);
        let _ = job.wait();
    }
}

/// How far the running download is, if one runs.
pub fn progress() -> Option<Progress> {
    let job = current()?;
    let progress = *job.progress.lock().unwrap_or_else(PoisonError::into_inner);
    Some(progress.unwrap_or(Progress::new(Phase::Downloading, 0, 0)))
}
