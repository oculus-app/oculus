//! A course's documents (home, syllabus, announcements, tasks, pages and
//! module TOCs) are written as soon as the downloads they show have landed
//! (a TOC's file lines and a body's images), without blocking unrelated paths
//! behind a slow download. Two documents at the same path strictly keep
//! last-writer order.

use std::collections::{HashSet, VecDeque};

use crate::sync::downloads::Pending;
use crate::sync::phases::Body;
use crate::sync::render::file_toc_line;
use crate::sync::{CourseCtx, Engine, SourceDates, Subject};

#[derive(Debug)]
pub(in crate::sync) enum Part {
    Text(String),
    /// A converted Canvas body.
    Body(Body),
    /// A module TOC's line for a file item, linked relative to `toc`.
    File {
        toc: String,
        indent: String,
        title: String,
        fetched: Pending,
    },
}

/// One document for the course's write queue.
#[derive(Debug)]
pub(in crate::sync) struct Doc {
    pub(in crate::sync) path: String,
    pub(in crate::sync) parts: Vec<Part>,
    pub(in crate::sync) source_url: Option<String>,
    pub(in crate::sync) dates: SourceDates,
    /// A failed write is logged as a warning under this label; without one
    /// it ends the course.
    pub(in crate::sync) warn: Option<String>,
}

impl Doc {
    pub(in crate::sync) fn new(path: &str, parts: Vec<Part>) -> Self {
        Doc {
            path: path.to_string(),
            parts,
            source_url: None,
            dates: SourceDates::default(),
            warn: None,
        }
    }

    fn settled(&self) -> bool {
        self.parts.iter().all(|part| match part {
            Part::Text(_) => true,
            Part::Body(body) => body.settled(),
            Part::File { fetched, .. } => fetched.is_settled(),
        })
    }

    fn render(&self, code: &str) -> String {
        self.parts
            .iter()
            .map(|part| match part {
                Part::Text(text) => text.clone(),
                Part::Body(body) => body.render(code),
                Part::File {
                    toc,
                    indent,
                    title,
                    fetched,
                } => file_toc_line(toc, indent, title, &fetched.wait()),
            })
            .collect()
    }
}

impl Engine {
    /// Queue `doc` behind the course's earlier documents, and write those
    /// whose downloads have all landed.
    pub(in crate::sync) fn queue_doc(&self, c: &Subject, ctx: &mut CourseCtx, doc: Doc) {
        ctx.writes.push_back(doc);
        self.write_docs(c, ctx, false);
    }

    /// Write queued documents whose downloads have landed (without blocking
    /// unrelated paths behind an earlier unsettled document), or, with `wait`,
    /// drain all remaining documents in order once their downloads land.
    pub(in crate::sync) fn write_docs(&self, c: &Subject, ctx: &mut CourseCtx, wait: bool) {
        for doc in take_ready(&mut ctx.writes, wait) {
            let bytes = doc.render(&c.code);
            let written = self.write_from(
                c,
                &doc.path,
                bytes.as_bytes(),
                None,
                doc.source_url,
                doc.dates,
            );
            match (written, doc.warn) {
                (Ok(_), _) => {}
                (Err(e), Some(label)) => {
                    self.reporter
                        .log("warning", &c.code, &format!("{label}: {e}"))
                }
                (Err(e), None) => {
                    ctx.write_error.get_or_insert(e);
                }
            }
        }
    }
}

/// Pull documents ready to write from `writes`: with `wait`, everything in
/// order; otherwise every settled document that has no earlier unsettled
/// document targeting the same `path`.
fn take_ready(writes: &mut VecDeque<Doc>, wait: bool) -> Vec<Doc> {
    if wait {
        return writes.drain(..).collect();
    }
    let mut ready = Vec::new();
    let mut blocked_paths = HashSet::<String>::new();
    let mut kept = VecDeque::with_capacity(writes.len());
    while let Some(doc) = writes.pop_front() {
        if !blocked_paths.contains(&doc.path) && doc.settled() {
            ready.push(doc);
        } else {
            blocked_paths.insert(doc.path.clone());
            kept.push_back(doc);
        }
    }
    *writes = kept;
    ready
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::downloads::{Landed, Slot};
    use crate::sync::Fetched;
    use std::sync::Arc;

    fn text_doc(path: &str, text: &str) -> Doc {
        Doc::new(path, vec![Part::Text(text.into())])
    }

    fn pending_doc(path: &str, title: &str) -> (Doc, Arc<Slot>) {
        let slot = Arc::new(Slot::default());
        let doc = Doc::new(
            path,
            vec![Part::File {
                toc: path.into(),
                indent: String::new(),
                title: title.into(),
                fetched: Pending::Later(Arc::clone(&slot)),
            }],
        );
        (doc, slot)
    }

    #[test]
    fn an_unsettled_doc_does_not_block_a_settled_doc_at_another_path() {
        let (slow_a, _slot_a) = pending_doc("Course/Modules/01-week-1.md", "big.pdf");
        let fast_b = text_doc("Course/Modules/02-week-2.md", "# Week 2\n");
        let mut writes = VecDeque::from([slow_a, fast_b]);

        let ready = take_ready(&mut writes, false);
        assert_eq!(ready.len(), 1);
        assert_eq!(ready[0].path, "Course/Modules/02-week-2.md");
        assert_eq!(writes.len(), 1);
        assert_eq!(writes[0].path, "Course/Modules/01-week-1.md");
    }

    #[test]
    fn two_docs_at_the_same_path_keep_last_writer_order_even_when_second_settles_first() {
        let (first, slot) = pending_doc("Course/Pages/same.md", "v1.pdf");
        let second = text_doc("Course/Pages/same.md", "second version");
        let mut writes = VecDeque::from([first, second]);

        // Second is settled, but must wait behind first because both target the same path.
        assert!(take_ready(&mut writes, false).is_empty());
        assert_eq!(writes.len(), 2);

        // Once first settles, both drain in original order so second writes last.
        slot.set(Landed::ok(Fetched::Saved(
            "courses/SUBJ/Course/Files/v1.pdf".into(),
        )));
        let ready = take_ready(&mut writes, false);
        assert_eq!(ready.len(), 2);
        assert!(ready[0].render("SUBJ").contains("v1.pdf"));
        assert_eq!(ready[1].render("SUBJ"), "second version");
        assert!(writes.is_empty());
    }
}
