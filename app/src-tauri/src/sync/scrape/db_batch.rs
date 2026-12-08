//! Batched SQLite file-row commits for an app sync run.
//!
//! Collects [`FileEvent`]s and deferred PDF parse triggers on one background
//! writer thread with a single `SqlitePool`, flushing every [`BATCH_MAX_FILES`]
//! events, every [`BATCH_FLUSH_WINDOW`], or on an explicit [`FileBatcher::flush`].
//! Each flush commits one SQLite transaction (`db::store::upsert_files_batch`),
//! emits `scrape-files-batch` to the frontend, and then spawns the batch's
//! queued parses so every `files` row exists before `parse-status` or
//! `record_pages` can run.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter};

use crate::sync::phases::output::spawn_parse;
use crate::sync::FileEvent;

/// Maximum events gathered into one SQLite transaction before flushing early.
pub const BATCH_MAX_FILES: usize = 32;
/// Maximum time a non-empty batch waits before flushing.
pub const BATCH_FLUSH_WINDOW: Duration = Duration::from_millis(150);

/// Wire payload for `scrape-files-batch`: every event already committed to
/// SQLite, plus deleted `relative_path -> file_id` rows for snapshot cleanup.
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScrapeFilesBatch<'a> {
    pub events: &'a [FileEvent],
    pub removed_ids: BTreeMap<String, i64>,
}

struct PendingParse {
    data_dir: PathBuf,
    rel: String,
    subject_id: i64,
}

#[derive(Default)]
struct State {
    events: Vec<FileEvent>,
    parses: Vec<PendingParse>,
    first_at: Option<Instant>,
    /// Incremented by `flush()` so callers wait only for work queued before it.
    flush_requested: u64,
    flush_completed: u64,
    closed: bool,
}

struct Shared {
    state: Mutex<State>,
    wake: Condvar,
    flushed: Condvar,
}

impl Shared {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Sink that emits a committed batch and launches its deferred parses.
type EmitFn = Arc<dyn Fn(&[FileEvent], BTreeMap<String, i64>) + Send + Sync>;
type ParseFn = Arc<dyn Fn(PathBuf, String, i64) + Send + Sync>;

/// Run-scoped batch writer shared by `AppReporter` and the run's finish path.
pub(crate) struct FileBatcher {
    shared: Arc<Shared>,
    handle: Mutex<Option<std::thread::JoinHandle<()>>>,
}

impl FileBatcher {
    /// Start a batch writer for an app sync run against `data_dir`.
    pub(crate) fn start(app: AppHandle, data_dir: &Path, run_id: Option<i64>) -> Arc<Self> {
        let emit: EmitFn = Arc::new(move |events, removed_ids| {
            app.emit(
                "scrape-files-batch",
                ScrapeFilesBatch {
                    events,
                    removed_ids,
                },
            )
            .ok();
        });
        let parse: ParseFn = Arc::new(spawn_parse);
        Self::start_with(data_dir.to_path_buf(), run_id, emit, parse)
    }

    pub(crate) fn start_with(
        data_dir: PathBuf,
        run_id: Option<i64>,
        emit: EmitFn,
        parse: ParseFn,
    ) -> Arc<Self> {
        let shared = Arc::new(Shared {
            state: Mutex::default(),
            wake: Condvar::new(),
            flushed: Condvar::new(),
        });
        let worker_shared = Arc::clone(&shared);
        let spawned = std::thread::Builder::new()
            .name("oculus-db-batch".into())
            .spawn(move || run_writer(worker_shared, data_dir, run_id, emit, parse))
            .ok();
        if spawned.is_none() {
            shared.lock().closed = true;
        }
        Arc::new(Self {
            shared,
            handle: Mutex::new(spawned),
        })
    }

    /// Queue one scraped file event for the next batch commit.
    pub(crate) fn push_file(&self, event: FileEvent) {
        let mut state = self.shared.lock();
        if state.events.is_empty() {
            state.first_at = Some(Instant::now());
        }
        state.events.push(event);
        if state.events.len() >= BATCH_MAX_FILES || state.events.len() == 1 {
            self.shared.wake.notify_all();
        }
    }

    /// Queue a PDF parse to spawn right after its file's batch commits.
    pub(crate) fn queue_parse(&self, data_dir: PathBuf, rel: String, subject_id: i64) {
        let mut state = self.shared.lock();
        state.parses.push(PendingParse {
            data_dir,
            rel,
            subject_id,
        });
        if state.events.is_empty() {
            self.shared.wake.notify_all();
        }
    }

    /// Commit everything queued so far and wait until its event has been emitted.
    pub(crate) fn flush(&self) {
        let mut state = self.shared.lock();
        if state.closed {
            return;
        }
        state.flush_requested += 1;
        let target = state.flush_requested;
        self.shared.wake.notify_all();
        while state.flush_completed < target && !state.closed {
            state = self
                .shared
                .flushed
                .wait(state)
                .unwrap_or_else(PoisonError::into_inner);
        }
    }

