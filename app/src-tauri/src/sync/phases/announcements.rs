//! Phase: announcements.

use crate::library::layout::{self, SyncedKind};
use crate::pages::md;
use crate::sync::phases::{Doc, Part};
use crate::sync::render::slug;
use crate::sync::SourceDates;
use crate::sync::{CourseCtx, Engine, Progress, Subject};

impl Engine {
    pub(in crate::sync) fn scrape_announcements(
        &self,
        c: &Subject,
        ctx: &mut CourseCtx,
    ) -> Result<(), String> {
        let list = self.canvas.get_all(&format!(
            "{}/api/v1/courses/{}/discussion_topics?only_announcements=true&per_page=100&include[]=author",
            self.canvas.base()?,
            c.id
        ))?;

        for (i, a) in list.iter().enumerate() {
            if self.reporter.cancelled() {
                break;
            }
            let title = a["title"].as_str().unwrap_or("Announcement");
            self.reporter.progress(&Progress {
                done: i + 1,
                total: list.len(),
                course: c.code.clone(),
                phase: "announcements".into(),
                label: title.to_string(),
            });

            let Some(message) = a["message"].as_str().filter(|s| !s.is_empty()) else {
                continue;
            };
            ctx.crawl.absorb(md::canvas_links(message, c.id));
            let date = a["posted_at"]
                .as_str()
                .or_else(|| a["created_at"].as_str())
                .unwrap_or("")
                .chars()
                .take(10)
                .collect::<String>();
            let author = a["author"]["display_name"].as_str().unwrap_or("");

            let mut header = format!("# {title}\n\n");
            if !date.is_empty() {
                header.push_str(&format!("**Date:** {date}  \n"));
            }
            if !author.is_empty() {
                header.push_str(&format!("**From:** {author}\n"));
            }
            header.push_str("\n---\n\n");

            let file = if date.is_empty() {
                format!("{}.md", slug(title))
            } else {
                format!("{date}-{}.md", slug(title))
            };
            let name = layout::synced(SyncedKind::Announcements, &file);
            let body = self.convert(message, c, &name, ctx);
            let doc = Doc {
                dates: SourceDates::announcement(a),
                ..Doc::new(&name, vec![Part::Text(header), Part::Body(body)])
            };
            self.queue_doc(c, ctx, doc);
        }
        Ok(())
    }
}
