//! Background Office → PDF worker for a sync run. One FIFO thread converts
//! downloaded Office files off the scrape thread, everything queued at once in
//! one LibreOffice run (up to [`BATCH_MAX`]), so downloads never wait on
//! LibreOffice and N files cost about one start-up, with the same final PDFs,
//! manifest entries and failure statuses as converting each alone.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex, PoisonError};

use crate::library::paths;
use crate::parse;
use crate::sync::{Reporter, NOT_INSTALLED};

/// The most files one LibreOffice run converts: its memory levels off after
/// a few documents, and a run that fails costs each of its files a run alone.
pub(in crate::sync) const BATCH_MAX: usize = 16;

/// Office files on disk → PDF bytes: LibreOffice in production, a stand-in in
/// tests.
pub(crate) trait OfficeConvert: Send + Sync {
    /// One file, in a run of its own.
    fn one(&self, path: &Path, ext: &str) -> Result<Vec<u8>, String>;
    /// Several files in one run, a result per input in order. A file left
    /// without a PDF is an error the worker answers by converting it alone.
    fn batch(&self, inputs: &[(&Path, &str)]) -> Vec<Result<Vec<u8>, String>>;
}

/// The engine's converter, `office_to_pdf`: a file alone goes through it,
/// several through its batch form, `office_files_to_pdf`. Tests hand the
/// engine a [`PerFile`] or their own [`OfficeConvert`] instead.
impl<F> OfficeConvert for F
where
    F: Fn(&[u8], &str) -> Result<Vec<u8>, String> + Send + Sync,
{
    fn one(&self, path: &Path, ext: &str) -> Result<Vec<u8>, String> {
        let bytes = std::fs::read(path).map_err(|e| format!("read original: {e}"))?;
        self(&bytes, ext)
    }

    fn batch(&self, inputs: &[(&Path, &str)]) -> Vec<Result<Vec<u8>, String>> {
        crate::sync::office::office_files_to_pdf(inputs)
    }
}

/// A one-document stand-in converter, given each file's bytes; its batch
/// converts them one after the other.
#[cfg(test)]
pub(crate) struct PerFile<F>(pub F);

#[cfg(test)]
impl<F> OfficeConvert for PerFile<F>
where
    F: Fn(&[u8], &str) -> Result<Vec<u8>, String> + Send + Sync,
{
    fn one(&self, path: &Path, ext: &str) -> Result<Vec<u8>, String> {
        let bytes = std::fs::read(path).map_err(|e| format!("read original: {e}"))?;
        (self.0)(&bytes, ext)
    }

    fn batch(&self, inputs: &[(&Path, &str)]) -> Vec<Result<Vec<u8>, String>> {
        inputs
            .iter()
            .map(|(path, ext)| self.one(path, ext))
            .collect()
    }
}

pub(crate) type OfficeConverter = Arc<dyn OfficeConvert>;

/// Observes emitted conversion `ParseError`s in unit tests where `AppHandle` is
/// unbound.
#[cfg(test)]
pub(crate) type ParseFailureHook = Arc<dyn Fn(&str, i64, &parse::ParseError) + Send + Sync>;

