//! The app's entry point into the scrape engine: it runs on a plain thread and
//! reports through [`AppReporter`] as Tauri events.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{AppHandle, Emitter};

use crate::sources::canvas::Canvas;
use crate::sync::{
    Engine, FileEvent, FileFailed, FileStart, Progress, Reporter, Subject, SyncOptions,
};

pub mod db_batch;
pub mod embeds;
pub mod videos;
pub mod workspace;
pub use videos::VideoCancels;

#[derive(serde::Deserialize)]
pub struct ScrapeSubject {
    pub id: i64,
    pub code: String,
}

/// Set by `cancel_scrape`, read by the running engine between items.
pub struct ScrapeCancel(pub Arc<AtomicBool>);

impl Default for ScrapeCancel {
    fn default() -> Self {
        ScrapeCancel(Arc::new(AtomicBool::new(false)))
    }
}

static SCRAPING: AtomicBool = AtomicBool::new(false);

struct ScrapeClaim;
impl ScrapeClaim {
    fn take() -> Result<Self, String> {
        SCRAPING
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map(|_| Self)
            .map_err(|_| "A sync is already running".into())
    }
}
impl Drop for ScrapeClaim {
    fn drop(&mut self) {
        SCRAPING.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
pub fn cancel_scrape(cancel: tauri::State<ScrapeCancel>) -> Result<(), String> {
    cancel.0.store(true, Ordering::SeqCst);
    elog!("[oculus] cancel_scrape: signalled");
    Ok(())
}

#[tauri::command]
pub async fn scrape_content(
    app: AppHandle,
    subjects: Vec<ScrapeSubject>,
    options: Option<SyncOptions>,
    run_id: Option<i64>,
    cancel: tauri::State<'_, ScrapeCancel>,
) -> Result<(), String> {
    let claim = ScrapeClaim::take()?;
    if subjects.is_empty() {
        return Err("No subjects selected.".to_string());
    }

    // A missing session is not checked for: oculus-keyd signs in on demand, and
    // a run that cannot says so through `canvas-auth-expired`.
    if let Err(e) = Canvas::open(&crate::library::paths::data_dir()).check_keyd() {
        return Err(e.to_string());
    }

    let data_dir = crate::library::paths::data_dir();
    let targets: Vec<Subject> = subjects
        .into_iter()
        .map(|s| Subject {
            id: s.id,
            code: s.code,
        })
        .collect();

    let flag = Arc::clone(&cancel.0);
    flag.store(false, Ordering::SeqCst);

    elog!("[oculus] scrape: {} subject(s)", targets.len());

    // Returns immediately; the frontend follows the events.
    std::thread::spawn(move || {
        let _claim = claim;
        let batcher = db_batch::FileBatcher::start(app.clone(), &data_dir, run_id);
        let reporter = AppReporter {
            app: app.clone(),
            cancel: Arc::clone(&flag),
            run_id: None,
            batcher: Some(Arc::clone(&batcher)),
        };
        let engine =
            Engine::new(&data_dir, Box::new(reporter)).with_options(options.unwrap_or_default());
        let count = engine.scrape(&targets);
        batcher.finish();
        crate::sync::trace::finish();
        let cancelled = flag.load(Ordering::SeqCst);

        elog!("[oculus] scrape finished: {count} subject(s), cancelled={cancelled}");
        app.emit(
            "scrape-complete",
            serde_json::json!({ "count": count, "cancelled": cancelled }),
        )
        .ok();
    });

    Ok(())
}

/// `scrape-subjects`: the run's completed and total subjects, tagged with the
/// `sync_runs` id when a confirmed job owns the run, as `scrape-progress` is.
fn subjects_payload(done: usize, total: usize, run_id: Option<i64>) -> serde_json::Value {
    let mut payload = serde_json::json!({ "done": done, "total": total });
    if let Some(run_id) = run_id {
        payload["runId"] = serde_json::json!(run_id);
    }
    payload
}

struct AppReporter {
    app: AppHandle,
    cancel: Arc<AtomicBool>,
    run_id: Option<i64>,
    batcher: Option<Arc<db_batch::FileBatcher>>,
}

impl Reporter for AppReporter {
    fn progress(&self, p: &Progress) {
        let mut progress = serde_json::to_value(p).unwrap();
        if let Some(run_id) = self.run_id {
            progress["runId"] = serde_json::json!(run_id);
        }
        self.app.emit("scrape-progress", progress).ok();
    }

    fn subjects(&self, done: usize, total: usize) {
        self.app
            .emit(
                "scrape-subjects",
                subjects_payload(done, total, self.run_id),
            )
            .ok();
    }

    fn file_start(&self, f: &FileStart) {
        self.app.emit("scrape-file-start", f).ok();
    }

    fn file(&self, f: &FileEvent) {
        elog!(
            "[oculus] {} {} ({} bytes)",
            f.action,
            f.relative_path,
            f.size_bytes
        );
        if let Some(batcher) = &self.batcher {
            batcher.push_file(f.clone());
        } else {
            self.app.emit("scrape-file", f).ok();
        }
    }

    fn file_failed(&self, f: &FileFailed) {
        elog!("[oculus] download failed: {}: {}", f.relative_path, f.error);
        self.app.emit("scrape-file-failed", f).ok();
    }

    fn log(&self, level: &str, course: &str, message: &str) {
        self.app
            .emit(
                "scrape-log",
                serde_json::json!({ "level": level, "course": course, "message": message }),
            )
            .ok();
    }

    fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }

    fn canvas_expired(&self, message: &str) {
        self.app.emit("canvas-auth-expired", message).ok();
    }

    fn flush(&self) {
        if let Some(batcher) = &self.batcher {
            batcher.flush();
        }
    }

    fn queue_parse(&self, data_dir: std::path::PathBuf, rel: String, subject_id: i64) {
        if let Some(batcher) = &self.batcher {
            batcher.queue_parse(data_dir, rel, subject_id);
        } else {
            crate::sync::phases::output::spawn_parse(data_dir, rel, subject_id);
        }
    }
}

/// Parse one already-downloaded PDF (a no-op if already parsed), or convert a
/// spreadsheet to its text again. Fire-and-forget: progress arrives as
/// `parse-status` events. A refusal is also an `error` status, or a sweep
/// would re-kick the row unseen.
#[tauri::command]
pub fn parse_file(
    subject_id: i64,
    subject_code: String,
    relative_path: String,
) -> Result<(), String> {
    let data_dir = crate::library::paths::data_dir();
    let refuse = |detail: String| {
        // `Io`, as `sync::run_parse` reports the same checks.
        let error = crate::parse::ParseError::Io(detail.clone());
        crate::parse::events::failed(&relative_path, subject_id, &error);
        detail
    };
    // Its text and records are written beside it, so a path must stay in
    // the library by its spelling (`..` is `Outside`).
    if !crate::library::layout::in_library(&relative_path)
        || crate::library::layout::zone_of(&relative_path) == crate::library::layout::Zone::Outside
    {
        return Err(refuse(format!("{relative_path} is outside the library")));
    }
    // In the Trash with its Undo open: neither parsed (an Office file's
    // converted PDF is still on disk) nor marked failed, so an Undo finds its
    // row as it was.
    if crate::library::drive::ops::delete::held(&data_dir.join(&relative_path)) {
        return Ok(());
    }
    // A spreadsheet is converted to text in-process, never parsed.
    if crate::library::paths::is_sheet(&relative_path) {
        if !data_dir.join(&relative_path).is_file() {
            return Err(refuse(format!("not on disk: {relative_path}")));
        }
        std::thread::spawn(move || {
            match crate::pages::sheets::index(&data_dir, &relative_path, subject_id) {
                Ok(pages) => {
                    elog!("[oculus] parse_file {relative_path}: {pages} sheet(s) as text")
                }
                Err(e) => elog!("[oculus] parse_file {relative_path}: {e}"),
            }
        });
        return Ok(());
    }
    // For Office files this is the derived sibling PDF, which the parse makes
    // first when only the original is on disk.
    let pdf_rel = crate::library::paths::doc_pdf_rel(&relative_path)
        .ok_or_else(|| refuse(format!("{relative_path}: not a parseable file")))?;
    if !data_dir.join(&pdf_rel).is_file()
        && !crate::sync::doc_pdf::needs_conversion(&data_dir, &relative_path)
    {
        return Err(refuse(format!("not on disk: {pdf_rel}")));
    }
    // Unused, but the frontend sends it.
    let _ = subject_code;
    std::thread::spawn(move || {
        match crate::sync::parse_pdf(&data_dir, &relative_path, subject_id) {
            Ok(summary) => elog!("[oculus] parse_file {relative_path}: {summary}"),
            Err(e) => elog!("[oculus] parse_file {relative_path}: {e}"),
        }
    });
    Ok(())
}

/// Skip one file's parse, or lift the skip. A skip marks the PDF in
/// `parse::Skips`, which ends any parse of it in flight without writing
/// artifacts, and reports `skipped` at once whether or not one was running.
/// Lifting it emits nothing; the frontend then calls `parse_file`.
#[tauri::command]
pub fn parse_skip(relative_path: String, subject_id: i64, skip: bool) -> Result<(), String> {
    let key = crate::sync::parse_key(&crate::library::paths::data_dir(), &relative_path);
    if skip {
        crate::parse::Skips::shared().mark(&key);
        crate::parse::events::skipped(&relative_path, subject_id);
    } else {
        crate::parse::Skips::shared().clear(&key);
    }
    Ok(())
}

/// Move one waiting parse to the front of the queue. Parses take turns at the
/// cloud batcher and the local server's gate; this ranks the file behind any
/// already pushed (`parse::Priority`) and ahead of everything else. A parse
/// already running is not interrupted, and a file with no parse waiting is
/// unaffected: the rank is dropped when its parse next ends.
#[tauri::command]
pub fn parse_prioritise(relative_path: String) -> Result<(), String> {
    let key = crate::sync::parse_key(&crate::library::paths::data_dir(), &relative_path);
    crate::parse::Priority::shared().prioritise(&key);
    elog!("[oculus] parse prioritised: {relative_path}");
    Ok(())
}

/// Set or clear the single auto-priority slot for the file the student
/// currently has open. Sorts behind explicit `parse_prioritise` presses and
/// ahead of unprioritised parses.
#[tauri::command]
pub fn parse_set_viewed(relative_path: Option<String>) -> Result<(), String> {
    let key = relative_path
        .as_deref()
        .map(|rel| crate::sync::parse_key(&crate::library::paths::data_dir(), rel));
    crate::parse::Priority::shared().set_viewed(key.as_deref());
    Ok(())
}

/// Await the same native work for a confirmed job card, so its durable result
/// reflects completion rather than the point at which a worker was spawned.
pub async fn confirmed<F, Fut>(
    app: AppHandle,
    targets: Vec<Subject>,
    lectures: bool,
    on_started: F,
) -> Result<(), String>
where
    F: FnOnce(i64) -> Fut,
    Fut: std::future::Future<Output = Result<(), String>>,
{
    let _claim = ScrapeClaim::take()?;
    let pool = crate::db::store::open_pool().await?;
    let codes: Vec<String> = targets.iter().map(|s| s.code.clone()).collect();
    let run_id = crate::db::store::start_run(&pool, &codes).await?;
    if let Err(error) = on_started(run_id).await {
        crate::db::store::finish_run(&pool, run_id, "failed", 0, Some(&error)).await?;
        return Err(error);
    }
    if lectures {
        let outcome = async {
        for (done, target) in targets.iter().enumerate() {
            app.emit("scrape-progress", serde_json::json!({"course":target.code,"phase":"lectures","done":done,"total":targets.len(),"runId":run_id})).ok();
            use tauri::Manager;
            crate::sources::echo360::cache::sync_lectures(
                app.state::<crate::sources::echo360::cache::Echo360Cache>().inner(),
                target.id,
                crate::sources::echo360::cache::Transcripts::Fetch { run_id: Some(run_id) },
                crate::sources::echo360::cache::report(&app, target.id),
            )
            .await?;
            app.emit("lectures-changed", ()).ok();
        }
        Ok(())
        }.await;
        crate::db::store::finish_run(
            &pool,
            run_id,
            if outcome.is_ok() {
                "completed"
            } else {
                "failed"
            },
            if outcome.is_ok() { targets.len() } else { 0 },
            outcome.as_ref().err().map(String::as_str),
        )
        .await?;
        return outcome;
    }
    use tauri::Manager;
    let flag = Arc::clone(&app.state::<ScrapeCancel>().0);
    flag.store(false, Ordering::SeqCst);
    app.emit("scrape-started",serde_json::json!({"runId":run_id,"subjects":targets.iter().map(|s|serde_json::json!({"id":s.id,"code":s.code})).collect::<Vec<_>>()})).ok();
    let completion = app.clone();
    let outcome = crate::runtime::blocking::run(move || {
        let data_dir = crate::library::paths::data_dir();
        let batcher = db_batch::FileBatcher::start(app.clone(), &data_dir, Some(run_id));
        let reporter = AppReporter {
            app: app.clone(),
            cancel: flag.clone(),
            run_id: Some(run_id),
            batcher: Some(Arc::clone(&batcher)),
        };
        let engine = Engine::new(&data_dir, Box::new(reporter));
        engine.canvas.check_keyd().map_err(|e| e.to_string())?;
        let count = engine.scrape(&targets);
        batcher.finish();
        crate::sync::trace::finish();
        let cancelled = flag.load(Ordering::SeqCst);
        app.emit(
            "scrape-complete",
            serde_json::json!({"count":count,"cancelled":cancelled}),
        )
        .ok();
        if cancelled {
            return Err("Sync cancelled".into());
        }
        if let Some(error) = engine.canvas.expired() {
            return Err(error.to_string());
        }
        if count != targets.len() {
            return Err(format!("Synced {count} of {} subjects", targets.len()));
        }
        Ok(())
    })
    .await;
    if let Err(error) = &outcome {
        completion.emit("scrape-error", error).ok();
        crate::db::store::finish_run(&pool, run_id, "failed", 0, Some(error)).await?;
    } else {
        crate::db::store::finish_run(&pool, run_id, "completed", codes.len(), None).await?;
    }
    outcome
}

#[cfg(test)]
mod claim_tests {
    use super::*;

    #[test]
    fn the_subject_count_event_carries_its_run_when_a_job_owns_it() {
        assert_eq!(
            subjects_payload(1, 4, None),
            serde_json::json!({ "done": 1, "total": 4 })
        );
        assert_eq!(
            subjects_payload(4, 4, Some(9)),
            serde_json::json!({ "done": 4, "total": 4, "runId": 9 })
        );
    }

    #[test]
    fn one_sync_owns_the_cancel_flag_until_it_finishes() {
        let first = ScrapeClaim::take().unwrap();
        assert!(ScrapeClaim::take().is_err());
        drop(first);
        assert!(ScrapeClaim::take().is_ok());
    }
}
