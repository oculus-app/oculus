//! The engine: its state, the course list, and the per-course run order.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use crate::agents;
use crate::sources::canvas::Canvas;
use crate::sync::downloads::{Pool, WaitOnDrop};
#[cfg(test)]
use crate::sync::phases::office_queue::ParseFailureHook;
use crate::sync::phases::office_queue::{
    ManifestUpdate, OfficeConverter, OfficeJob, OfficeQueue, OfficeWorkerConfig,
};
use crate::sync::tally::Tally;
use crate::sync::{trace, Course, CourseCtx, Progress, Reporter, Subject, SyncOptions, TaskDocs};

/// Courses scraped at once: each sends one Canvas request at a time, so four
/// fill half of the governor's eight.
const COURSES_IN_FLIGHT: usize = 4;

/// Runs at the start of each course in tests, to inject a failure.
#[cfg(test)]
pub(crate) type CourseHook = Arc<dyn Fn(&Subject) + Send + Sync>;

/// `file-manifest.json`, ordered so the file is written the same way every
/// time.
pub(super) type Manifest = BTreeMap<String, (String, u64)>;

pub struct Engine {
    pub canvas: Canvas,
    pub ed: crate::sources::ed::Ed,
    pub(super) data_dir: PathBuf,
    /// `tally`, as every phase reports through it.
    pub(super) reporter: Arc<dyn Reporter>,
    tally: Arc<Tally>,
    courses_in_flight: usize,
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
    #[cfg(test)]
    on_course: Option<CourseHook>,
    /// Test-only switch to run a subject's Ed phase after its Canvas phases,
    /// to compare against.
    #[cfg(test)]
    ed_after_canvas: bool,
    /// Test-only switch to compare cached and uncached runs against the same
    /// fixture.
    #[cfg(test)]
    pub(super) file_listing_cache: bool,
    /// Threads per course that request module items ahead of the walk; 0
    /// turns the prefetch off.
    pub(super) prefetch_workers: usize,
    /// The run's download workers; 0 downloads each file on its course's
    /// thread as it is decided.
    download_workers: usize,
    /// Bytes the download pool may hold in memory at once.
    download_budget: u64,
    /// The download pool while `scrape` runs.
    download_pool: Mutex<Option<Arc<Pool>>>,
    /// The last run's byte reservations, for tests.
    #[cfg(test)]
    budget_log: Mutex<Vec<i64>>,
}

impl Engine {
    pub fn new(data_dir: &Path, reporter: Box<dyn Reporter>) -> Self {
        let tally = Arc::new(Tally::new(Arc::from(reporter)));
        let reporter: Arc<dyn Reporter> = tally.clone();
        let cancel_reporter = Arc::clone(&reporter);
        let manifest = std::fs::read_to_string(crate::library::paths::file_manifest_path(data_dir))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        let canvas =
            Canvas::open(data_dir).with_cancel(Arc::new(move || cancel_reporter.cancelled()));
        // Ed runs beside the Canvas phases, so a dead Canvas session ends
        // its waits as a cancel does.
        let canvas_expired = canvas.expiry_check();
        Engine {
            canvas,
            ed: crate::sources::ed::Ed::open(data_dir).with_cancel({
                let reporter = Arc::clone(&reporter);
                Arc::new(move || reporter.cancelled() || canvas_expired())
            }),
            data_dir: data_dir.to_path_buf(),
            reporter,
            tally,
            courses_in_flight: COURSES_IN_FLIGHT,
            parse_pdfs: true,
            options: SyncOptions::default(),
            manifest: Mutex::new(manifest),
            replaced_edits: AtomicUsize::new(0),
            office_convert: Arc::new(crate::sync::office_to_pdf),
            office_queue: Mutex::new(None),
            #[cfg(test)]
            on_parse_failure: None,
            #[cfg(test)]
            on_course: None,
            #[cfg(test)]
            ed_after_canvas: false,
            #[cfg(test)]
            file_listing_cache: true,
            prefetch_workers: crate::sync::phases::prefetch::PREFETCH_WORKERS,
            download_workers: crate::sync::downloads::WORKERS,
            download_budget: crate::sync::downloads::BUDGET,
            download_pool: Mutex::new(None),
            #[cfg(test)]
            budget_log: Mutex::default(),
        }
    }

    /// Whether the run should end at the next boundary: cancelled, or Canvas
    /// no longer accepts the session.
    pub(super) fn stopped(&self) -> bool {
        self.reporter.cancelled() || self.canvas.expired().is_some()
    }

    /// The pool a decided file's download goes to, while a scrape runs.
    pub(super) fn download_pool(&self) -> Option<Arc<Pool>> {
        self.download_pool
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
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
        self.office_convert = Arc::new(crate::sync::phases::office_queue::PerFile(convert));
        self
    }

