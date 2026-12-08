//! The run's download pool. A course decides each Canvas file in order (its
//! metadata, its path, the manifest check) and hands the rest to these
//! workers: the signed URL, the file-host hops, the save, its event and the
//! Office or spreadsheet follow-up. Whatever reads a download's outcome, a
//! module's TOC line, waits for that file alone, and a course waits for all
//! of its downloads before it moves past its Canvas phases. What the
//! downloads hold in memory is bounded by [`budget`].

mod budget;

use std::collections::VecDeque;
use std::sync::{Arc, Condvar, Mutex, PoisonError};

use crate::providers::ratelimit::hold;
use crate::sync::phases::FileJob;
use crate::sync::{trace, Engine, Fetched};
use budget::Budget;
pub(in crate::sync) use budget::BUDGET;

/// Downloads in flight for the whole run. The file host is not Canvas and
/// the governor does not pace it; each download's `public_url` request is
/// Canvas and is paced. Twelve keep a file host that takes half a second to
/// answer busy, at well under the governor's eight Canvas requests a second.
pub(in crate::sync) const WORKERS: usize = 12;

/// One download's outcome, for the step that waits on it.
#[derive(Debug, Default)]
pub(in crate::sync) struct Slot {
    value: Mutex<Option<Fetched>>,
    ready: Condvar,
}

impl Slot {
    fn set(&self, fetched: Fetched) {
        *hold(&self.value) = Some(fetched);
        self.ready.notify_all();
    }
}

/// A file's outcome: known now, or once its download lands.
#[derive(Debug)]
pub(in crate::sync) enum Pending {
    Now(Fetched),
    Later(Arc<Slot>),
}

impl Pending {
    pub(in crate::sync) fn is_settled(&self) -> bool {
        match self {
            Pending::Now(_) => true,
            Pending::Later(slot) => hold(&slot.value).is_some(),
        }
    }

    pub(in crate::sync) fn wait(&self) -> Fetched {
        match self {
            Pending::Now(fetched) => fetched.clone(),
            Pending::Later(slot) => {
                let mut value = hold(&slot.value);
                loop {
                    if let Some(fetched) = value.as_ref() {
                        return fetched.clone();
                    }
                    value = slot
                        .ready
                        .wait(value)
                        .unwrap_or_else(PoisonError::into_inner);
                }
            }
        }
    }
}

/// A panic's payload, carried from a download worker to its course.
type Panic = Box<dyn std::any::Any + Send>;

/// One course's downloads not yet landed.
#[derive(Default)]
pub(in crate::sync) struct Group {
    running: Mutex<usize>,
    idle: Condvar,
    /// The first of this course's downloads to panic.
    panic: Mutex<Option<Panic>>,
}

impl std::fmt::Debug for Group {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Group")
            .field("running", &*hold(&self.running))
            .finish_non_exhaustive()
    }
}

impl Group {
    fn add(&self) {
        *hold(&self.running) += 1;
    }

    fn done(&self) {
        let mut running = hold(&self.running);
        *running = running.saturating_sub(1);
        if *running == 0 {
            self.idle.notify_all();
        }
    }

    /// Until every download this course queued has landed or been dropped.
    pub(in crate::sync) fn wait(&self) {
        let mut running = hold(&self.running);
        while *running > 0 {
            running = self
                .idle
                .wait(running)
                .unwrap_or_else(PoisonError::into_inner);
        }
    }

    /// [`Group::wait`], then a download's panic raised again on the course's
    /// thread, where it ends the course as a panic in the course would.
    pub(in crate::sync) fn wait_or_unwind(&self) {
        self.wait();
        if let Some(panic) = hold(&self.panic).take() {
            std::panic::resume_unwind(panic);
        }
    }
}

/// Waits for a course's downloads when dropped, so a course that ends early
/// or panics never completes while its files are still arriving.
pub(in crate::sync) struct WaitOnDrop(pub Arc<Group>);

impl Drop for WaitOnDrop {
    fn drop(&mut self) {
        self.0.wait();
    }
}

struct Queued {
    job: FileJob,
    slot: Arc<Slot>,
    group: Arc<Group>,
}

#[derive(Default)]
struct Queue {
    jobs: VecDeque<Queued>,
    closed: bool,
}

/// The queue the run's download workers take from, in the order files were
/// decided, and the bytes they may hold at once.
pub(in crate::sync) struct Pool {
    queue: Mutex<Queue>,
    wake: Condvar,
    budget: Budget,
}

impl Pool {
    pub(in crate::sync) fn new(budget: u64) -> Self {
        Pool {
            queue: Mutex::default(),
            wake: Condvar::new(),
            budget: Budget::new(budget),
        }
    }

    #[cfg(test)]
    pub(in crate::sync) fn budget_log(&self) -> Vec<i64> {
        self.budget.log()
    }

    /// Queues `job`, or hands it back once the pool has closed.
    pub(in crate::sync) fn submit(
        &self,
        job: FileJob,
        group: &Arc<Group>,
    ) -> Result<Pending, FileJob> {
        let mut queue = hold(&self.queue);
        if queue.closed {
            return Err(job);
        }
        let slot = Arc::new(Slot::default());
        group.add();
        queue.jobs.push_back(Queued {
            job,
            slot: Arc::clone(&slot),
            group: Arc::clone(group),
        });
        drop(queue);
        self.wake.notify_one();
        Ok(Pending::Later(slot))
    }

    fn next(&self) -> Option<Queued> {
        let mut queue = hold(&self.queue);
        loop {
            if let Some(job) = queue.jobs.pop_front() {
                return Some(job);
            }
            if queue.closed {
                return None;
            }
            queue = self
                .wake
                .wait(queue)
                .unwrap_or_else(PoisonError::into_inner);
        }
    }

    /// Refuses new jobs; workers leave once the queue is empty.
    pub(in crate::sync) fn close(&self) {
        hold(&self.queue).closed = true;
        self.wake.notify_all();
    }
}

/// Resolves a download's slot and its course's count even if the download
/// panics.
struct Landed {
    slot: Arc<Slot>,
    group: Arc<Group>,
    fetched: Option<Fetched>,
}

impl Drop for Landed {
    fn drop(&mut self) {
        self.slot
            .set(self.fetched.take().unwrap_or(Fetched::Skipped));
        self.group.done();
    }
}

impl Engine {
    /// One download worker: takes files until the pool closes.
    pub(in crate::sync) fn download_worker(&self, pool: &Pool) {
        while let Some(Queued { job, slot, group }) = pool.next() {
            let mut landed = Landed {
                slot,
                group,
                fetched: None,
            };
            let _span = trace::span("download", job.code(), job.inner());
            // Held until the bytes are saved and dropped.
            let Some(_bytes) = pool.budget.reserve(job.size(), &|| self.stopped()) else {
                continue;
            };
            let run = std::panic::AssertUnwindSafe(|| self.land_file(job));
            match std::panic::catch_unwind(run) {
                Ok(fetched) => landed.fetched = Some(fetched),
                Err(panic) => {
                    hold(&landed.group.panic).get_or_insert(panic);
                }
            }
        }
    }
}
