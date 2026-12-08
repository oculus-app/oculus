//! Background Office → PDF worker for a sync run. One FIFO thread converts
//! downloaded Office files off the scrape thread through the existing
//! serialising converter (`office_to_pdf`), so downloads never wait on
//! LibreOffice while keeping the same final PDFs, manifest entries and failure
//! statuses.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex, PoisonError};

use crate::library::paths;
use crate::parse;
use crate::sync::Reporter;

/// Office bytes and extension → PDF bytes: `office_to_pdf` in production, or a
/// stand-in in tests.
pub(crate) type OfficeConverter = Arc<dyn Fn(&[u8], &str) -> Result<Vec<u8>, String> + Send + Sync>;

/// Observes emitted conversion `ParseError`s in unit tests where `AppHandle` is
/// unbound.
#[cfg(test)]
pub(crate) type ParseFailureHook = Arc<dyn Fn(&str, i64, &parse::ParseError) + Send + Sync>;

pub(in crate::sync) struct OfficeJob {
    pub subject_id: i64,
    pub code: String,
    pub name: String,
    pub inner: String,
    pub rel: String,
    pub ext: &'static str,
    pub bytes: Vec<u8>,
    pub action: paths::WriteAction,
    pub file_id: String,
    pub manifest_entry: Option<(String, u64)>,
}

pub(in crate::sync) enum ManifestUpdate {
    Insert(String, (String, u64)),
    Remove(String),
}

pub(in crate::sync) struct OfficeWorkerConfig {
    pub data_dir: PathBuf,
    pub reporter: Arc<dyn Reporter>,
    pub parse_pdfs: bool,
    pub converter: OfficeConverter,
    #[cfg(test)]
    pub on_parse_failure: Option<ParseFailureHook>,
}

pub(in crate::sync) struct OfficeQueue {
    tx: Option<mpsc::Sender<OfficeJob>>,
    abort: Arc<AtomicBool>,
    updates: Arc<Mutex<Vec<ManifestUpdate>>>,
    handle: Option<std::thread::JoinHandle<()>>,
}

impl OfficeQueue {
    /// Start the run's single Office conversion thread, inheriting the caller's
    /// active trace so `office_convert` spans record under the worker's thread.
    pub(in crate::sync) fn spawn(cfg: OfficeWorkerConfig) -> Result<Self, OfficeWorkerConfig> {
        let (tx, rx) = mpsc::channel::<OfficeJob>();
        let abort = Arc::new(AtomicBool::new(false));
        let updates = Arc::new(Mutex::new(Vec::new()));
        let active_trace = crate::sync::trace::active();

        let worker_abort = Arc::clone(&abort);
        let worker_updates = Arc::clone(&updates);
        let worker_cfg = OfficeWorkerConfig {
            data_dir: cfg.data_dir.clone(),
            reporter: Arc::clone(&cfg.reporter),
            parse_pdfs: cfg.parse_pdfs,
            converter: Arc::clone(&cfg.converter),
            #[cfg(test)]
            on_parse_failure: cfg.on_parse_failure.clone(),
        };

        let spawned = std::thread::Builder::new()
            .name("oculus-office".into())
            .spawn(move || {
                let _trace = crate::sync::trace::bind_thread(active_trace);
                for job in rx {
                    if worker_abort.load(Ordering::SeqCst) || worker_cfg.reporter.cancelled() {
                        drop_queued_job(&worker_cfg.data_dir, &worker_updates, job);
                        continue;
                    }
                    run_job(&worker_cfg, &worker_updates, job);
                }
            });

        match spawned {
            Ok(handle) => Ok(OfficeQueue {
                tx: Some(tx),
                abort,
                updates,
                handle: Some(handle),
            }),
            Err(_) => Err(cfg),
        }
    }

    pub(in crate::sync) fn enqueue(&self, job: OfficeJob) {
        if let Some(tx) = &self.tx {
            let _ = tx.send(job);
        }
    }