    /// A stand-in that sees each batch the Office worker converts.
    #[cfg(test)]
    pub(crate) fn with_office_batches(
        mut self,
        convert: impl crate::sync::phases::office_queue::OfficeConvert + 'static,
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
    pub(crate) fn with_ed_after_canvas(mut self) -> Self {
        self.ed_after_canvas = true;
        self
    }

    #[cfg(test)]
    pub(crate) fn with_file_listing_cache(mut self, on: bool) -> Self {
        self.file_listing_cache = on;
        self
    }

    #[cfg(test)]
    pub(crate) fn with_download_workers(mut self, n: usize) -> Self {
        self.download_workers = n;
        self
    }

    /// Every reservation the last run's download pool granted (+bytes) and
    /// released (-bytes), in order.
    #[cfg(test)]
    pub(crate) fn budget_log(&self) -> Vec<i64> {
        self.budget_log
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    #[cfg(test)]
    pub(crate) fn with_download_budget(mut self, bytes: u64) -> Self {
        self.download_budget = bytes;
        self
    }

    #[cfg(test)]
    pub(crate) fn with_prefetch_workers(mut self, n: usize) -> Self {
        self.prefetch_workers = n;
        self
    }

    #[cfg(test)]
    pub(crate) fn with_courses_in_flight(mut self, n: usize) -> Self {
        self.courses_in_flight = n.max(1);
        self
    }

    #[cfg(test)]
    pub(crate) fn with_course_hook(
        mut self,
        hook: impl Fn(&Subject) + Send + Sync + 'static,
    ) -> Self {
        self.on_course = Some(Arc::new(hook));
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

    /// Scrapes up to `courses_in_flight` subjects at once, starting them in
    /// list order; each course runs its phases one after another. A subject
    /// that fails (or panics) is logged and skipped, except that a Canvas
    /// session that is gone ends the run with one message, since every request
    /// after it would fail the same way. Returns how many subjects were
    /// started: all of them unless the run was cancelled or the session died.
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

        self.tally.begin(total);
        let next = AtomicUsize::new(0);
        let expiry_said = AtomicBool::new(false);
        let work = || self.course_worker(subjects, &next, &expiry_said);
        std::thread::scope(|scope| {
            let trace = trace::active();
            let pool = Arc::new(Pool::new(self.download_budget));
            let mut downloaders = 0;
            for n in 0..self.download_workers {
                let (pool, trace) = (Arc::clone(&pool), trace.clone());
                let spawned = std::thread::Builder::new()
                    .name(format!("oculus-download-{n}"))
                    .spawn_scoped(scope, move || {
                        let _trace = trace::bind_thread(trace);
                        self.download_worker(&pool);
                    });
                downloaders += usize::from(spawned.is_ok());
            }
            // With no download worker, each course downloads its own files.
            if downloaders > 0 {
                *self
                    .download_pool
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner) = Some(Arc::clone(&pool));
            }
            // Closed however this closure ends: download workers drain the
            // queue and leave, and a course still running downloads inline.
            let _close = ClosePool(self, &pool);
            let mut courses = Vec::new();
            for n in 1..self.courses_in_flight.min(total) {
                let trace = trace.clone();
                // A worker the OS refuses leaves the others, and this thread, to it.
                let spawned = std::thread::Builder::new()
                    .name(format!("oculus-course-{n}"))
                    .spawn_scoped(scope, move || {
                        let _trace = trace::bind_thread(trace);
                        work();
                    });
                courses.extend(spawned.ok());
            }
            work();
            for course in courses {
                let _ = course.join();
            }
        });

        let stopped = self.stopped();
        let converted = self.finish_office_queue(stopped);
        if converted || stopped {
            self.save_manifest();
        }
        self.save_file_paths();
        if !stopped {
            self.forget_edit_records();
        }
        self.tally.end();
        next.load(Ordering::SeqCst).min(total)
    }

    /// Takes the next subject until none is left or the run stops. A
    /// course that ends on a dead session or a cancel saves nothing itself:
    /// `scrape` saves once every worker is back.
    fn course_worker(&self, subjects: &[Subject], next: &AtomicUsize, expiry_said: &AtomicBool) {
        while !self.stopped() {
            let i = next.fetch_add(1, Ordering::SeqCst);
            let Some(c) = subjects.get(i) else {
                return;
            };
            let result = {
                let _course_span = trace::span("course", &c.code, &c.code);
                std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.scrape_course(c)))
                    .unwrap_or_else(|panic| {
                        Err(format!(
                            "stopped on an internal error: {}",
                            panic_text(&panic)
                        ))
                    })
            };
            if let Some(expired) = self.canvas.expired() {
                if !expiry_said.swap(true, Ordering::SeqCst) {
                    self.abort_office_queue();
                    let message = format!("Sync stopped at {}: {expired}", c.code);
                    self.reporter.log("error", "", &message);
                    self.reporter.canvas_expired(&message);
                }
                return;
            }
            if self.reporter.cancelled() {
                return;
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
            self.tally.complete(&c.code);
        }
    }

