//! Phase: modules, which drives pages and files, then the link crawl.

use crate::library::layout::{self, SyncedKind};
use crate::pages::md;
use crate::sync::downloads::Pending;
use crate::sync::phases::prefetch::Key;
use crate::sync::phases::{Doc, Part};
use crate::sync::render::{escape_md, items_of, slug};
use crate::sync::SourceDates;
use crate::sync::{CourseCtx, Engine, Fetched, Progress, Subject, TaskDocs};

impl Engine {
    pub(in crate::sync) fn scrape_modules(
        &self,
        c: &Subject,
        tasks: &TaskDocs,
        ctx: &mut CourseCtx,
    ) -> Result<(), String> {
        let modules = self.canvas.get_all(&format!(
            "/api/v1/courses/{}/modules?include[]=items&per_page=100",
            c.id
        ))?;
        self.with_prefetch(c, &modules, ctx, |ctx| {
            self.walk_modules(c, tasks, &modules, ctx)
        })
    }

    /// Each module's items in order, then its TOC, which waits in `ctx.tocs`
    /// for the module's downloads.
    fn walk_modules(
        &self,
        c: &Subject,
        tasks: &TaskDocs,
        modules: &[serde_json::Value],
        ctx: &mut CourseCtx,
    ) -> Result<(), String> {
        // Nested fetches are not counted, so the total holds still.
        let total_items: usize = modules
            .iter()
            .map(|m| {
                items_of(m)
                    .iter()
                    .filter(|it| it["type"] != "SubHeader")
                    .count()
            })
            .sum();
        let mut processed = 0usize;

        for m in modules {
            if self.reporter.cancelled() {
                break;
            }
            let mod_name = m["name"].as_str().unwrap_or("Module");
            let pos = m["position"].as_u64().unwrap_or(0);
            let path = layout::synced(
                SyncedKind::Modules,
                &format!("{pos:02}-{}.md", slug(mod_name)),
            );
            let mut toc = vec![Part::Text(format!("# {mod_name}\n"))];

            for item in items_of(m) {
                if self.reporter.cancelled() {
                    break;
                }
                let ty = item["type"].as_str().unwrap_or("");
                let title = item["title"].as_str().unwrap_or("Untitled");
                let indent = "  ".repeat(item["indent"].as_u64().unwrap_or(0) as usize);

                if ty == "SubHeader" {
                    toc.push(Part::Text(format!("{indent}## {}", escape_md(title))));
                    continue;
                }

                processed += 1;
                self.reporter.progress(&Progress {
                    done: processed,
                    total: total_items,
                    course: c.code.clone(),
                    phase: "modules".into(),
                    label: title.to_string(),
                });

                match ty {
                    "Page" => {
                        let Some(page_url) = item["page_url"].as_str() else {
                            continue;
                        };
                        if ctx.crawl.seen_pages.insert(page_url.to_string()) {
                            match self.fetch_page(c, page_url, title, ctx) {
                                Ok(Some(links)) => ctx.crawl.absorb(links),
                                Ok(None) => {}
                                Err(e) => self.reporter.log(
                                    "warning",
                                    &c.code,
                                    &format!("page {page_url}: {e}"),
                                ),
                            }
                        }
                        let page =
                            layout::synced(SyncedKind::Pages, &format!("{}.md", slug(title)));
                        toc.push(Part::Text(format!(
                            "{indent}- [{}]({})",
                            escape_md(title),
                            layout::link_between(&path, &page)
                        )));
                    }
                    "File" => {
                        let Some(id) = item["content_id"].as_i64() else {
                            continue;
                        };
                        let mut fetched = Pending::now(Fetched::Skipped);
                        if ctx.crawl.seen_files.insert(id.to_string()) {
                            match self.fetch_file(c, id, Some(title), ctx) {
                                Ok(f) => fetched = f,
                                Err(e) => self.reporter.log(
                                    "warning",
                                    &c.code,
                                    &format!("file {id}: {e}"),
                                ),
                            }
                        }
                        toc.push(Part::File {
                            toc: path.clone(),
                            indent,
                            title: title.to_string(),
                            fetched,
                        });
                    }
                    "Assignment" | "Quiz" => {
                        let kind = if ty == "Quiz" { "quiz" } else { "assignment" };
                        let map = if ty == "Quiz" {
                            &tasks.quizzes
                        } else {
                            &tasks.assignments
                        };
                        let local = item["content_id"].as_i64().and_then(|id| map.get(&id));
                        toc.push(Part::Text(match local {
                            Some(task) => format!(
                                "{indent}- [{}]({}) _({kind})_",
                                escape_md(title),
                                layout::link_between(&path, task)
                            ),
                            None => format!(
                                "{indent}- [{}]({}) _({kind})_",
                                escape_md(title),
                                item["html_url"].as_str().unwrap_or("")
                            ),
                        }));
                    }
                    "ExternalUrl" => toc.push(Part::Text(format!(
                        "{indent}- [{}]({}) _(external)_",
                        escape_md(title),
                        item["external_url"]
                            .as_str()
                            .or(item["html_url"].as_str())
                            .unwrap_or("")
                    ))),
                    _ => {
                        let url = item["html_url"].as_str().unwrap_or("");
                        toc.push(Part::Text(if url.is_empty() {
                            format!("{indent}- {}", escape_md(title))
                        } else {
                            format!("{indent}- [{}]({url})", escape_md(title))
                        }));
                    }
                }
            }

            // One line per item, and the file ends in a newline.
            let mut parts = Vec::with_capacity(2 * toc.len());
            for (i, line) in toc.into_iter().enumerate() {
                if i > 0 {
                    parts.push(Part::Text("\n".into()));
                }
                parts.push(line);
            }
            parts.push(Part::Text("\n".into()));
            self.queue_doc(c, ctx, Doc::new(&path, parts));
        }
        Ok(())
    }