/// A downloaded Office file to convert. The worker reads the original from
/// `data_dir/rel`, as it is on disk when its turn comes.
pub(in crate::sync) struct OfficeJob {
    pub subject_id: i64,
    pub code: String,
    pub name: String,
    pub inner: String,
    pub rel: String,
    pub ext: &'static str,
    /// The original's size as the sync wrote it.
    pub size: u64,
    pub action: paths::WriteAction,
    pub file_id: String,
    pub manifest_entry: Option<(String, u64)>,
    /// `doc_pdf::conversion_stamp` when queued, to detect on-demand conversion.
    pub enqueued_at: u64,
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
                // Whatever queued while LibreOffice ran forms the next batch.
                while let Ok(first) = rx.recv() {
                    let mut jobs = vec![first];
                    jobs.extend(rx.try_iter().take(BATCH_MAX - 1));
                    if worker_abort.load(Ordering::SeqCst) || worker_cfg.reporter.cancelled() {
                        for job in jobs {
                            drop_queued_job(&worker_cfg.data_dir, &worker_updates, job);
                        }
                        continue;
                    }
                    run_batch(&worker_cfg, &worker_updates, jobs);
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
    run_batch(cfg, updates, vec![job]);
}

type Claim = parse::InFlightClaim<'static>;

/// Convert `jobs` in one LibreOffice run (a single job in a run of its own),
/// then write, record and parse each in queue order. Each file stays claimed
/// until its own result is in, so a viewer opening it joins this run.
fn run_batch(cfg: &OfficeWorkerConfig, updates: &Mutex<Vec<ManifestUpdate>>, jobs: Vec<OfficeJob>) {
    let mut held: Vec<(OfficeJob, PathBuf, Claim)> = Vec::with_capacity(jobs.len());
    for job in jobs {
        let key = crate::sync::parse_key(&cfg.data_dir, &job.rel);
        let claim = parse::InFlight::shared().claim(&key);
        let original = cfg.data_dir.join(&job.rel);
        match std::fs::metadata(&original) {
            Ok(meta) if meta.is_file() => {
                // Replaced since the download: what is on disk is converted,
                // so the PDF matches the original beside it.
                if meta.len() != job.size {
                    elog!("[oculus] convert {}: changed since the download, converting it as it is now", job.rel);
                }
            }
            _ => {
                elog!(
                    "[oculus] convert {}: no longer on disk, not converted",
                    job.rel
                );
                drop_queued_job(&cfg.data_dir, updates, job);
                continue;
            }
        }
        let already_converted = !crate::sync::doc_pdf::needs_conversion(&cfg.data_dir, &job.rel)
            && (job.action == paths::WriteAction::New
                || crate::sync::doc_pdf::converted_since(&job.rel, job.enqueued_at));
        if already_converted {
            // Converted on demand (e.g. opened in `file_view`) while queued.
            if let Some(entry) = job.manifest_entry {
                record(updates, ManifestUpdate::Insert(job.file_id, entry));
            }
            drop(claim);
            if cfg.parse_pdfs {
                cfg.reporter
                    .queue_parse(cfg.data_dir.clone(), job.rel, job.subject_id);
            }
            continue;
        }
        let keep_existing_on_fail = job.action == paths::WriteAction::Unchanged && key.is_file();
        if cfg.parse_pdfs && !keep_existing_on_fail {
            parse::events::converting(&job.rel, job.subject_id);
        }
        held.push((job, original, claim));
    }

    let mut batched = if held.len() > 1 {
        let inputs: Vec<(&Path, &str)> = held
            .iter()
            .map(|(job, original, _)| (original.as_path(), job.ext))
            .collect();
        let _s = crate::sync::trace::span("office_convert", "", &format!("{} files", inputs.len()));
        Some(cfg.converter.batch(&inputs).into_iter())
    } else {
        None
    };
    for (job, original, claim) in held {
        let converted = match batched.as_mut().map(|results| results.next()) {
            Some(Some(Ok(pdf))) => Ok(pdf),
            Some(Some(Err(e))) if e == NOT_INSTALLED => Err(e),
            // Alone, or left without a PDF by the batch: its own run, so the
            // error reported is this file's.
            _ => {
                let _s = crate::sync::trace::span("office_convert", &job.code, &job.name);
                cfg.converter.one(&original, job.ext)
            }
        };
        finish_job(cfg, updates, job, claim, converted);
    }
}

/// Write the PDF and record the file, or surface the failure, as for any
/// conversion; then let the file's claim go.
fn finish_job(
    cfg: &OfficeWorkerConfig,
    updates: &Mutex<Vec<ManifestUpdate>>,
    job: OfficeJob,
    claim: Claim,
    converted: Result<Vec<u8>, String>,
) {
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
                cfg.reporter
                    .queue_parse(cfg.data_dir.clone(), job.rel, job.subject_id);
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
