//! The run's download pool. A course decides each Canvas file and inline
//! image in order (its metadata, its path, the manifest check) and hands the
//! rest to these workers: the signed URL, the file-host hops, the save, its
//! event and a file's Office or spreadsheet follow-up. Whatever reads a
//! download's outcome, a module's TOC line or a page's image link, waits for
//! that download alone, and a course waits for all of its downloads before
//! it moves past its Canvas phases. What the downloads hold in memory is
//! bounded by [`budget`].

mod budget;

use std::collections::VecDeque;
use std::sync::{Arc, Condvar, Mutex, PoisonError};

use crate::providers::ratelimit::hold;
use crate::sync::phases::{FileJob, ImageJob};
use crate::sync::{trace, Engine, Fetched};
use budget::Budget;
pub(in crate::sync) use budget::BUDGET;

/// Downloads in flight for the whole run. The file host is not Canvas and
/// the governor does not pace it; each download's `public_url` request is
/// Canvas and is paced. Twelve keep a file host that takes half a second to
/// answer busy, at well under the governor's eight Canvas requests a second.
pub(in crate::sync) const WORKERS: usize = 12;

/// What a download came to: `Skipped` with `failed` set when it went wrong
/// (already logged), so a later page showing the same image tries again.
#[derive(Debug, Clone)]
pub(in crate::sync) struct Landed {
    pub(in crate::sync) fetched: Fetched,
    pub(in crate::sync) failed: bool,
}

impl Landed {
    pub(in crate::sync) fn ok(fetched: Fetched) -> Self {
        Landed {
            fetched,
            failed: false,
        }
    }

    pub(in crate::sync) fn failed() -> Self {
        Landed {
            fetched: Fetched::Skipped,
            failed: true,
        }
    }
}

/// One download's outcome, for the step that waits on it.
#[derive(Debug, Default)]
pub(in crate::sync) struct Slot {
    value: Mutex<Option<Landed>>,
    ready: Condvar,
}

impl Slot {
    pub(in crate::sync) fn set(&self, landed: Landed) {
        *hold(&self.value) = Some(landed);
        self.ready.notify_all();
    }
}

/// A download's outcome: known now, or once it lands.
#[derive(Debug, Clone)]
pub(in crate::sync) enum Pending {
    Now(Landed),
    Later(Arc<Slot>),
}

impl Pending {
    pub(in crate::sync) fn now(fetched: Fetched) -> Self {
        Pending::Now(Landed::ok(fetched))
    }

    pub(in crate::sync) fn is_settled(&self) -> bool {
        match self {
            Pending::Now(_) => true,
            Pending::Later(slot) => hold(&slot.value).is_some(),
        }
    }

    /// Settled, and it went wrong.
    pub(in crate::sync) fn has_failed(&self) -> bool {
        match self {
            Pending::Now(landed) => landed.failed,
            Pending::Later(slot) => hold(&slot.value).as_ref().is_some_and(|l| l.failed),
        }
    }

    pub(in crate::sync) fn wait(&self) -> Fetched {
        self.wait_landed().fetched
    }

    pub(in crate::sync) fn wait_landed(&self) -> Landed {
        match self {
            Pending::Now(landed) => landed.clone(),
            Pending::Later(slot) => {
                let mut value = hold(&slot.value);
                loop {
                    if let Some(landed) = value.as_ref() {
                        return landed.clone();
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

/// What a download worker fetches.
pub(in crate::sync) enum Job {
    File(Box<FileJob>),
    Image(Box<ImageJob>),
}

impl Job {
    fn code(&self) -> &str {
        match self {
            Job::File(job) => job.code(),
            Job::Image(job) => job.code(),
        }
    }

    fn inner(&self) -> &str {
        match self {
            Job::File(job) => job.inner(),
            Job::Image(job) => job.inner(),
        }
    }

    fn size(&self) -> u64 {
        match self {
            Job::File(job) => job.size(),
            Job::Image(job) => job.size(),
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
    job: Job,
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
    pub(in crate::sync) fn submit(&self, job: Job, group: &Arc<Group>) -> Result<Pending, Job> {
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
struct Settle {
    slot: Arc<Slot>,
    group: Arc<Group>,
    landed: Option<Landed>,
}

impl Drop for Settle {
    fn drop(&mut self) {
        self.slot
            .set(self.landed.take().unwrap_or_else(Landed::failed));
        self.group.done();
    }
}

impl Engine {
    /// `job` on the run's download pool, or here and now when there is none.
    pub(in crate::sync) fn download(&self, job: Job, group: &Arc<Group>) -> Pending {
        let job = match self.download_pool() {
            Some(pool) => match pool.submit(job, group) {
                Ok(pending) => return pending,
                Err(job) => job,
            },
            None => job,
        };
        Pending::Now(
            self.ready(job)
                .map_or_else(|landed| landed, |job| self.land(job)),
        )
    }

    /// What `job` waits for before its bytes are reserved: an image asked
    /// for again while an earlier download of it was landing waits for that
    /// one, which was queued first and so is already on a worker.
    fn ready(&self, job: Job) -> Result<Job, Landed> {
        match job {
            Job::Image(job) => self.ready_image(*job).map(|job| Job::Image(Box::new(job))),
            job => Ok(job),
        }
    }

    fn land(&self, job: Job) -> Landed {
        match job {
            Job::File(job) => self.land_file(*job),
            Job::Image(job) => self.land_image(*job),
        }
    }

    /// One download worker: takes files until the pool closes.
    pub(in crate::sync) fn download_worker(&self, pool: &Pool) {
        while let Some(Queued { job, slot, group }) = pool.next() {
            let mut settle = Settle {
                slot,
                group,
                landed: None,
            };
            let _span = trace::span("download", job.code(), job.inner());
            let run = std::panic::AssertUnwindSafe(|| {
                let job = match self.ready(job) {
                    Ok(job) => job,
                    Err(landed) => return Some(landed),
                };
                // Held until the bytes are saved and dropped.
                let _bytes = pool.budget.reserve(job.size(), &|| self.stopped())?;
                Some(self.land(job))
            });
            match std::panic::catch_unwind(run) {
                Ok(landed) => settle.landed = landed,
                Err(panic) => {
                    hold(&settle.group.panic).get_or_insert(panic);
                }
            }
        }
    }
}