    /// Drain the link crawl depth-first; the `seen_*` sets stop repeats and
    /// cycles. No progress — these are not module items.
    pub(in crate::sync) fn crawl_links(&self, c: &Subject, ctx: &mut CourseCtx) {
        while !ctx.crawl.pages.is_empty() || !ctx.crawl.files.is_empty() {
            if self.reporter.cancelled() {
                break;
            }
            if let Some(page_url) = ctx.crawl.pages.pop() {
                if !ctx.crawl.seen_pages.insert(page_url.clone()) {
                    continue;
                }
                match self.fetch_page(c, &page_url, &page_url, ctx) {
                    Ok(Some(links)) => ctx.crawl.absorb(links),
                    Ok(None) => {}
                    Err(e) => {
                        self.reporter
                            .log("warning", &c.code, &format!("page {page_url}: {e}"))
                    }
                }
                continue;
            }
            let id = ctx
                .crawl
                .files
                .pop()
                .expect("loop guard: one stack is non-empty");
            if !ctx.crawl.seen_files.insert(id.clone()) {
                continue;
            }
            let Ok(fid) = id.parse::<i64>() else { continue };
            if let Err(e) = self.fetch_file(c, fid, None, ctx) {
                self.reporter
                    .log("warning", &c.code, &format!("file {id}: {e}"));
            }
        }
    }

    /// Returns the page slugs and file ids this page links to, or `None` if
    /// there was no page body to save.
    #[allow(clippy::type_complexity)]
    fn fetch_page(
        &self,
        c: &Subject,
        page_url: &str,
        title: &str,
        ctx: &mut CourseCtx,
    ) -> Result<Option<(Vec<String>, Vec<String>)>, String> {
        let full = if ctx
            .front_page
            .as_ref()
            .is_some_and(|(slug, _)| slug == page_url)
        {
            ctx.front_page.take().expect("checked above").1
        } else {
            let prefetched = ctx
                .prefetch
                .as_ref()
                .and_then(|p| p.take(&Key::Page(page_url.to_string())));
            let r = match prefetched {
                Some(r) => r,
                None => self
                    .canvas
                    .get(&format!("/api/v1/courses/{}/pages/{page_url}", c.id))?,
            };
            if !r.ok() {
                return Ok(None);
            }
            r.json()?
        };
        let Some(body) = full["body"].as_str().filter(|s| !s.is_empty()) else {
            return Ok(None);
        };

        let links = md::canvas_links(body, c.id);
        let page_title = full["title"].as_str().unwrap_or(title);
        let updated = full["updated_at"].as_str().unwrap_or("");

        let out = layout::synced(SyncedKind::Pages, &format!("{}.md", slug(page_title)));
        let head = format!(
            "# {page_title}\n\n{}---\n\n",
            if updated.is_empty() {
                String::new()
            } else {
                format!("_Updated: {updated}_\n\n")
            },
        );
        let body = self.convert(body, c, &out, ctx);
        // The *requested* slug, not canonical `full["url"]`: old body links to
        // a renamed page still use it, and Canvas still resolves it.
        let source = format!("{}/courses/{}/pages/{page_url}", self.canvas.base()?, c.id);
        let doc = Doc {
            source_url: Some(source),
            dates: SourceDates::page(&full),
            warn: Some(format!("page {page_url}")),
            ..Doc::new(&out, vec![Part::Text(head), Part::Body(body)])
        };
        self.queue_doc(c, ctx, doc);
        Ok(Some(links))
    }
}
