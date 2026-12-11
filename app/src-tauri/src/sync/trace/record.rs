//! Body recording (SHA-256 deduplicated, atomic write-and-rename) and streamed reader wrapper.

use std::fs::{self, File};
use std::io::{self, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Instant;

use sha2::{Digest, Sha256};

use super::event::{filter_headers, ms, sanitize_url, thread_id, ReqEvent};
use super::Trace;

/// Write `bytes` to `<bodies_dir>/<sha256>.bin` via a temp file + rename, deduplicating by hash.
pub(super) fn save_body(bodies_dir: &Path, seq: &AtomicU64, bytes: &[u8]) -> Option<String> {
    let hash = hex_sha256(bytes);
    let rel = format!("bodies/{hash}.bin");
    let target = bodies_dir.join(format!("{hash}.bin"));
    if target.exists() {
        return Some(rel);
    }
    let tmp = temp_path(bodies_dir, seq);
    let write_ok = fs::write(&tmp, bytes).is_ok();
    if !write_ok {
        let _ = fs::remove_file(&tmp);
        return None;
    }
    if fs::rename(&tmp, &target).is_err() {
        let _ = fs::remove_file(&tmp);
        if !target.exists() {
            return None;
        }
    }
    Some(rel)
}

fn temp_path(bodies_dir: &Path, seq: &AtomicU64) -> PathBuf {
    let n = seq.fetch_add(1, Ordering::Relaxed);
    bodies_dir.join(format!(".tmp-{}-{n}.part", std::process::id()))
}

fn hex_digest(digest: &[u8]) -> String {
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn hex_sha256(bytes: &[u8]) -> String {
    hex_digest(&Sha256::digest(bytes))
}

/// Metadata captured when a streamed response's status and headers arrive.
pub struct StreamMeta {
    pub route: &'static str,
    pub method: String,
    pub url: String,
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub attempt: u32,
    pub started: Instant,
    pub start_ms: f64,
    pub ttfb_ms: f64,
    pub initial_bytes: Vec<u8>,
}

/// Wraps a streamed response body, teeing to a temp file when recording and emitting the
/// `req` event on EOF or drop.
pub struct TracedReader {
    inner: Box<dyn Read + Send>,
    trace: Arc<Trace>,
    meta: Option<StreamMeta>,
    bytes: u64,
    error: Option<String>,
    recorder: Option<StreamRecorder>,
}

struct StreamRecorder {
    tmp_path: PathBuf,
    writer: BufWriter<File>,
    hasher: Sha256,
    failed: bool,
}

impl TracedReader {
    pub(super) fn new(
        inner: Box<dyn Read + Send>,
        trace: Arc<Trace>,
        mut meta: StreamMeta,
    ) -> Self {
        let initial = std::mem::take(&mut meta.initial_bytes);
        let mut bytes = 0u64;
        let mut recorder = if trace.record {
            let tmp_path = temp_path(&trace.bodies_dir, &trace.seq);
            File::create(&tmp_path).ok().map(|f| StreamRecorder {
                tmp_path,
                writer: BufWriter::new(f),
                hasher: Sha256::new(),
                failed: false,
            })
        } else {
            None
        };
        if !initial.is_empty() {
            bytes += initial.len() as u64;
            if let Some(rec) = &mut recorder {
                rec.hasher.update(&initial);
                if rec.writer.write_all(&initial).is_err() {
                    rec.failed = true;
                }
            }
        }
        TracedReader {
            inner,
            trace,
            meta: Some(meta),
            bytes,
            error: None,
            recorder,
        }
    }

    fn finish(&mut self) {
        let Some(meta) = self.meta.take() else {
            return;
        };
        let total_ms = ms(meta.started.elapsed());
        let body = self.recorder.take().and_then(|mut rec| {
            let flushed = !rec.failed && rec.writer.flush().is_ok();
            drop(rec.writer);
            if !flushed {
                let _ = fs::remove_file(&rec.tmp_path);
                return None;
            }
            let hash = hex_digest(&rec.hasher.finalize());
            let rel = format!("bodies/{hash}.bin");
            let target = self.trace.bodies_dir.join(format!("{hash}.bin"));
            if target.exists() {
                let _ = fs::remove_file(&rec.tmp_path);
                return Some(rel);
            }
            if fs::rename(&rec.tmp_path, &target).is_err() {
                let _ = fs::remove_file(&rec.tmp_path);
                if !target.exists() {
                    return None;
                }
            }
            Some(rel)
        });

        let event = ReqEvent {
            kind: "req",
            t: meta.start_ms,
            route: meta.route,
            method: &meta.method,
            url: sanitize_url(&meta.url),
            status: Some(meta.status),
            ttfb_ms: Some(meta.ttfb_ms),
            total_ms,
            bytes: self.bytes,
            attempt: meta.attempt,
            headers: filter_headers(&meta.headers),
            body,
            error: self.error.take(),
            thread: thread_id(),
            req_bytes: None,
            req_body: None,
        };
        self.trace.emit(&event);
    }
}

impl Read for TracedReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self.inner.read(buf) {
            Ok(0) => {
                self.finish();
                Ok(0)
            }
            Ok(n) => {
                self.bytes += n as u64;
                if let Some(rec) = &mut self.recorder {
                    if !rec.failed {
                        rec.hasher.update(&buf[..n]);
                        if rec.writer.write_all(&buf[..n]).is_err() {
                            rec.failed = true;
                        }
                    }
                }
                Ok(n)
            }
            Err(e) => {
                if !matches!(
                    e.kind(),
                    io::ErrorKind::Interrupted | io::ErrorKind::WouldBlock
                ) {
                    self.error = Some(e.to_string());
                }
                Err(e)
            }
        }
    }
}

impl Drop for TracedReader {
    fn drop(&mut self) {
        self.finish();
    }
}
