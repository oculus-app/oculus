//! Phase: the subject's Ed course — its Discussion board and its Lessons.

use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;

use serde_json::Value;

use crate::library::layout::{self, SyncedKind};
use crate::library::paths;
use crate::sources::ed::{self, Board};
use crate::sync::render::slug;
use crate::sync::{trace, Engine, FileEvent, Progress, SourceDates, Subject};

impl Engine {
    /// Resolve the subject's Ed course once (session minting:
    /// `Ed::resolve_course`), then mirror whichever of threads and lessons the
    /// options ask for. A course with no Ed tool is skipped; a failure in one
    /// half is a warning and never costs the other. It runs beside the Canvas
    /// phases, so it stops as they do: on a cancel or a dead Canvas session.
    pub(in crate::sync) fn scrape_ed(&self, c: &Subject) {
        let course_id = match self.ed.resolve_course(&self.canvas, c.id, &c.code) {
            Ok(Some(id)) => id,
            Ok(None) => return,
            Err(_) if self.stopped() => return,
            Err(e) => {
                self.reporter.log("info", &c.code, &format!("ed: {e}"));
                return;
            }
        };
        // Lessons first: a few dozen requests, where the board reads every
        // changed thread and is the half that meets Ed's rate limit.
        if self.options.ed_lessons {
            let _s = crate::sync::trace::span("phase", &c.code, "ed_lessons");
            match self.scrape_ed_lessons(c, course_id) {
                Err(e) if !self.stopped() => {
                    self.reporter
                        .log("warning", &c.code, &format!("ed lessons: {e}"))
                }
                _ => {}
            }
        }
        if self.options.ed && !self.stopped() {
            let _s = crate::sync::trace::span("phase", &c.code, "ed_threads");
            match self.scrape_ed_threads(c, course_id) {
                Err(e) if !self.stopped() => {
                    self.reporter.log("warning", &c.code, &format!("ed: {e}"))
                }
                _ => {}
            }
        }
    }

    /// The board into `Course/Discussion/*.md`, one thread per file, each with its page in
    /// Ed as the file's source. A thread whose file is current (`kept`) is
    /// left as it is. Details come from a few workers that only fetch; this
    /// thread writes each file, in the listing's order, once its detail is in.
    pub(super) fn scrape_ed_threads(&self, c: &Subject, course_id: i64) -> Result<(), String> {
        let list = self.ed.threads(course_id)?;
        let threads = &list.threads;
        let region = self.ed.region();
        let categories = self.ed.discussion_categories(course_id);
        let board = Board {
            region: region.as_deref(),
            course_id,
            categories: &categories,
            me: self.ed.me(),
        };
        let paths: Vec<String> = threads.iter().map(thread_path).collect();
        let versions: Vec<Option<String>> = threads
            .iter()
            .map(|t| ed::thread_version(t, &board))
            .collect();
        let kept: Vec<Option<u64>> = (0..threads.len())
            .map(|i| self.kept_thread(c, &threads[i], &paths[i], versions[i].as_deref()))
            .collect();
        // A thread with no replies is all in the listing; only the rest cost
        // a request.
        let mut alone: Vec<Option<Value>> = threads
            .iter()
            .zip(&kept)
            .map(|(t, kept)| match kept {
                Some(_) => None,
                None => ed::detail_from_listing(t, &list.users),
            })
            .collect();
        let wanted: Vec<usize> = (0..threads.len())
            .filter(|&i| kept[i].is_none() && alone[i].is_none())
            .collect();
        let ed = &self.ed;
        let next = AtomicUsize::new(0);

        std::thread::scope(|s| {
            let (tx, rx) = mpsc::channel();
            for _ in 0..DETAIL_WORKERS.min(wanted.len()) {
                let (tx, next, wanted) = (tx.clone(), &next, &wanted);
                let tracing = trace::active();
                s.spawn(move || {
                    let _trace = trace::bind_thread(tracing);
                    while !self.stopped() {
                        let Some(&i) = wanted.get(next.fetch_add(1, Ordering::Relaxed)) else {
                            break;
                        };
                        if tx.send((i, ed.thread_detail(&threads[i]))).is_err() {
                            break;
                        }
                    }
                });
            }
            drop(tx);
            let mut fetched = HashMap::new();

            for (i, t) in threads.iter().enumerate() {
                if self.stopped() {
                    break;
                }
                let title = t["title"].as_str().unwrap_or("Thread");
                self.reporter.progress(&Progress {
                    done: i + 1,
                    total: threads.len(),
                    course: c.code.clone(),
                    phase: "ed".into(),
                    label: title.to_string(),
                });

                let path = &paths[i];
                let url = board
                    .region
                    .zip(t["id"].as_i64())
                    .map(|(region, id)| ed::thread_url(region, course_id, id));
                if let Some(size) = kept[i] {
                    self.reporter.file(&FileEvent {
                        subject_id: c.id,
                        code: c.code.clone(),
                        relative_path: paths::course_rel_path(&c.code, path).unwrap_or_default(),
                        size_bytes: size,
                        category: layout::category_of(path).to_string(),
                        canvas_id: None,
                        source_url: url,
                        // The listing has no replies: the row keeps its known date.
                        source_dates: SourceDates::thread(t, &Value::Null),
                        action: "unchanged",
                    });
                    continue;
                }
                let detail = match alone[i].take() {
                    Some(detail) => Ok(detail),
                    None => receive(i, &rx, &mut fetched),
                };
                match detail {
                    Ok(detail) => {
                        let md = ed::thread_md(t, &detail, &board);
                        self.write_from(
                            c,
                            path,
                            md.as_bytes(),
                            None,
                            url,
                            SourceDates::thread(t, &detail),
                        )?;
                        if let (Some(id), Some(version)) = (t["id"].as_i64(), &versions[i]) {
                            self.manifest()
                                .insert(thread_key(id), (version.clone(), md.len() as u64));
                        }
                    }
                    Err(_) if self.stopped() => break,
                    Err(e) => {
                        self.reporter
                            .log("warning", &c.code, &format!("ed thread {title}: {e}"))
                    }
                }
            }
            Ok(())
        })
    }
}