    /// Flush remaining events, stop the writer thread, and close its pool.
    pub(crate) fn finish(&self) {
        {
            let mut state = self.shared.lock();
            state.flush_requested += 1;
            state.closed = true;
            self.shared.wake.notify_all();
        }
        if let Some(handle) = self
            .handle
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take()
        {
            let _ = handle.join();
        }
    }
}

fn run_writer(
    shared: Arc<Shared>,
    data_dir: PathBuf,
    run_id: Option<i64>,
    emit: EmitFn,
    parse: ParseFn,
) {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .ok();
    let pool = runtime.as_ref().and_then(|rt| {
        rt.block_on(crate::db::store::open(&data_dir))
            .map_err(|e| elog!("[oculus] db batcher: {e}"))
            .ok()
    });

    loop {
        let (events, parses, flush_target, done) = {
            let mut state = shared.lock();
            loop {
                let due = state
                    .first_at
                    .is_some_and(|at| at.elapsed() >= BATCH_FLUSH_WINDOW);
                let full = state.events.len() >= BATCH_MAX_FILES;
                let flush_wanted = state.flush_requested > state.flush_completed;
                let parses_alone = state.events.is_empty() && !state.parses.is_empty();
                if full || due || flush_wanted || parses_alone || state.closed {
                    let events = std::mem::take(&mut state.events);
                    let parses = std::mem::take(&mut state.parses);
                    state.first_at = None;
                    let target = state.flush_requested;
                    let closed = state.closed;
                    break (events, parses, target, closed);
                }
                match state.first_at {
                    Some(at) => {
                        let wait = BATCH_FLUSH_WINDOW.saturating_sub(at.elapsed());
                        state = shared
                            .wake
                            .wait_timeout(state, wait)
                            .unwrap_or_else(PoisonError::into_inner)
                            .0;
                    }
                    None => {
                        state = shared
                            .wake
                            .wait(state)
                            .unwrap_or_else(PoisonError::into_inner);
                    }
                }
            }
        };

        if !events.is_empty() {
            let removed_ids = match (&runtime, &pool) {
                (Some(rt), Some(pool)) => {
                    match rt.block_on(crate::db::store::upsert_files_batch(pool, run_id, &events)) {
                        Ok(removed) => removed.into_iter().collect(),
                        Err(e) => {
                            elog!("[oculus] db batch commit failed: {e}");
                            BTreeMap::new()
                        }
                    }
                }
                _ => BTreeMap::new(),
            };
            emit(&events, removed_ids);
        }

        for pending in parses {
            parse(pending.data_dir, pending.rel, pending.subject_id);
        }

        let mut state = shared.lock();
        if flush_target > state.flush_completed {
            state.flush_completed = flush_target;
            shared.flushed.notify_all();
        }
        if done && state.events.is_empty() && state.parses.is_empty() {
            break;
        }
    }

    if let (Some(rt), Some(pool)) = (runtime, pool) {
        rt.block_on(pool.close());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

    #[test]
    fn batcher_commits_rows_before_emitting_and_spawning_parses() {
        let scratch = crate::test_support::Scratch::new("db-batch-order");
        let db_file = crate::library::paths::db_path(&scratch);
        std::fs::create_dir_all(db_file.parent().unwrap()).unwrap();

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            let opts = SqliteConnectOptions::new()
                .filename(&db_file)
                .create_if_missing(true);
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(opts)
                .await
                .unwrap();
            for m in crate::db::migrations::all() {
                sqlx::raw_sql(m.sql).execute(&pool).await.unwrap();
            }
            sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'SUBJ', 'Subject')")
                .execute(&pool)
                .await
                .unwrap();
            pool.close().await;
        });

        let log = Arc::new(Mutex::new(Vec::<String>::new()));
        let log_emit = Arc::clone(&log);
        let log_parse = Arc::clone(&log);
        let dir_parse = scratch.to_path_buf();

        let batcher = FileBatcher::start_with(
            scratch.to_path_buf(),
            None,
            Arc::new(move |events, _| {
                log_emit
                    .lock()
                    .unwrap()
                    .push(format!("emit:{}", events.len()));
            }),
            Arc::new(move |_, rel, subject_id| {
                // Verify the DB row already exists when the parse triggers.
                let check_rt = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                    .unwrap();
                let found = check_rt.block_on(async {
                    let pool = crate::db::store::open(&dir_parse).await.unwrap();
                    let id = crate::db::store::file_id(&pool, subject_id, &rel)
                        .await
                        .unwrap();
                    pool.close().await;
                    id
                });
                assert!(found.is_some(), "files row must exist before parse starts");
                log_parse.lock().unwrap().push(format!("parse:{rel}"));
            }),
        );

        let rel = "courses/SUBJ/Course/Files/lec1.pdf";
        batcher.push_file(FileEvent {
            subject_id: 1,
            code: "SUBJ".into(),
            relative_path: rel.into(),
            size_bytes: 512,
            category: "file".into(),
            canvas_id: Some(7),
            source_url: None,
            source_dates: Default::default(),
            action: "new",
        });
        batcher.queue_parse(scratch.to_path_buf(), rel.into(), 1);
        batcher.finish();

        assert_eq!(
            *log.lock().unwrap(),
            vec!["emit:1".to_string(), format!("parse:{rel}")]
        );
    }
}
