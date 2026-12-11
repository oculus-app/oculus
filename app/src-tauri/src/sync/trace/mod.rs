//! Sync tracer and body recorder, enabled by `OCULUS_SYNC_TRACE=<dir>` (and
//! `OCULUS_SYNC_RECORD=1` to persist response/request bodies under `<dir>/bodies/`).
//!
//! When unset, every entry point reads a `OnceLock<Option<Arc<Trace>>>` and returns
//! immediately with no allocations or syscalls.

mod event;
mod record;

#[cfg(test)]
mod tests;

use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::Instant;

use serde::Serialize;

use event::{
    filter_headers, ms, sanitize_url, thread_id, EndEvent, ReqEvent, SpanEvent, StartEvent,
};
use record::save_body;

pub use event::ms as duration_ms;
pub use record::StreamMeta;

static GLOBAL: OnceLock<Option<Arc<Trace>>> = OnceLock::new();

#[cfg(any(test, feature = "test-support"))]
std::thread_local! {
    static OVERRIDE: std::cell::RefCell<Option<Arc<Trace>>> = const { std::cell::RefCell::new(None) };
}

fn init_from_env() -> Option<Arc<Trace>> {
    let dir = std::env::var_os("OCULUS_SYNC_TRACE").filter(|v| !v.is_empty())?;
    let record = std::env::var("OCULUS_SYNC_RECORD").as_deref() == Ok("1");
    Trace::open(Path::new(&dir), record).ok()
}

/// The active trace, if enabled. Cheap when off (a single `OnceLock` read in production).
pub fn active() -> Option<Arc<Trace>> {
    #[cfg(any(test, feature = "test-support"))]
    if let Some(t) = OVERRIDE.with(|slot| slot.borrow().clone()) {
        return Some(t);
    }
    GLOBAL.get_or_init(init_from_env).as_ref().map(Arc::clone)
}

/// Whether tracing is active on this thread / process.
pub fn is_enabled() -> bool {
    #[cfg(any(test, feature = "test-support"))]
    if OVERRIDE.with(|slot| slot.borrow().is_some()) {
        return true;
    }
    GLOBAL.get_or_init(init_from_env).is_some()
}

/// Bind `trace` as this thread's active trace for the guard's lifetime.
/// In production `GLOBAL` is already shared across threads; in tests
/// `Trace::to` uses a thread-local override, so worker threads inherit it here.
pub(crate) fn bind_thread(trace: Option<Arc<Trace>>) -> ThreadTraceGuard {
    #[cfg(any(test, feature = "test-support"))]
    {
        let prev = OVERRIDE.with(|slot| std::mem::replace(&mut *slot.borrow_mut(), trace));
        ThreadTraceGuard { prev }
    }
    #[cfg(not(any(test, feature = "test-support")))]
    {
        let _ = trace;
        ThreadTraceGuard {}
    }
}

pub(crate) struct ThreadTraceGuard {
    #[cfg(any(test, feature = "test-support"))]
    prev: Option<Arc<Trace>>,
}

impl Drop for ThreadTraceGuard {
    fn drop(&mut self) {
        #[cfg(any(test, feature = "test-support"))]
        {
            let prev = self.prev.take();
            OVERRIDE.with(|slot| {
                *slot.borrow_mut() = prev;
            });
        }
    }
}

/// Write the closing `end` event and flush the trace buffer, if tracing is active.
pub fn finish() {
    if let Some(trace) = active() {
        trace.finish();
    }
}

/// RAII guard that calls [`finish`] when dropped, ensuring `end` is written even on early exit.
pub struct FinishGuard;

impl Drop for FinishGuard {
    fn drop(&mut self) {
        finish();
    }
}

pub fn finish_on_drop() -> FinishGuard {
    let _ = is_enabled();
    FinishGuard
}

/// Record a timed span; the `span` event is emitted when the returned guard is dropped.
pub fn span(name: &'static str, course: &str, label: &str) -> SpanGuard {
    let Some(trace) = active() else {
        return SpanGuard(None);
    };
    let start_ms = trace.now_ms();
    SpanGuard(Some(ActiveSpan {
        trace,
        started: Instant::now(),
        start_ms,
        name,
        course: course.to_string(),
        label: label.to_string(),
    }))
}

pub struct SpanGuard(Option<ActiveSpan>);

impl SpanGuard {
    /// End the span without recording it, for one too short to be worth a line.
    pub fn discard(mut self) {
        self.0 = None;
    }
}

struct ActiveSpan {
    trace: Arc<Trace>,
    started: Instant,
    start_ms: f64,
    name: &'static str,
    course: String,
    label: String,
}

impl Drop for SpanGuard {
    fn drop(&mut self) {
        let Some(s) = self.0.take() else {
            return;
        };
        let event = SpanEvent {
            kind: "span",
            t: s.start_ms,
            dur_ms: ms(s.started.elapsed()),
            name: s.name,
            course: &s.course,
            label: &s.label,
            thread: thread_id(),
        };
        s.trace.emit(&event);
    }
}