impl Engine {
    /// The size of a thread's file when it is current: the manifest holds
    /// the listing's version under `ed-thread-<id>` and the file is on disk.
    fn kept_thread(
        &self,
        c: &Subject,
        listing: &Value,
        path: &str,
        version: Option<&str>,
    ) -> Option<u64> {
        let (id, version) = (listing["id"].as_i64()?, version?);
        let known = self
            .manifest()
            .get(&thread_key(id))
            .is_some_and(|(seen, _)| seen == version);
        if !known {
            return None;
        }
        let rel = paths::course_rel_path(&c.code, path)?;
        std::fs::metadata(self.data_dir.join(rel))
            .ok()
            .filter(|m| m.is_file())
            .map(|m| m.len())
    }
}

/// `Course/Discussion/NNNN-<slug>.md`: Ed's per-course thread number is
/// stable across syncs.
fn thread_path(listing: &Value) -> String {
    let title = listing["title"].as_str().unwrap_or("Thread");
    let number = listing["number"].as_i64().unwrap_or(0);
    layout::synced(
        SyncedKind::Discussion,
        &format!("{number:04}-{}.md", slug(title)),
    )
}

/// A thread's entry in `file-manifest.json`.
fn thread_key(id: i64) -> String {
    format!("ed-thread-{id}")
}

/// Thread details fetched at once: the Ed pacer's in-flight cap, so the first
/// burst is not spent one round trip at a time.
const DETAIL_WORKERS: usize = ed::MAX_IN_FLIGHT;

/// One worker's answer for thread `i`, holding answers that came early.
fn receive(
    i: usize,
    rx: &mpsc::Receiver<(usize, Detail)>,
    fetched: &mut HashMap<usize, Detail>,
) -> Detail {
    loop {
        if let Some(detail) = fetched.remove(&i) {
            return detail;
        }
        // The workers stop early only when the run stops.
        let Ok((j, detail)) = rx.recv() else {
            return Err("cancelled".to_string());
        };
        fetched.insert(j, detail);
    }
}

type Detail = Result<Value, String>;
