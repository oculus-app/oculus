//! Inline images: a body to Markdown, its images downloaded beside it. Each
//! image is decided in the body's order (its description, its path, the
//! manifest check); its bytes come on the download pool, and the body is
//! rendered once they have landed, since a failed one keeps its remote link.

use std::collections::HashMap;

use crate::library::layout::{self, SyncedKind};
use crate::library::paths;
use crate::pages::md::{self, ImageMap};
use crate::sync::downloads::{Job, Landed, Pending};
use crate::sync::render::content_type_of;
use crate::sync::{trace, CourseCtx, Engine, Fetched, ImageKey, Subject, IMAGE_EXT};

/// Where one of a body's images is.
#[derive(Debug, Clone)]
pub(in crate::sync) enum ImageAt {
    /// At this subject-relative path, or nowhere local (`None`).
    Ready(Option<String>),
    /// At this path once its download lands, unless it fails.
    Landing(Pending, String),
}

impl ImageAt {
    fn failed(&self) -> bool {
        matches!(self, ImageAt::Landing(pending, _) if pending.has_failed())
    }

    /// Settled to a local path, or not yet known.
    fn local(&self) -> bool {
        match self {
            ImageAt::Ready(path) => path.is_some(),
            ImageAt::Landing(..) => !self.failed(),
        }
    }

    fn path(&self) -> Option<String> {
        match self {
            ImageAt::Ready(path) => path.clone(),
            ImageAt::Landing(pending, path) => {
                matches!(pending.wait(), Fetched::Saved(_)).then(|| path.clone())
            }
        }
    }
}

/// A Canvas body to be converted once its images have landed.
#[derive(Debug)]
pub(in crate::sync) struct Body {
    html: String,
    /// The document's subject-relative path, which image links are relative to.
    out_path: String,
    /// Each `src` and its image, in the body's order.
    images: Vec<(String, ImageAt)>,
}

impl Body {
    pub(in crate::sync) fn settled(&self) -> bool {
        self.images.iter().all(|(_, at)| match at {
            ImageAt::Ready(_) => true,
            ImageAt::Landing(pending, _) => pending.is_settled(),
        })
    }

    /// The Markdown, waiting for any image still landing.
    pub(in crate::sync) fn render(&self, code: &str) -> String {
        let mut images = ImageMap::new();
        for (src, at) in &self.images {
            if let Some(path) = at.path() {
                images.insert(src.clone(), layout::link_between(&self.out_path, &path));
            }
        }
        let _s = trace::span("html_to_md", code, &self.out_path);
        md::to_markdown(&self.html, &images)
    }
}

/// One inline image decided and placed, for a download worker.
pub(in crate::sync) struct ImageJob {
    subject: Subject,
    fid: i64,
    endpoint: String,
    info: serde_json::Value,
    path: String,
    modified: String,
    meta_size: u64,
}

impl ImageJob {
    pub(in crate::sync) fn code(&self) -> &str {
        &self.subject.code
    }

    pub(in crate::sync) fn inner(&self) -> &str {
        &self.path
    }

    pub(in crate::sync) fn size(&self) -> u64 {
        self.meta_size
    }
}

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
    /// A body with its inline images decided, to be converted once they have
    /// downloaded into the course's synced images folder. Image `src` is
    /// relative to the document at `out_path` (subject-relative).
    pub(in crate::sync) fn convert(
        &self,
        html: &str,
        c: &Subject,
        out_path: &str,
        ctx: &mut CourseCtx,
    ) -> Body {
        let mut images: Vec<(String, ImageAt)> = Vec::new();
        let mut local: HashMap<String, bool> = HashMap::new();
        for (endpoint, src) in md::image_refs(html) {
            if src.is_empty() || local.get(&src).copied().unwrap_or(false) {
                continue;
            }
            match self.fetch_image(c, &endpoint, ctx) {
                Ok(at) => {
                    local.insert(src.clone(), at.local());
                    images.push((src, at));
                }
                Err(e) => self
                    .reporter
                    .log("warning", &c.code, &format!("image {endpoint}: {e}")),
            }
        }
        Body {
            html: html.to_string(),
            out_path: out_path.to_string(),
            images,
        }
    }

    /// Where the image at `endpoint` goes, its download queued when it needs
    /// one. An image that failed is asked for again by the next body.
    fn fetch_image(
        &self,
        c: &Subject,
        endpoint: &str,
        ctx: &mut CourseCtx,
    ) -> Result<ImageAt, String> {
        let canvas_base = self.canvas.base().ok();
        let cache_id = course_file_id(endpoint, c.id, canvas_base.as_deref());
        let memo_key = match cache_id {
            Some(id) => ImageKey::File(id),
            None => ImageKey::Endpoint(endpoint.to_string()),
        };
        if ctx.use_cache {
            if let Some(cached) = ctx.images.get(&memo_key).filter(|at| !at.failed()) {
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
                    ctx.images.insert(memo_key, ImageAt::Ready(None));
                }
                return Ok(ImageAt::Ready(None));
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
        let remember = |ctx: &mut CourseCtx, at: ImageAt| {
            if ctx.use_cache {
                ctx.images.insert(memo_key.clone(), at.clone());
            }
            Ok(at)
        };

        // Already on its way under another endpoint.
        if let Some(at) = ctx.image_files.get(&fid).filter(|at| !at.failed()) {
            let at = at.clone();
            return remember(ctx, at);
        }
        // Same unchanged-skip as fetch_file: metadata match + on disk.
        let modified = info["modified_at"]
            .as_str()
            .or_else(|| info["updated_at"].as_str())
            .unwrap_or("")
            .to_string();
        let meta_size = info["size"].as_u64().unwrap_or(0);
        if !modified.is_empty() {
            let known = self
                .manifest()
                .get(&fid.to_string())
                .is_some_and(|(m, s)| *m == modified && *s == meta_size);
            let on_disk = paths::course_rel_path(&c.code, &path)
                .is_some_and(|rel| self.data_dir.join(rel).is_file());
            if known && on_disk {
                return remember(ctx, ImageAt::Ready(Some(path)));
            }
        }

        let job = ImageJob {
            subject: c.clone(),
            fid,
            endpoint: endpoint.to_string(),
            info: info.clone(),
            path: path.clone(),
            modified,
            meta_size,
        };
        let at = ImageAt::Landing(
            self.download(Job::Image(Box::new(job)), &ctx.downloads),
            path,
        );
        ctx.image_files.insert(fid, at.clone());
        remember(ctx, at)
    }

    /// An image's URL, bytes and save, on a download worker. A failure is
    /// logged here.
    pub(in crate::sync) fn land_image(&self, job: ImageJob) -> Landed {
        let (code, endpoint) = (job.subject.code.clone(), job.endpoint.clone());
        match self.try_land_image(job) {
            Ok(fetched) => Landed::ok(fetched),
            Err(e) => {
                self.reporter
                    .log("warning", &code, &format!("image {endpoint}: {e}"));
                Landed::failed()
            }
        }
    }

    fn try_land_image(&self, job: ImageJob) -> Result<Fetched, String> {
        if self.stopped() {
            return Ok(Fetched::Skipped);
        }
        let Some(url) = self.download_url(&job.info, job.fid)? else {
            return Ok(Fetched::Skipped);
        };
        let bytes = self.fetch_bytes(&url)?;
        self.write(&job.subject, &job.path, &bytes, Some(job.fid))?;
        if !job.modified.is_empty() {
            self.manifest()
                .insert(job.fid.to_string(), (job.modified, job.meta_size));
        }
        Ok(Fetched::Saved(job.path))
    }
}
