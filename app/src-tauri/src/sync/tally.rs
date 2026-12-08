//! The run's course count on every progress event. Courses run side by side
//! (`Engine::scrape`), so `done` is how many have completed, never one
//! course's position or a phase's item count, and it never goes down.

use std::sync::{Arc, Mutex, PoisonError};

use crate::sync::{FileEvent, FileFailed, FileStart, Progress, Reporter};

/// Wraps the caller's reporter for the engine's whole life.
pub(super) struct Tally {
    inner: Arc<dyn Reporter>,
    /// `(completed, total)` while a scrape runs. Events go out under this lock,
    /// so they leave in the order their counts were read.
    run: Mutex<Option<(usize, usize)>>,
}

impl Tally {
    pub(super) fn new(inner: Arc<dyn Reporter>) -> Self {
        Tally {
            inner,
            run: Mutex::new(None),
        }
    }

    pub(super) fn begin(&self, total: usize) {
        *self.run.lock().unwrap_or_else(PoisonError::into_inner) = Some((0, total));
    }

    /// One more course done, announced with its `complete` event.
    pub(super) fn complete(&self, course: &str) {
        let mut run = self.run.lock().unwrap_or_else(PoisonError::into_inner);
        let (done, total) = run.get_or_insert((0, 0));
        *done += 1;
        self.inner.progress(&Progress {
            done: *done,
            total: *total,
            course: course.to_string(),
            phase: "complete".into(),
            label: String::new(),
        });
    }

    pub(super) fn end(&self) {
        *self.run.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }
}

impl Reporter for Tally {
    fn progress(&self, p: &Progress) {
        let run = self.run.lock().unwrap_or_else(PoisonError::into_inner);
        match *run {
            Some((done, total)) => self.inner.progress(&Progress {
                done,
                total,
                ..p.clone()
            }),
            None => self.inner.progress(p),
        }
    }
    fn file_start(&self, f: &FileStart) {
        self.inner.file_start(f)
    }
    fn file(&self, f: &FileEvent) {
        self.inner.file(f)
    }
    fn file_failed(&self, f: &FileFailed) {
        self.inner.file_failed(f)
    }
    fn log(&self, level: &str, course: &str, message: &str) {
        self.inner.log(level, course, message)
    }
    fn cancelled(&self) -> bool {
        self.inner.cancelled()
    }
    fn canvas_expired(&self, message: &str) {
        self.inner.canvas_expired(message)
    }
}
