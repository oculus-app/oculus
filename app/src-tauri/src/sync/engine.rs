//! The engine: its state, the course list, and the per-course run order.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicUsize;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use crate::agents;
use crate::sources::canvas::Canvas;
#[cfg(test)]
use crate::sync::phases::office_queue::ParseFailureHook;
use crate::sync::phases::office_queue::{
    ManifestUpdate, OfficeConverter, OfficeJob, OfficeQueue, OfficeWorkerConfig,
};
use crate::sync::{trace, Course, CourseCtx, Progress, Reporter, Subject, SyncOptions, TaskDocs};

/// `file-manifest.json`, ordered so the file is written the same way every
/// time.
pub(super) type Manifest = BTreeMap<String, (String, u64)>;

pub struct Engine {
    pub canvas: Canvas,
    pub ed: crate::sources::ed::Ed,
    pub(super) data_dir: PathBuf,
    pub(super) reporter: Arc<dyn Reporter>,
    pub(super) parse_pdfs: bool,
    pub(super) options: SyncOptions,
    /// Canvas file id → (modified_at, size) at last download
    /// (`file-manifest.json`). A matching pair with the artifact on disk skips
    /// the download. Taken after `CHOOSING` (`phases::placement`), never
    /// before, and never held across a request.
    manifest: Mutex<Manifest>,
    /// Local edits to Ed challenge files this run replaced with Ed's copy
    /// (`phases::ed_workspace`), said once at the end.
    pub(super) replaced_edits: AtomicUsize,
    /// Office → PDF converter: `office_to_pdf` in production, overridable in
    /// tests.
    office_convert: OfficeConverter,
    /// Lazily started background worker for Office conversions during a run.
    office_queue: Mutex<Option<OfficeQueue>>,
    #[cfg(test)]
    on_parse_failure: Option<ParseFailureHook>,
    /// Test-only switch to compare cached and uncached runs against the same
    /// fixture.
    #[cfg(test)]
    pub(super) file_listing_cache: bool,
}

impl Engine {
    pub fn new(data_dir: &Path, reporter: Box<dyn Reporter>) -> Self {
        let reporter: Arc<dyn Reporter> = Arc::from(reporter);
        let cancel_reporter = Arc::clone(&reporter);
        let manifest = std::fs::read_to_string(crate::library::paths::file_manifest_path(data_dir))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Engine {
            canvas: Canvas::open(data_dir)
                .with_cancel(Arc::new(move || cancel_reporter.cancelled())),
            ed: crate::sources::ed::Ed::open(data_dir),
            data_dir: data_dir.to_path_buf(),
            reporter,
            parse_pdfs: true,
            options: SyncOptions::default(),
            manifest: Mutex::new(manifest),
            replaced_edits: AtomicUsize::new(0),
            office_convert: Arc::new(crate::sync::office_to_pdf),
            office_queue: Mutex::new(None),
            #[cfg(test)]
            on_parse_failure: None,
            #[cfg(test)]
            file_listing_cache: true,
        }
    }

    /// Whether the run should end at the next boundary: cancelled, or Canvas
    /// no longer accepts the session.
    pub(super) fn stopped(&self) -> bool {
        self.reporter.cancelled() || self.canvas.expired().is_some()
    }

    /// The run's manifest. Held only for memory and local file work.
    pub(super) fn manifest(&self) -> MutexGuard<'_, Manifest> {
        self.manifest.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn office_queue(&self) -> MutexGuard<'_, Option<OfficeQueue>> {
        self.office_queue
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// Best-effort; a lost manifest only costs re-downloads, never data.
    fn save_manifest(&self) {
        self.drain_office_manifest();
        let _s = trace::span("manifest_save", "", "file-manifest.json");
        let manifest = self.manifest();
        write_manifest(&self.data_dir, &manifest);
    }

    pub(super) fn enqueue_office(&self, job: OfficeJob) {
        let mut slot = self.office_queue();
        if let Some(queue) = slot.as_ref() {
            queue.enqueue(job);
            return;
        }
        let cfg = OfficeWorkerConfig {
            data_dir: self.data_dir.clone(),
            reporter: Arc::clone(&self.reporter),
            parse_pdfs: self.parse_pdfs,
            converter: Arc::clone(&self.office_convert),
            #[cfg(test)]
            on_parse_failure: self.on_parse_failure.clone(),
        };
        match OfficeQueue::spawn(cfg) {
            Ok(queue) => {
                queue.enqueue(job);
                *slot = Some(queue);
            }
            Err(cfg) => {
                drop(slot);
                let updates = Mutex::new(Vec::new());
                crate::sync::phases::office_queue::run_job(&cfg, &updates, job);
                self.apply_manifest_updates(updates.into_inner().unwrap_or_default());
            }
        }
    }

    fn drain_office_manifest(&self) {
        let updates = self
            .office_queue()
            .as_ref()
            .map(OfficeQueue::drain_updates)
            .unwrap_or_default();
        self.apply_manifest_updates(updates);
    }

