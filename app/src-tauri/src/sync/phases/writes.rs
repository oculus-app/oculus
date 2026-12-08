//! A course's documents (home, syllabus, announcements, tasks, pages and
//! module TOCs) are written in the order the course made them, each once the
//! downloads it shows have landed: a TOC's file lines and a body's images.
//! Two documents at one path keep today's last-writer order.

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

    /// Write queued documents in order: those already settled, or, with
    /// `wait`, all of them once their downloads land.
    pub(in crate::sync) fn write_docs(&self, c: &Subject, ctx: &mut CourseCtx, wait: bool) {
        while ctx.writes.front().is_some_and(|doc| wait || doc.settled()) {
            let Some(doc) = ctx.writes.pop_front() else {
                break;
            };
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
