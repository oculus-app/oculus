//! The run's subject count, beside the phases' own progress. Courses run side
//! by side (`Engine::scrape`), so how many have completed is reported on its
//! own (`Reporter::subjects`) and never goes down; a phase's `done`/`total`
//! pass through untouched. A subject's Ed phase runs beside its Canvas
//! phases, and a subject shows one phase at a time, so Ed's progress is held
//! back until the Canvas phases end ([`Tally::hold_ed`]).

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};

use crate::sync::{FileEvent, FileFailed, FileStart, Progress, Reporter};

/// Wraps the caller's reporter for the engine's whole life.
pub(super) struct Tally {
    inner: Arc<dyn Reporter>,
    /// `(completed, total)` while a scrape runs. A completion and its count go
    /// out under this lock, so counts leave in the order they were raised.
    run: Mutex<Option<(usize, usize)>>,
    /// Subjects whose Canvas phases are running, each with its latest Ed
    /// progress held back.
    held: Mutex<HashMap<String, Option<Progress>>>,
}

/// The phases a subject's Ed thread reports.
const ED_PHASES: [&str; 2] = ["ed", "ed_lessons"];

/// Holds a subject's Ed progress until dropped, then sends the latest.
pub(super) struct HeldEd<'a> {
    tally: &'a Tally,
    course: String,
}

impl Drop for HeldEd<'_> {
    fn drop(&mut self) {
        let mut held = self.tally.held();
        if let Some(Some(latest)) = held.remove(&self.course) {
            self.tally.inner.progress(&latest);
        }
    }
}

impl Tally {
    pub(super) fn new(inner: Arc<dyn Reporter>) -> Self {
        Tally {
            inner,
            run: Mutex::new(None),
            held: Mutex::default(),
        }
    }

    fn held(&self) -> std::sync::MutexGuard<'_, HashMap<String, Option<Progress>>> {
        self.held.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// While the result lives, `course`'s Ed progress is held back, the
    /// latest replacing the one before; file events are never held.
    pub(super) fn hold_ed(&self, course: &str) -> HeldEd<'_> {
        self.held().insert(course.to_string(), None);
        HeldEd {
            tally: self,
            course: course.to_string(),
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
        if !ED_PHASES.contains(&p.phase.as_str()) {
            return self.inner.progress(p);
        }
        // Sent under the lock, so a held event never follows a newer one.
        let mut held = self.held();
        match held.get_mut(&p.course) {
            Some(latest) => *latest = Some(p.clone()),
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
    fn flush(&self) {
        self.inner.flush()
    }
    fn queue_parse(&self, data_dir: std::path::PathBuf, rel: String, subject_id: i64) {
        self.inner.queue_parse(data_dir, rel, subject_id)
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

    #[test]
    fn a_subjects_ed_progress_waits_for_its_canvas_phases_and_only_the_latest_is_sent() {
        let spy = Arc::new(Spy::default());
        let tally = Tally::new(spy.clone());
        let counted = |course: &str, phase: &str, done: usize, total: usize| Progress {
            done,
            total,
            course: course.into(),
            phase: phase.into(),
            label: String::new(),
        };
        let held = tally.hold_ed("A");
        tally.progress(&counted("A", "ed", 0, 0));
        tally.progress(&counted("A", "modules", 27, 64));
        tally.progress(&counted("A", "ed_lessons", 3, 9));
        tally.progress(&counted("B", "ed", 5, 40));
        tally.progress(&counted("A", "ed", 120, 403));
        tally.progress(&counted("A", "files", 0, 0));
        drop(held);
        tally.progress(&counted("A", "ed", 121, 403));
        let quiet = tally.hold_ed("C");
        tally.progress(&counted("C", "home", 0, 0));
        drop(quiet);
        assert_eq!(
            *spy.events.lock().unwrap(),
            [
                "A modules 27/64",
                "B ed 5/40",
                "A files 0/0",
                "A ed 120/403",
                "A ed 121/403",
                "C home 0/0",
            ]
        );
    }
}