    fn abort_office_queue(&self) {
        if let Some(queue) = self.office_queue().as_ref() {
            queue.abort();
        }
    }

    fn finish_office_queue(&self, abort: bool) -> bool {
        let Some(queue) = self.office_queue().take() else {
            return false;
        };
        let updates = queue.finish(abort);
        self.apply_manifest_updates(updates)
    }

    fn apply_manifest_updates(&self, updates: Vec<ManifestUpdate>) -> bool {
        if updates.is_empty() {
            return false;
        }
        let mut manifest = self.manifest();
        for update in updates {
            match update {
                ManifestUpdate::Insert(id, entry) => {
                    manifest.insert(id, entry);
                }
                ManifestUpdate::Remove(id) => {
                    manifest.remove(&id);
                }
            }
        }
        true
    }

    #[cfg(test)]
    pub(crate) fn with_office_converter(
        mut self,
        convert: impl Fn(&[u8], &str) -> Result<Vec<u8>, String> + Send + Sync + 'static,
    ) -> Self {
        self.office_convert = Arc::new(convert);
        self
    }

    #[cfg(test)]
    pub(crate) fn with_parse_failure_hook(
        mut self,
        hook: impl Fn(&str, i64, &crate::parse::ParseError) + Send + Sync + 'static,
    ) -> Self {
        self.on_parse_failure = Some(Arc::new(hook));
        self
    }

    fn save_file_paths(&self) {
        if let Err(e) = self.flush_file_paths() {
            self.reporter
                .log("warning", "", &format!("file-paths.json: {e}"));
        }
    }

    pub fn with_pdf_parsing(mut self, on: bool) -> Self {
        self.parse_pdfs = on;
        self
    }

    pub fn with_options(mut self, options: SyncOptions) -> Self {
        self.options = options;
        self
    }

    #[cfg(test)]
    pub(crate) fn with_file_listing_cache(mut self, on: bool) -> Self {
        self.file_listing_cache = on;
        self
    }

    /// Academic courses only — the term filter drops sandboxes and training
    /// shells.
    pub fn list_courses(&self) -> Result<Vec<Course>, String> {
        let inst = crate::sources::institution::load(&self.data_dir);
        // Codes the university uses for shells that are not subjects.
        let excluded = inst
            .as_ref()
            .map(|i| i.exclude_code_prefixes.clone())
            .unwrap_or_default();
        let southern = inst.as_ref().is_some_and(|i| i.southern_hemisphere());

        let all = self
            .canvas
            .get_all("/api/v1/courses?per_page=100&include[]=term&include[]=account")?;

        let academic: Vec<&serde_json::Value> = all
            .iter()
            .filter(|c| {
                let term = c["term"]["name"].as_str();
                let state = c["workflow_state"].as_str().unwrap_or("");
                let code = c["course_code"].as_str().unwrap_or("");
                term.is_some_and(|t| t != "Default Term")
                    && (state == "available" || state == "completed")
                    && !excluded.iter().any(|p| code.starts_with(p.as_str()))
            })
            .collect();

        let mut courses: Vec<Course> = academic
            .into_iter()
            .map(|c| {
                let term = c["term"]["name"].as_str().map(str::to_string);
                let term_sort = term.as_deref().and_then(|t| {
                    crate::sync::terms::term_sort(t, c["term"]["start_at"].as_str(), southern)
                });
                Course {
                    id: c["id"].as_i64().unwrap_or(0),
                    code: c["course_code"].as_str().unwrap_or("").to_string(),
                    name: c["name"].as_str().unwrap_or("").to_string(),
                    term,
                    term_sort,
                    workflow_state: c["workflow_state"].as_str().unwrap_or("").to_string(),
                    is_current: false,
                }
            })
            .filter(|c| c.id != 0)
            .collect();

        // The newest term with live courses is "current", by `term_sort`,
        // never by comparing names.
        let latest = courses
            .iter()
            .filter(|c| c.workflow_state == "available")
            .filter_map(|c| c.term_sort.clone())
            .max();
        for c in &mut courses {
            c.is_current =
                latest.is_some() && c.term_sort == latest && c.workflow_state == "available";
        }
        Ok(courses)
    }