    /// Collect manifest updates from conversions that have already finished,
    /// without waiting on any still running.
    pub(in crate::sync) fn drain_updates(&self) -> Vec<ManifestUpdate> {
        let mut guard = self.updates.lock().unwrap_or_else(PoisonError::into_inner);
        std::mem::take(&mut *guard)
    }

    pub(in crate::sync) fn abort(&self) {
        self.abort.store(true, Ordering::SeqCst);
    }

    /// Wait for the worker to finish (or, when `abort` is true, finish only the
    /// conversion currently in progress and drop unstarted queued ones).
    pub(in crate::sync) fn finish(mut self, abort: bool) -> Vec<ManifestUpdate> {
        if abort {
            self.abort();
        }
        drop(self.tx.take());
        if let Some(handle) = self.handle.take() {
            let _s = crate::sync::trace::span("office_wait", "", "office_convert");
            let _ = handle.join();
        }
        self.drain_updates()
    }
}

/// Execute one Office conversion directly (used by the worker, or inline if the
/// OS refuses a thread spawn).
pub(in crate::sync) fn run_job(
    cfg: &OfficeWorkerConfig,
    updates: &Mutex<Vec<ManifestUpdate>>,
    job: OfficeJob,
) {
    let key = crate::sync::parse_key(&cfg.data_dir, &job.rel);
    let claim = parse::InFlight::shared().claim(&key);
    let keep_existing_on_fail = job.action == paths::WriteAction::Unchanged && key.is_file();
    if cfg.parse_pdfs && !keep_existing_on_fail {
        parse::events::converting(&job.rel, job.subject_id);
    }
    let converted = {
        let _s = crate::sync::trace::span("office_convert", &job.code, &job.name);
        (cfg.converter)(&job.bytes, job.ext)
    };
    let outcome = converted.and_then(|pdf| {
        super::output::write_synced_atomic(
            &cfg.data_dir,
            &job.code,
            &format!("{}.pdf", job.inner),
            &pdf,
        )
    });
    match outcome {
        Ok(_) => {
            crate::sync::doc_pdf::notify_ready(&job.rel, false);
            if let Some(entry) = job.manifest_entry {
                record(updates, ManifestUpdate::Insert(job.file_id, entry));
            }
            drop(claim);
            if cfg.parse_pdfs {
                super::output::spawn_parse(cfg.data_dir.clone(), job.rel, job.subject_id);
            }
        }
        Err(e) => {
            cfg.reporter.log(
                "warning",
                &job.code,
                &format!(
                    "{}: PDF conversion failed — stored original only ({e})",
                    job.name
                ),
            );
            let emitted = super::output::handle_conversion_failure(
                &cfg.data_dir,
                &job.rel,
                job.action,
                job.subject_id,
                cfg.parse_pdfs,
                &e,
            );
            if let Some(err) = emitted {
                record(updates, ManifestUpdate::Remove(job.file_id));
                #[cfg(test)]
                if cfg.parse_pdfs {
                    if let Some(hook) = &cfg.on_parse_failure {
                        hook(&job.rel, job.subject_id, &err);
                    }
                }
                #[cfg(not(test))]
                let _ = err;
            }
            drop(claim);
        }
    }
}

/// Remove a stale derived PDF when an updated original will not convert this
/// run, so no reader sees old pages and the next sync converts it.
pub(in crate::sync) fn remove_stale_pdf(data_dir: &Path, rel: &str) {
    if let Some(pdf_rel) = paths::doc_pdf_rel(rel) {
        let _ = std::fs::remove_file(data_dir.join(pdf_rel));
    }
}

fn drop_queued_job(data_dir: &Path, updates: &Mutex<Vec<ManifestUpdate>>, job: OfficeJob) {
    if job.action == paths::WriteAction::Updated {
        remove_stale_pdf(data_dir, &job.rel);
        record(updates, ManifestUpdate::Remove(job.file_id));
    }
}

fn record(updates: &Mutex<Vec<ManifestUpdate>>, update: ManifestUpdate) {
    updates
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .push(update);
}
