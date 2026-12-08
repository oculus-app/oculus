//! Phase: the course home page and syllabus.

use crate::library::layout::{self, SyncedFile};
use crate::pages::md;
use crate::sources::canvas::CanvasError;
use crate::sync::phases::{Doc, Part};
use crate::sync::{CourseCtx, Engine, SourceDates, Subject};

impl Engine {
    pub(in crate::sync) fn scrape_home(
        &self,
        c: &Subject,
        ctx: &mut CourseCtx,
    ) -> Result<(), String> {
        let course = match self.canvas.get_json(&format!(
            "/api/v1/courses/{}?include[]=syllabus_body&include[]=public_description\
             &include[]=teachers&include[]=term",
            c.id
        )) {
            Ok(v) => v,
            Err(e @ CanvasError::Throttled) => {
                self.reporter.log("warning", &c.code, &format!("home: {e}"));
                serde_json::Value::Null
            }
            Err(_) => serde_json::Value::Null,
        };

        let name = course["name"].as_str().unwrap_or(&c.code).to_string();
        let term = course["term"]["name"].as_str().unwrap_or("");
        let teachers: Vec<&str> = course["teachers"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|t| t["display_name"].as_str())
                    .collect()
            })
            .unwrap_or_default();

        let header = |title: &str, extra: &str| {
            let mut meta = Vec::new();
            if !term.is_empty() {
                meta.push(format!("**Term:** {term}"));
            }
            meta.push(format!("**Code:** {}", c.code));
            if !teachers.is_empty() {
                meta.push(format!("**Staff:** {}", teachers.join(", ")));
            }
            format!("# {title}\n\n{}\n{extra}\n", meta.join("  \n"))
        };

        // A course can have both a syllabus and a front page. Course timestamps
        // date the shell, not the syllabus body, so its source dates stay unknown.
        if let Some(syllabus) = course["syllabus_body"].as_str().filter(|s| !s.is_empty()) {
            ctx.crawl.absorb(md::canvas_links(syllabus, c.id));
            let syllabus_path = layout::synced_file(SyncedFile::Syllabus);
            let body = self.convert(syllabus, c, &syllabus_path, ctx);
            let head = format!("{}\n---\n\n", header(&format!("{name} — Syllabus"), ""));
            let parts = vec![Part::Text(head), Part::Body(body)];
            self.queue_doc(c, ctx, Doc::new(&syllabus_path, parts));
        }

        let (body, source, dates) = match self
            .canvas
            .get(&format!("/api/v1/courses/{}/front_page", c.id))
        {
            Ok(r) if r.ok() => match r.json() {
                Ok(j) => {
                    let found = match j["body"].as_str() {
                        Some(b) if !b.is_empty() => {
                            (b.to_string(), "Front Page", SourceDates::page(&j))
                        }
                        _ => (String::new(), "", SourceDates::default()),
                    };
                    if ctx.use_cache {
                        if let Some(slug) = j["url"].as_str().filter(|s| !s.is_empty()) {
                            ctx.front_page = Some((slug.to_string(), j));
                        }
                    }
                    found
                }
                Err(_) => (String::new(), "", SourceDates::default()),
            },
            Err(e @ CanvasError::Throttled) => {
                self.reporter
                    .log("warning", &c.code, &format!("front page: {e}"));
                (String::new(), "", SourceDates::default())
            }
            _ => (String::new(), "", SourceDates::default()),
        };
        let (body, source, dates) = if body.is_empty() {
            match course["public_description"]
                .as_str()
                .filter(|s| !s.is_empty())
            {
                Some(d) => (format!("<p>{d}</p>"), "Description", SourceDates::default()),
                None => (String::new(), "", SourceDates::default()),
            }
        } else {
            (body, source, dates)
        };

        if body.is_empty() {
            return Ok(());
        }

        ctx.crawl.absorb(md::canvas_links(&body, c.id));
        let home_path = layout::synced_file(SyncedFile::Home);
        let converted = self.convert(&body, c, &home_path, ctx);
        let head = format!(
            "{}\n---\n\n",
            header(&name, &format!("\n> Source: {source}\n"))
        );
        let doc = Doc {
            dates,
            ..Doc::new(&home_path, vec![Part::Text(head), Part::Body(converted)])
        };
        self.queue_doc(c, ctx, doc);
        Ok(())
    }
}
