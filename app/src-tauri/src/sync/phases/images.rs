//! Inline images: a body to Markdown, its images downloaded beside it. Each
//! image is decided in the body's order (its description, its path, the
//! manifest check); its bytes come on the download pool, and the body is
//! rendered once they have landed, since a failed one keeps its remote link.
//! An image asked for again while its download is still landing stands
//! behind that download and tries again only if it fails, as it would had
//! the download already failed.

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
    /// Wherever this download of Canvas file `fid` lands, unless it fails.
    Landing(Pending, i64),
}

impl ImageAt {
    fn failed(&self) -> bool {
        matches!(self, ImageAt::Landing(pending, _) if pending.has_failed())
    }

    /// A download not yet landed, and the file it is.
    fn in_flight(&self) -> Option<(Pending, i64)> {
        match self {
            ImageAt::Landing(pending, fid) if !pending.is_settled() => {
                Some((pending.clone(), *fid))
            }
            _ => None,
        }
    }

    /// Settled to a local path.
    fn local(&self) -> bool {
        match self {
            ImageAt::Ready(path) => path.is_some(),
            ImageAt::Landing(pending, _) => pending.is_settled() && self.path().is_some(),
        }
    }

    fn path(&self) -> Option<String> {
        match self {
            ImageAt::Ready(path) => path.clone(),
            ImageAt::Landing(pending, _) => match pending.wait() {
                Fetched::Saved(path) => Some(path),
                _ => None,
            },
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

/// Where an image goes, from its Canvas description.
struct Target {
    fid: i64,
    info: serde_json::Value,
    path: String,
    modified: String,
    meta_size: u64,
}

impl Target {
    fn of(info: &serde_json::Value, endpoint: &str) -> Self {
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
        Target {
            fid,
            info: info.clone(),
            path: layout::synced(SyncedKind::Images, &format!("{fid}.{ext}")),
            modified: info["modified_at"]
                .as_str()
                .or_else(|| info["updated_at"].as_str())
                .unwrap_or("")
                .to_string(),
            meta_size: info["size"].as_u64().unwrap_or(0),
        }
    }
}

/// One inline image for a download worker: decided and placed, or standing
/// behind an earlier download of the same image.
pub(in crate::sync) struct ImageJob {
    subject: Subject,
    endpoint: String,
    /// `None` until Canvas describes it again: the course's listing does
    /// not, and the earlier download failed.
    target: Option<Target>,
    /// The earlier download of this endpoint, still landing when asked again.
    after_endpoint: Option<Pending>,
    /// The latest download of the same file, whatever its endpoint.
    after_file: Option<Pending>,
}

impl ImageJob {
    pub(in crate::sync) fn code(&self) -> &str {
        &self.subject.code
    }

    pub(in crate::sync) fn inner(&self) -> &str {
        self.target.as_ref().map_or(&self.endpoint, |t| &t.path)
    }

    pub(in crate::sync) fn size(&self) -> u64 {
        self.target.as_ref().map_or(0, |t| t.meta_size)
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
        let mut seen: HashMap<String, ImageAt> = HashMap::new();
        for (endpoint, src) in md::image_refs(html) {
            let earlier = seen.get(&src);
            if src.is_empty() || earlier.is_some_and(ImageAt::local) {
                continue;
            }
            let earlier = earlier.and_then(ImageAt::in_flight);
            match self.fetch_image(c, &endpoint, earlier, ctx) {
                Ok(at) => {
                    seen.insert(src.clone(), at.clone());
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
    /// one. An image that failed is asked for again by the next body; one
    /// still landing (`earlier`, or this course's last for the endpoint)
    /// gets a download standing behind it.
    fn fetch_image(
        &self,
        c: &Subject,
        endpoint: &str,
        earlier: Option<(Pending, i64)>,
        ctx: &mut CourseCtx,
    ) -> Result<ImageAt, String> {
        let canvas_base = self.canvas.base().ok();
        let cache_id = course_file_id(endpoint, c.id, canvas_base.as_deref());
        let memo_key = match cache_id {
            Some(id) => ImageKey::File(id),
            None => ImageKey::Endpoint(endpoint.to_string()),
        };
        let remember = |ctx: &mut CourseCtx, at: ImageAt| {
            if ctx.use_cache {
                ctx.images.insert(memo_key.clone(), at.clone());
            }
            Ok(at)
        };
        let memo = ctx
            .use_cache
            .then(|| ctx.images.get(&memo_key).cloned())
            .flatten();
        if let Some((pending, fid)) = memo.as_ref().and_then(ImageAt::in_flight).or(earlier) {
            let listed = cache_id.and_then(|id| ctx.files.get(id));
            let target = listed.map(|info| Target::of(info, endpoint));
            let at = self.stand_behind(c, endpoint, Some(pending), fid, target, ctx);
            return remember(ctx, at);
        }
        if let Some(cached) = memo.filter(|at| !at.failed()) {
            return Ok(cached);
        }

        let target = if let Some(entry) = cache_id.and_then(|id| ctx.files.get(id)) {
            Target::of(entry, endpoint)
        } else {
            let r = self.canvas.get(endpoint)?;
            if !r.ok() {
                return remember(ctx, ImageAt::Ready(None));
            }
            Target::of(&r.json()?, endpoint)
        };

        // Already on its way under another endpoint.
        if let Some(at) = ctx.image_files.get(&target.fid) {
            if let Some((_, fid)) = at.in_flight() {
                let at = self.stand_behind(c, endpoint, None, fid, Some(target), ctx);
                return remember(ctx, at);
            }
            if !at.failed() {
                let at = at.clone();
                return remember(ctx, at);
            }
        }
        if let Some(path) = self.unchanged_image(c, &target) {
            return remember(ctx, ImageAt::Ready(Some(path)));
        }

        let fid = target.fid;
        let job = ImageJob {
            subject: c.clone(),
            endpoint: endpoint.to_string(),
            target: Some(target),
            after_endpoint: None,
            after_file: None,
        };
        let at = ImageAt::Landing(
            self.download(Job::Image(Box::new(job)), &ctx.downloads),
            fid,
        );
        ctx.image_files.insert(fid, at.clone());
        remember(ctx, at)
    }

    /// A download of file `fid` that stands behind `after_endpoint` and the
    /// file's latest download, taking what they land and trying again only
    /// if they fail ([`Engine::ready_image`]).
    fn stand_behind(
        &self,
        c: &Subject,
        endpoint: &str,
        after_endpoint: Option<Pending>,
        fid: i64,
        target: Option<Target>,
        ctx: &mut CourseCtx,
    ) -> ImageAt {
        let after_file = ctx.image_files.get(&fid).and_then(|at| match at {
            ImageAt::Landing(pending, _) => Some(pending.clone()),
            ImageAt::Ready(_) => None,
        });
        let job = ImageJob {
            subject: c.clone(),
            endpoint: endpoint.to_string(),
            target,
            after_endpoint,
            after_file,
        };
        let at = ImageAt::Landing(
            self.download(Job::Image(Box::new(job)), &ctx.downloads),
            fid,
        );
        ctx.image_files.insert(fid, at.clone());
        at
    }

    /// The same unchanged-skip as `fetch_file`: the manifest matches and the
    /// image is on disk.
    fn unchanged_image(&self, c: &Subject, target: &Target) -> Option<String> {
        if target.modified.is_empty() {
            return None;
        }
        let known = self
            .manifest()
            .get(&target.fid.to_string())
            .is_some_and(|(m, s)| *m == target.modified && *s == target.meta_size);
        let on_disk = paths::course_rel_path(&c.code, &target.path)
            .is_some_and(|rel| self.data_dir.join(rel).is_file());
        (known && on_disk).then(|| target.path.clone())
    }

    /// An image standing behind earlier downloads of itself, before its
    /// bytes are reserved: what they landed, or the job to try again,
    /// described by Canvas again where one image at a time would have.
    pub(in crate::sync) fn ready_image(&self, mut job: ImageJob) -> Result<ImageJob, Landed> {
        let took = |earlier: &Option<Pending>| {
            earlier
                .as_ref()
                .map(Pending::wait_landed)
                .filter(|landed| !landed.failed)
        };
        if job.after_endpoint.is_none() && job.after_file.is_none() {
            return Ok(job);
        }
        if let Some(landed) = took(&job.after_endpoint) {
            return Err(landed);
        }
        let target = match job.target.take() {
            Some(target) => target,
            None if self.stopped() => return Err(Landed::ok(Fetched::Skipped)),
            None => {
                let described = self.canvas.get(&job.endpoint).map_err(|e| e.to_string());
                let info = match described {
                    Ok(r) if !r.ok() => return Err(Landed::ok(Fetched::Skipped)),
                    Ok(r) => r.json().map_err(|e| e.to_string()),
                    Err(e) => Err(e),
                };
                match info {
                    Ok(info) => Target::of(&info, &job.endpoint),
                    Err(e) => {
                        self.reporter.log(
                            "warning",
                            &job.subject.code,
                            &format!("image {}: {e}", job.endpoint),
                        );
                        return Err(Landed::failed());
                    }
                }
            }
        };
        if let Some(landed) = took(&job.after_file) {
            return Err(landed);
        }
        if let Some(path) = self.unchanged_image(&job.subject, &target) {
            return Err(Landed::ok(Fetched::Saved(path)));
        }
        job.target = Some(target);
        job.after_endpoint = None;
        job.after_file = None;
        Ok(job)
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
        let target = match job.target {
            Some(target) if !self.stopped() => target,
            _ => return Ok(Fetched::Skipped),
        };
        let Some(url) = self.download_url(&target.info, target.fid)? else {
            return Ok(Fetched::Skipped);
        };
        let bytes = self.fetch_bytes(&url)?;
        self.write(&job.subject, &target.path, &bytes, Some(target.fid))?;
        if !target.modified.is_empty() {
            self.manifest()
                .insert(target.fid.to_string(), (target.modified, target.meta_size));
        }
        Ok(Fetched::Saved(target.path))
    }
}