/// Details of one completed (buffered or failed) HTTP attempt.
pub struct ReqRecord<'a> {
    pub route: &'static str,
    pub method: &'a str,
    pub url: &'a str,
    pub start_ms: f64,
    pub ttfb_ms: Option<f64>,
    pub total_ms: f64,
    pub status: Option<u16>,
    pub headers: &'a [(String, String)],
    pub body: Option<&'a [u8]>,
    pub req_body: Option<&'a [u8]>,
    pub attempt: u32,
    pub error: Option<&'a str>,
}

/// Thread-safe trace writer appending newline-delimited JSON to `<dir>/trace.ndjson`.
pub struct Trace {
    started: Instant,
    bodies_dir: PathBuf,
    record: bool,
    seq: AtomicU64,
    writer: Mutex<WriterState>,
}

struct WriterState {
    buf: BufWriter<File>,
    ended: bool,
}

impl Trace {
    fn open(dir: &Path, record: bool) -> std::io::Result<Arc<Self>> {
        fs::create_dir_all(dir)?;
        let bodies_dir = dir.join("bodies");
        if record {
            fs::create_dir_all(&bodies_dir)?;
        }
        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("trace.ndjson"))?;
        let trace = Arc::new(Trace {
            started: Instant::now(),
            bodies_dir,
            record,
            seq: AtomicU64::new(0),
            writer: Mutex::new(WriterState {
                buf: BufWriter::new(file),
                ended: false,
            }),
        });
        let wall = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        trace.emit(&StartEvent {
            kind: "start",
            wall: &wall,
            version: 1,
            record,
        });
        Ok(trace)
    }

    /// Install an isolated thread-local trace for tests; dropping the guard writes `end` and
    /// restores the previous override so parallel tests never race.
    #[cfg(any(test, feature = "test-support"))]
    pub fn to(dir: &Path, record: bool) -> TraceGuard {
        let trace = Self::open(dir, record).expect("open test trace");
        let prev = OVERRIDE.with(|slot| slot.borrow_mut().replace(Arc::clone(&trace)));
        TraceGuard { trace, prev }
    }

    pub fn now_ms(&self) -> f64 {
        ms(self.started.elapsed())
    }

    pub fn record_req(&self, req: ReqRecord<'_>) {
        let bytes = req.body.map_or(0, |b| b.len() as u64);
        // The Ed sign-in's bodies are the login token and the session token it buys.
        let record = self.record && req.route != "ed-direct";
        let body = if record {
            req.body
                .and_then(|b| save_body(&self.bodies_dir, &self.seq, b))
        } else {
            None
        };
        let is_non_get = !req.method.eq_ignore_ascii_case("GET");
        let (req_bytes, req_body) = if is_non_get {
            let slice = req.req_body.unwrap_or(&[]);
            let saved = if record {
                save_body(&self.bodies_dir, &self.seq, slice)
            } else {
                None
            };
            (Some(slice.len() as u64), saved)
        } else {
            (None, None)
        };

        let event = ReqEvent {
            kind: "req",
            t: req.start_ms,
            route: req.route,
            method: req.method,
            url: sanitize_url(req.url),
            status: req.status,
            ttfb_ms: req.ttfb_ms,
            total_ms: req.total_ms,
            bytes,
            attempt: req.attempt,
            headers: filter_headers(req.headers),
            body,
            error: req.error.map(str::to_string),
            thread: thread_id(),
            req_bytes,
            req_body,
        };
        self.emit(&event);
    }

    pub fn wrap_stream(
        self: &Arc<Self>,
        reader: Box<dyn Read + Send>,
        meta: StreamMeta,
    ) -> Box<dyn Read + Send> {
        Box::new(record::TracedReader::new(reader, Arc::clone(self), meta))
    }

    pub fn finish(&self) {
        let t = self.now_ms();
        let line = serde_json::to_string(&EndEvent { kind: "end", t }).ok();
        let mut state = self.writer.lock().unwrap_or_else(PoisonError::into_inner);
        if !state.ended {
            if let Some(line) = line {
                let _ = writeln!(state.buf, "{line}");
            }
            state.ended = true;
        }
        let _ = state.buf.flush();
    }

    fn emit<T: Serialize>(&self, event: &T) {
        let Ok(line) = serde_json::to_string(event) else {
            return;
        };
        let mut state = self.writer.lock().unwrap_or_else(PoisonError::into_inner);
        let _ = writeln!(state.buf, "{line}");
    }
}

impl Drop for Trace {
    fn drop(&mut self) {
        self.finish();
    }
}

/// Scoped thread-local trace override for tests; finishes and flushes on drop.
#[cfg(any(test, feature = "test-support"))]
pub struct TraceGuard {
    trace: Arc<Trace>,
    prev: Option<Arc<Trace>>,
}

#[cfg(any(test, feature = "test-support"))]
impl TraceGuard {
    pub fn finish(self) {
        drop(self);
    }
}

#[cfg(any(test, feature = "test-support"))]
impl Drop for TraceGuard {
    fn drop(&mut self) {
        self.trace.finish();
        let prev = self.prev.take();
        OVERRIDE.with(|slot| {
            *slot.borrow_mut() = prev;
        });
    }
}