    /// A subject that fails is logged and skipped, except that a Canvas
    /// session that is gone ends the run with one message, since every
    /// request after it would fail the same way. Returns how many subjects
    /// were attempted.
    pub fn scrape(&self, subjects: &[Subject]) -> usize {
        let total = subjects.len();

        // Before the per-course links below, so they never dangle.
        let docs_res = {
            let _s = trace::span("agent_docs", "", "ensure_library_docs");
            agents::ensure_library_docs(&self.data_dir)
        };
        if let Err(e) = docs_res {
            self.reporter
                .log("warning", "", &format!("agent docs: {e}"));
        }

        for (i, c) in subjects.iter().enumerate() {
            if self.reporter.cancelled() {
                if self.finish_office_queue(true) {
                    self.save_manifest();
                }
                self.save_file_paths();
                return i;
            }
            let _course_span = trace::span("course", &c.code, &c.code);
            let result = self.scrape_course(c, i, total);
            if let Some(expired) = self.canvas.expired() {
                self.abort_office_queue();
                let message = format!("Sync stopped at {}: {expired}", c.code);
                self.reporter.log("error", "", &message);
                self.reporter.canvas_expired(&message);
                self.finish_office_queue(true);
                self.save_manifest();
                self.save_file_paths();
                return i + 1;
            }
            if self.reporter.cancelled() {
                self.save_manifest();
                return i + 1;
            }
            if let Err(e) = result {
                self.reporter.log("error", &c.code, &e);
            }
            // Idempotent; gives a newly scraped subject its agent scaffold.
            let link_res = {
                let _s = trace::span("agent_docs", &c.code, "link_course");
                agents::link_course(&self.data_dir, &c.code)
            };
            if let Err(e) = link_res {
                self.reporter
                    .log("warning", &c.code, &format!("agent docs: {e}"));
            }
            self.save_manifest();
            self.save_file_paths();
            self.reporter.progress(&Progress {
                done: i + 1,
                total,
                course: c.code.clone(),
                phase: "complete".into(),
                label: String::new(),
            });
        }
        if self.finish_office_queue(self.stopped()) {
            self.save_manifest();
        }
        self.save_file_paths();
        self.forget_edit_records();
        subjects.len()
    }

    fn scrape_course(&self, c: &Subject, idx: usize, total: usize) -> Result<(), String> {
        let phase = |name: &str| {
            self.reporter.progress(&Progress {
                done: idx,
                total,
                course: c.code.clone(),
                phase: name.into(),
                label: String::new(),
            })
        };

        let use_cache = {
            #[cfg(test)]
            {
                self.file_listing_cache
            }
            #[cfg(not(test))]
            {
                true
            }
        };
        let mut ctx = CourseCtx::new(use_cache);

        if self.stopped() {
            return Ok(());
        }
        if ctx.use_cache {
            let _s = trace::span("phase", &c.code, "file_listing");
            ctx.files = self.fetch_file_listing(c);
            if self.stopped() {
                return Ok(());
            }
        }

        phase("home");
        if self.stopped() {
            return Ok(());
        }
        {
            let _s = trace::span("phase", &c.code, "home");
            self.scrape_home(c, &mut ctx)?;
        }

        if self.options.announcements {
            phase("announcements");
            if self.stopped() {
                return Ok(());
            }
            let _s = trace::span("phase", &c.code, "announcements");
            self.scrape_announcements(c, &mut ctx)?;
        }

        // A failed assignments fetch must not cost the modules walk; the TOCs
        // fall back to Canvas links.
        let tasks = if self.options.assignments {
            phase("assignments");
            if self.stopped() {
                return Ok(());
            }
            let _s = trace::span("phase", &c.code, "assignments");
            self.scrape_assignments(c, &mut ctx).unwrap_or_else(|e| {
                self.reporter
                    .log("warning", &c.code, &format!("assignments: {e}"));
                TaskDocs::default()
            })
        } else {
            TaskDocs::default()
        };

        if self.options.modules {
            phase("modules");
            if self.stopped() {
                return Ok(());
            }
            let _s = trace::span("phase", &c.code, "modules");
            self.scrape_modules(c, &tasks, &mut ctx)?;
        }

        if self.stopped() {
            return Ok(());
        }
        {
            let _s = trace::span("phase", &c.code, "crawl_links");
            self.crawl_links(c, &mut ctx);
        }

        // After the crawl, so a file a module names keeps the module's title;
        // a failed listing must not cost the Ed phase.
        if self.options.modules {
            phase("files");
            if self.stopped() {
                return Ok(());
            }
            let _s = trace::span("phase", &c.code, "files");
            if let Err(e) = self.scrape_file_listing(c, &mut ctx) {
                self.reporter
                    .log("warning", &c.code, &format!("files: {e}"));
            }
        }

        if self.options.ed || self.options.ed_lessons {
            phase("ed");
            if self.stopped() {
                return Ok(());
            }
            let _s = trace::span("phase", &c.code, "ed");
            self.scrape_ed(c);
        }
        Ok(())
    }
}

/// Through a unique temporary file, so a reader never sees half a manifest.
pub(super) fn write_manifest(data_dir: &Path, manifest: &Manifest) {
    let path = crate::library::paths::file_manifest_path(data_dir);
    if let Ok(json) = serde_json::to_vec(manifest) {
        let _ = crate::runtime::atomic_write::write(
            &path,
            &crate::runtime::atomic_write::unique_tmp(&path),
            &json,
        );
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        if self.finish_office_queue(false) {
            self.save_manifest();
        }
    }
}
