//! Module TOCs whose file lines wait on downloads: each is written once
//! every file it lists has landed, in module order, so the walk never waits
//! for one to discover the next module.

use crate::sync::downloads::Pending;
use crate::sync::render::file_toc_line;
use crate::sync::{CourseCtx, Engine, Subject};

#[derive(Debug)]
pub(in crate::sync) enum TocLine {
    Text(String),
    File {
        indent: String,
        title: String,
        fetched: Pending,
    },
}

/// One module's TOC at `path`, its lines in item order.
#[derive(Debug)]
pub(in crate::sync) struct PendingToc {
    pub(in crate::sync) path: String,
    pub(in crate::sync) lines: Vec<TocLine>,
}

impl PendingToc {
    fn settled(&self) -> bool {
        self.lines.iter().all(|line| match line {
            TocLine::Text(_) => true,
            TocLine::File { fetched, .. } => fetched.is_settled(),
        })
    }

    fn render(&self) -> String {
        let lines: Vec<String> = self
            .lines
            .iter()
            .map(|line| match line {
                TocLine::Text(text) => text.clone(),
                TocLine::File {
                    indent,
                    title,
                    fetched,
                } => file_toc_line(&self.path, indent, title, &fetched.wait()),
            })
            .collect();
        format!("{}\n", lines.join("\n"))
    }
}

impl Engine {
    /// Write the course's pending TOCs in order: those already settled, or,
    /// with `wait`, all of them once their files land.
    pub(in crate::sync) fn write_tocs(
        &self,
        c: &Subject,
        ctx: &mut CourseCtx,
        wait: bool,
    ) -> Result<(), String> {
        while ctx.tocs.first().is_some_and(|toc| wait || toc.settled()) {
            let toc = ctx.tocs.remove(0);
            self.write(c, &toc.path, toc.render().as_bytes(), None)?;
        }
        Ok(())
    }
}