    fn scrape_course(&self, c: &Subject) -> Result<(), String> {
        #[cfg(test)]
        if let Some(hook) = &self.on_course {
            hook(c);
        }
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
        let _downloads = WaitOnDrop(Arc::clone(&ctx.downloads));
        let ed_wanted = self.options.ed || self.options.ed_lessons;
        let beside = {
            #[cfg(test)]
            {
                !self.ed_after_canvas
            }
            #[cfg(not(test))]
            {
                true
            }
        };
        std::thread::scope(|scope| {
            let held = self.tally.hold_ed(&c.code);
            // Ed is another service with its own limit and needs nothing the
            // Canvas phases make, so it starts with the subject.
            let ed = (ed_wanted && beside && !self.stopped())
                .then(|| {
                    let tracing = trace::active();
                    std::thread::Builder::new()
                        .name("oculus-ed".into())
                        .spawn_scoped(scope, move || {
                            let _trace = trace::bind_thread(tracing);
                            self.ed_phase(c);
                        })
                        .ok()
                })
                .flatten();
            let phases = self.course_phases(c, &mut ctx);
            let settled = self.settle_downloads(c, &mut ctx);
            drop(held);
            match ed {
                Some(ed) => {
                    if let Err(panic) = ed.join() {
                        std::panic::resume_unwind(panic);
                    }
                }
                // Refused a thread (or told to wait): Ed after the Canvas
                // phases, on this one.
                None if ed_wanted && !self.stopped() => self.ed_phase(c),
                None => {}
            }
            phases.and(settled)
        })
    }

    /// The subject's Ed phase, named first as every phase is.
    fn ed_phase(&self, c: &Subject) {
        self.announce(c, "ed");
        if self.stopped() {
            return;
        }
        let _s = trace::span("phase", &c.code, "ed");
        self.scrape_ed(c);
    }

    /// Names a phase as it starts; one with items then counts them itself.
    fn announce(&self, c: &Subject, name: &str) {
        self.reporter.progress(&Progress {
            done: 0,
            total: 0,
            course: c.code.clone(),
            phase: name.into(),
            label: String::new(),
        })
    }

    /// Waits for the course's downloads, then writes the documents that show
    /// them.
    fn settle_downloads(&self, c: &Subject, ctx: &mut CourseCtx) -> Result<(), String> {
        {
            let _s = trace::span("downloads_wait", &c.code, "");
            ctx.downloads.wait_or_unwind();
        }
        self.write_docs(c, ctx, true);
        ctx.write_error.take().map_or(Ok(()), Err)
    }

    /// The course's Canvas phases in order. Files download beside the
    /// modules walk and the link crawl; the course waits for them before the
    /// `files` phase, and for that phase's before it ends.
    fn course_phases(&self, c: &Subject, ctx: &mut CourseCtx) -> Result<(), String> {
        let phase = |name: &str| self.announce(c, name);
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
            self.scrape_home(c, ctx)?;
        }

        if self.options.announcements {
            phase("announcements");
            if self.stopped() {
                return Ok(());
            }
            let _s = trace::span("phase", &c.code, "announcements");
            self.scrape_announcements(c, ctx)?;
        }

        // A failed assignments fetch must not cost the modules walk; the TOCs
        // fall back to Canvas links.
        let tasks = if self.options.assignments {
            phase("assignments");
            if self.stopped() {
                return Ok(());
            }
            let _s = trace::span("phase", &c.code, "assignments");
            self.scrape_assignments(c, ctx).unwrap_or_else(|e| {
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
            self.scrape_modules(c, &tasks, ctx)?;
        }

        if self.stopped() {
            return Ok(());
        }
        {
            let _s = trace::span("phase", &c.code, "crawl_links");
            self.crawl_links(c, ctx);
        }
        self.settle_downloads(c, ctx)?;

        // After the crawl, so a file a module names keeps the module's title;
        // a failed listing is a warning.
        if self.options.modules {
            phase("files");
            if self.stopped() {
                return Ok(());
            }
            let _s = trace::span("phase", &c.code, "files");
            if let Err(e) = self.scrape_file_listing(c, ctx) {
                self.reporter
                    .log("warning", &c.code, &format!("files: {e}"));
            }
        }
        self.settle_downloads(c, ctx)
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

struct ClosePool<'a>(&'a Engine, &'a Pool);

impl Drop for ClosePool<'_> {
    fn drop(&mut self) {
        self.0
            .download_pool
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take();
        self.1.close();
        #[cfg(test)]
        {
            *self
                .0
                .budget_log
                .lock()
                .unwrap_or_else(PoisonError::into_inner) = self.1.budget_log();
        }
    }
}

fn panic_text(panic: &Box<dyn std::any::Any + Send>) -> &str {
    panic
        .downcast_ref::<&str>()
        .copied()
        .or_else(|| panic.downcast_ref::<String>().map(String::as_str))
        .unwrap_or("it panicked")
}

impl Drop for Engine {
    fn drop(&mut self) {
        if self.finish_office_queue(false) {
            self.save_manifest();
        }
    }
}
