//! Inline images: a body to Markdown, its images downloaded beside it.

use crate::library::layout::{self, SyncedKind};
use crate::library::paths;
use crate::pages::md::{self, ImageMap};
use crate::sync::render::content_type_of;
use crate::sync::{CourseCtx, Engine, ImageKey, Subject, IMAGE_EXT};

/// File id when `endpoint` addresses a file on this Canvas that this course's
/// listing may describe (`/api/v1/courses/<c>/files/<id>` or `/api/v1/files/<id>`).
/// Another course's, user's, or foreign-host endpoint returns `None`.
fn course_file_id(endpoint: &str, course_id: i64, canvas_base: Option<&str>) -> Option<i64> {
    if endpoint.starts_with('/') {
        if endpoint.starts_with("//") {
            return None;
        }
        return course_file_id_from_path(endpoint.split(['?', '#']).next()?, course_id);
    }
    let parsed = url::Url::parse(endpoint).ok()?;
    let base = canvas_base?;
    if parsed.origin().ascii_serialization() != base {
        return None;
    }
    course_file_id_from_path(parsed.path(), course_id)
}

fn course_file_id_from_path(path: &str, course_id: i64) -> Option<i64> {
    let segs: Vec<&str> = path.trim_end_matches('/').split('/').collect();
    match segs.as_slice() {
        ["", "api", "v1", "courses", cid, "files", id]
            if cid.parse::<i64>().ok() == Some(course_id) =>
        {
            id.parse::<i64>().ok()
        }
        ["", "api", "v1", "files", id] => id.parse::<i64>().ok(),
        _ => None,
    }
}

impl Engine {
    /// Convert a body to Markdown with its inline images downloaded to the
    /// course's synced images folder. Image `src` is relative to the
    /// document at `out_path` (subject-relative).
    pub(in crate::sync) fn convert(
        &self,
        html: &str,
        c: &Subject,
        out_path: &str,
        ctx: &mut CourseCtx,
    ) -> String {
        let mut images = ImageMap::new();
        for (endpoint, src) in md::image_refs(html) {
            if src.is_empty() || images.contains_key(&src) {
                continue;
            }
            match self.fetch_image(c, &endpoint, ctx) {
                Ok(Some(path)) => {
                    images.insert(src, layout::link_between(out_path, &path));
                }
                Ok(None) => {}
                Err(e) => self
                    .reporter
                    .log("warning", &c.code, &format!("image {endpoint}: {e}")),
            }
        }
        let _s = crate::sync::trace::span("html_to_md", &c.code, out_path);
        md::to_markdown(html, &images)
    }

    /// Returns the image's subject-relative path.
    fn fetch_image(
        &self,
        c: &Subject,
        endpoint: &str,
        ctx: &mut CourseCtx,
    ) -> Result<Option<String>, String> {
        let canvas_base = self.canvas.base().ok();
        let cache_id = course_file_id(endpoint, c.id, canvas_base.as_deref());
        let memo_key = match cache_id {
            Some(id) => ImageKey::File(id),
            None => ImageKey::Endpoint(endpoint.to_string()),
        };
        if ctx.use_cache {
            if let Some(cached) = ctx.images.get(&memo_key) {
                return Ok(cached.clone());
            }
        }

        let fetched;
        let info = if let Some(entry) = cache_id.and_then(|id| ctx.files.get(id)) {
            entry
        } else {
            let r = self.canvas.get(endpoint)?;
            if !r.ok() {
                if ctx.use_cache {
                    ctx.images.insert(memo_key, None);
                }
                return Ok(None);
            }
            fetched = r.json()?;
            &fetched
        };

        let ct = content_type_of(info);
        let ext = IMAGE_EXT
            .iter()
            .find(|(k, _)| *k == ct)
            .map(|(_, v)| *v)
            .unwrap_or("png");
        // Without an id every image would be `Course/Images/0.png`.
        let fid = info["id"].as_i64().unwrap_or_else(|| {
            endpoint
                .rsplit('/')
                .find_map(|seg| seg.parse::<i64>().ok())
                .unwrap_or(0)
        });
        let path = layout::synced(SyncedKind::Images, &format!("{fid}.{ext}"));

        // Same unchanged-skip as fetch_file: metadata match + on disk.
        let modified = info["modified_at"]
            .as_str()
            .or_else(|| info["updated_at"].as_str())
            .unwrap_or("")
            .to_string();
        let meta_size = info["size"].as_u64().unwrap_or(0);
        if !modified.is_empty() {
            let known = self
                .manifest
                .borrow()
                .get(&fid.to_string())
                .is_some_and(|(m, s)| *m == modified && *s == meta_size);
            let on_disk = paths::course_rel_path(&c.code, &path)
                .is_some_and(|rel| self.data_dir.join(rel).is_file());
            if known && on_disk {
                if ctx.use_cache {
                    ctx.images.insert(memo_key, Some(path.clone()));
                }
                return Ok(Some(path));
            }
        }

        let Some(url) = self.download_url(info, fid)? else {
            if ctx.use_cache {
                ctx.images.insert(memo_key, None);
            }
            return Ok(None);
        };
        let bytes = self.fetch_bytes(&url)?;
        self.write(c, &path, &bytes, Some(fid))?;
        if !modified.is_empty() {
            self.manifest
                .borrow_mut()
                .insert(fid.to_string(), (modified, meta_size));
        }
        if ctx.use_cache {
            ctx.images.insert(memo_key, Some(path.clone()));
        }
        Ok(Some(path))
    }
}
