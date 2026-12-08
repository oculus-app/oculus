//! The engine: its state, the course list, and the per-course run order.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use crate::agents;
use crate::sources::canvas::Canvas;
use crate::sync::{trace, Course, CourseCtx, Progress, Reporter, Subject, SyncOptions, TaskDocs};

pub struct Engine {
    pub canvas: Canvas,
    pub ed: crate::sources::ed::Ed,
    pub(super) data_dir: PathBuf,
    pub(super) reporter: Box<dyn Reporter>,
    pub(super) parse_pdfs: bool,
    pub(super) options: SyncOptions,
    /// Canvas file id → (modified_at, size) at last download
    /// (`file-manifest.json`). A matching pair with the artifact on disk skips
    /// the download.
    pub(super) manifest: std::cell::RefCell<HashMap<String, (String, u64)>>,
    /// Local edits to Ed challenge files this run replaced with Ed's copy
    /// (`phases::ed_workspace`), said once at the end.
    pub(super) replaced_edits: std::cell::Cell<usize>,
    /// Test-only switch to compare cached and uncached runs against the same
    /// fixture.
    #[cfg(test)]
    pub(super) file_listing_cache: bool,
}

impl Engine {
    pub fn new(data_dir: &Path, reporter: Box<dyn Reporter>) -> Self {
        let manifest = std::fs::read_to_string(crate::library::paths::file_manifest_path(data_dir))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Engine {
            canvas: Canvas::open(data_dir),
            ed: crate::sources::ed::Ed::open(data_dir),
            data_dir: data_dir.to_path_buf(),
            reporter,
            parse_pdfs: true,
            options: SyncOptions::default(),
            manifest: std::cell::RefCell::new(manifest),
            replaced_edits: std::cell::Cell::new(0),
            #[cfg(test)]
            file_listing_cache: true,
        }
    }

    /// Whether the run should end at the next boundary: cancelled, or Canvas
    /// no longer accepts the session.
    fn stopped(&self) -> bool {
        self.reporter.cancelled() || self.canvas.expired().is_some()
    }

    /// Best-effort; a lost manifest only costs re-downloads, never data.
    fn save_manifest(&self) {
        let _s = trace::span("manifest_save", "", "file-manifest.json");
        if let Ok(json) = serde_json::to_string(&*self.manifest.borrow()) {
            let _ = std::fs::write(
                crate::library::paths::file_manifest_path(&self.data_dir),
                json,
            );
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
                return i;
            }
            let _course_span = trace::span("course", &c.code, &c.code);
            let result = self.scrape_course(c, i, total);
            if let Some(expired) = self.canvas.expired() {
                let message = format!("Sync stopped at {}: {expired}", c.code);
                self.reporter.log("error", "", &message);
                self.reporter.canvas_expired(&message);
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
            self.reporter.progress(&Progress {
                done: i + 1,
                total,
                course: c.code.clone(),
                phase: "complete".into(),
                label: String::new(),
            });
        }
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
