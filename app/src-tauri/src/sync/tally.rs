//! The run's subject count, beside the phases' own progress. Courses run side
//! by side (`Engine::scrape`), so how many have completed is reported on its
//! own (`Reporter::subjects`) and never goes down; a phase's `done`/`total`
//! pass through untouched.

use std::sync::{Arc, Mutex, PoisonError};

use crate::sync::{FileEvent, FileFailed, FileStart, Progress, Reporter};

/// Wraps the caller's reporter for the engine's whole life.
pub(super) struct Tally {
    inner: Arc<dyn Reporter>,
    /// `(completed, total)` while a scrape runs. A completion and its count go
    /// out under this lock, so counts leave in the order they were raised.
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
        let mut run = self.run.lock().unwrap_or_else(PoisonError::into_inner);
        *run = Some((0, total));
        self.inner.subjects(0, total);
    }

    /// One more course done: its `complete` event, then the run's new count.
    pub(super) fn complete(&self, course: &str) {
        let mut run = self.run.lock().unwrap_or_else(PoisonError::into_inner);
        let (done, total) = run.get_or_insert((0, 0));
        *done += 1;
        self.inner.progress(&Progress {
            done: 0,
            total: 0,
            course: course.to_string(),
            phase: "complete".into(),
            label: String::new(),
        });
        self.inner.subjects(*done, *total);
    }

    pub(super) fn end(&self) {
        *self.run.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }
}

impl Reporter for Tally {
    fn progress(&self, p: &Progress) {
        self.inner.progress(p)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Spy {
        events: Mutex<Vec<String>>,
    }

    impl Reporter for Spy {
        fn progress(&self, p: &Progress) {
            let line = format!("{} {} {}/{}", p.course, p.phase, p.done, p.total);
            self.events.lock().unwrap().push(line);
        }
        fn subjects(&self, done: usize, total: usize) {
            self.events
                .lock()
                .unwrap()
                .push(format!("subjects {done}/{total}"));
        }
    }

    #[test]
    fn a_phase_keeps_its_own_counts_and_subjects_are_counted_beside_it() {
        let spy = Arc::new(Spy::default());
        let tally = Tally::new(spy.clone());
        tally.begin(2);
        tally.progress(&Progress {
            done: 120,
            total: 403,
            course: "A".into(),
            phase: "ed".into(),
            label: "Week 3".into(),
        });
        tally.progress(&Progress {
            done: 0,
            total: 0,
            course: "B".into(),
            phase: "files".into(),
            label: String::new(),
        });
        tally.complete("B");
        tally.complete("A");
        tally.end();
        assert_eq!(
            *spy.events.lock().unwrap(),
            [
                "subjects 0/2",
                "A ed 120/403",
                "B files 0/0",
                "B complete 0/0",
                "subjects 1/2",
                "A complete 0/0",
                "subjects 2/2",
            ]
        );
    }
}
