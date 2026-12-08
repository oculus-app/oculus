//! Fetching Canvas files: the course file listing, downloads, the manifest,
//! and the skip rules.

use crate::library::layout::{self, SyncedKind};
use crate::library::paths;
use crate::sources::canvas::CanvasError;
use crate::sync::engine::{write_manifest, Manifest};
use crate::sync::office::{
    is_csv_type, is_generic_binary, is_sheet_type, is_video, office_ext, office_ext_of,
};
use std::sync::Arc;

use crate::sync::downloads::{Group, Pending};
use crate::sync::phases::prefetch::Key;
use crate::sync::render::{content_type_of, file_name, locked_until, modified_of};
use crate::sync::{
    CourseCtx, Engine, Fetched, FileEvent, FileFailed, FileListing, FileStart, SourceDates,
    Subject, DOWNLOADABLE_TYPES, MAX_FILE_BYTES,
};

impl Engine {
    /// Download one Canvas file if its type is allowlisted. A video is only
    /// recorded — a sync never downloads one ([`Engine::download_video`] does).
    pub(in crate::sync) fn fetch_file(
        &self,
        c: &Subject,
        file_id: i64,
        display: Option<&str>,
        ctx: &CourseCtx,
    ) -> Result<Pending, String> {
        if let Some(info) = ctx.files.get(file_id) {
            return self.fetch_described_file(c, file_id, info, display, ctx);
        }
        let prefetched = ctx
            .prefetch
            .as_ref()
            .and_then(|p| p.take(&Key::File(file_id)));
        let r = match prefetched {
            Some(r) => r,
            None => self.canvas.get(&format!("/api/v1/files/{file_id}"))?,
        };
        if !r.ok() {
            return Ok(Pending::Now(Fetched::Skipped));
        }
        self.fetch_described_file(c, file_id, &r.json()?, display, ctx)
    }

    /// [`Engine::fetch_file`] for a file whose Canvas description is already
    /// in hand, as the course file listing returns it. Everything that
    /// decides where the file goes happens here, in the caller's order; the
    /// download is [`Engine::land_file`]'s.
    pub(in crate::sync) fn fetch_described_file(
        &self,
        c: &Subject,
        file_id: i64,
        info: &serde_json::Value,
        display: Option<&str>,
        ctx: &CourseCtx,
    ) -> Result<Pending, String> {
        let name = file_name(info, display);

        // Canvas serves some uploads as a generic binary (whatever the
        // uploader's browser claimed); those fall back to the extension.
        let ct = content_type_of(info);
        let video = is_video(&ct, &name);
        let office = office_ext(&ct).or_else(|| {
            is_generic_binary(&ct)
                .then(|| office_ext_of(&name))
                .flatten()
        });
        let sheet = is_sheet_type(&ct, &name) || is_csv_type(&ct, &name);
        let downloadable = DOWNLOADABLE_TYPES.contains(&ct.as_str())
            || (is_generic_binary(&ct) && paths::is_pdf(&name));
        if !video && !downloadable && office.is_none() && !sheet {
            return Ok(Pending::Now(Fetched::Skipped));
        }
        if !video && info["size"].as_u64().unwrap_or(0) > MAX_FILE_BYTES {
            self.reporter.log(
                "warning",
                &c.code,
                &format!("file {file_id}: over size cap, skipped"),
            );
            return Ok(Pending::Now(Fetched::Skipped));
        }
        if let Some(until) = locked_until(info) {
            let name = info["display_name"].as_str().or(display).unwrap_or("file");
            self.reporter
                .log("info", &c.code, &format!("{name}: locked{until}, skipped"));
            return Ok(Pending::Now(Fetched::Skipped));
        }
        // A module video lands where the app's download will put it.
        let kind = if video {
            SyncedKind::Media
        } else {
            SyncedKind::Files
        };
        let Some(inner) = self.place_file(c, file_id, kind, &name, &ctx.files)? else {
            return Ok(Pending::Now(Fetched::Skipped));
        };
        let Some(rel) = paths::course_rel_path(&c.code, &inner) else {
            return Ok(Pending::Now(Fetched::Skipped));
        };

        // Unchanged since last time and on disk (derived PDF too) → skip.
        let modified = modified_of(info);
        let meta_size = info["size"].as_u64().unwrap_or(0);
        let known = !modified.is_empty()
            && self
                .manifest()
                .get(&file_id.to_string())
                .is_some_and(|(m, s)| *m == modified && *s == meta_size);
        let on_disk = self.data_dir.join(&rel).is_file()
            && paths::doc_pdf_rel(&rel).is_none_or(|p| self.data_dir.join(p).is_file());
        let unchanged = |size_bytes| {
            self.reporter.file(&FileEvent {
                subject_id: c.id,
                code: c.code.clone(),
                relative_path: rel.clone(),
                size_bytes,
                category: layout::category_of(&inner).to_string(),
                canvas_id: Some(file_id),
                source_url: None,
                source_dates: SourceDates::file(info),
                action: "unchanged",
            });
        };

        if video {
            // A copy Canvas has since changed is left as it is: the student
            // chose to download it, and a sync never does.
            if let Ok(metadata) = std::fs::metadata(self.data_dir.join(&rel)) {
                if metadata.is_file() {
                    unchanged(metadata.len());
                }
            }
            return Ok(Pending::Now(Fetched::Video {
                rel,
                canvas_id: file_id,
            }));
        }

        if known && on_disk {
            unchanged(meta_size);
            // Unchanged bytes with no text of their own, or PDF-route files
            // beside them, are converted again without a download.
            if sheet && crate::pages::sheets::needs_conversion(&self.data_dir, &rel) {
                self.convert_sheet(&c.code, &rel, c.id);
            }
            return Ok(Pending::Now(Fetched::Saved(rel)));
        }

        Ok(self.download(
            FileJob {
                subject: c.clone(),
                file_id,
                info: info.clone(),
                name,
                inner,
                rel,
                meta_size,
                modified,
                office,
                sheet,
            },
            &ctx.downloads,
        ))
    }

    /// `job` on the run's download pool, or here and now when there is none.
    fn download(&self, job: FileJob, group: &Arc<Group>) -> Pending {
        let job = match self.download_pool() {
            Some(pool) => match pool.submit(job, group) {
                Ok(pending) => return pending,
                Err(job) => job,
            },
            None => job,
        };
        Pending::Now(self.land_file(job))
    }

    /// The network and disk half of one file, on a download worker: its URL,
    /// its bytes, the save and its event, the Office or spreadsheet follow-up
    /// and the manifest. A failure is logged here and reads as `Skipped`.
    pub(in crate::sync) fn land_file(&self, job: FileJob) -> Fetched {
        let (code, file_id) = (job.subject.code.clone(), job.file_id);
        self.try_land_file(job).unwrap_or_else(|e| {
            self.reporter
                .log("warning", &code, &format!("file {file_id}: {e}"));
            Fetched::Skipped
        })
    }

    fn try_land_file(&self, job: FileJob) -> Result<Fetched, String> {
        // A file not yet started when the run stops is left for next time,
        // unannounced.
        if self.stopped() {
            return Ok(Fetched::Skipped);
        }
        let FileJob {
            subject: c,
            file_id,
            info,
            name,
            inner,
            rel,
            meta_size,
            modified,
            office,
            sheet,
        } = job;
        let (c, info) = (&c, &info);
        // Resolved before the announcement: no URL means nothing to download,
        // and a file announced as downloading must end in an event.
        let Some(url) = self.download_url(info, file_id)? else {
            return Ok(Fetched::Skipped);
        };

        self.reporter.file_start(&FileStart {
            subject_id: c.id,
            code: c.code.clone(),
            relative_path: rel.clone(),
            filename: name.clone(),
            size_bytes: meta_size,
        });
        let failed = |error: String| {
            self.reporter.file_failed(&FileFailed {
                subject_id: c.id,
                relative_path: rel.clone(),
                error: error.clone(),
            });
            error
        };

        let bytes = self
            .fetch_bytes(&url)
            .map_err(|e| failed(format!("Download failed: {e}.")))?;

        // The original is the library file. Office documents get a derived
        // "deck.pptx.pdf" beside them — never announced, never a database row
        // — and spreadsheets their text, "marks.xlsx.md".
        let (rel, action) = self
            .store(
                c,
                &inner,
                &bytes,
                Some(file_id),
                None,
                SourceDates::file(info),
            )
            .map_err(|e| failed(format!("Could not save the file: {e}.")))?;

        // Office files convert off the scrape thread and enter the manifest
        // only once their PDF lands, so failed conversions retry next sync.
        let mut complete = true;
        if let Some(ext) = office {
            complete = false;
            let manifest_entry = (!modified.is_empty()).then(|| (modified.clone(), meta_size));
            if self.stopped() {
                if action == paths::WriteAction::Updated {
                    super::office_queue::remove_stale_pdf(&self.data_dir, &rel);
                    self.manifest().remove(&file_id.to_string());
                }
            } else {
                self.enqueue_office(super::office_queue::OfficeJob {
                    subject_id: c.id,
                    code: c.code.clone(),
                    name: name.clone(),
                    inner: inner.clone(),
                    rel: rel.clone(),
                    ext,
                    size: bytes.len() as u64,
                    action,
                    file_id: file_id.to_string(),
                    manifest_entry,
                });
            }
        }
        if sheet {
            self.convert_sheet(&c.code, &rel, c.id);
        }
        if complete && !modified.is_empty() {
            self.manifest()
                .insert(file_id.to_string(), (modified, meta_size));
        }
        Ok(Fetched::Saved(rel))
    }

    /// Page through the course's Files listing once at the start of a course.
    /// A failure is stored rather than raised so other phases still run.
    pub(in crate::sync) fn fetch_file_listing(&self, c: &Subject) -> FileListing {
        match self
            .canvas
            .get_all_checked(&format!("/api/v1/courses/{}/files?per_page=100", c.id))
        {
            Ok((entries, complete)) => FileListing::from_pages(entries, complete),
            Err(e) => FileListing::Failed(e.to_string()),
        }
    }

    /// Fetch every file in the course's Files listing that the modules walk
    /// and the link crawl did not reach. Reuses the listing cached at the start
    /// of the course, or logs the remembered failure without requesting again.
    pub(in crate::sync) fn scrape_file_listing(
        &self,
        c: &Subject,
        ctx: &mut CourseCtx,
    ) -> Result<(), String> {
        let fetched;
        let listing: &[serde_json::Value] = match &ctx.files {
            FileListing::Failed(e) => return Err(e.clone()),
            FileListing::Loaded { entries, .. } => entries,
            FileListing::Unfetched => {
                fetched = self
                    .canvas
                    .get_all(&format!("/api/v1/courses/{}/files?per_page=100", c.id))?;
                &fetched
            }
        };
        for info in listing {
            if self.reporter.cancelled() {
                break;
            }
            let Some(id) = info["id"].as_i64() else {
                continue;
            };
            if !ctx.crawl.seen_files.insert(id.to_string()) {
                continue;
            }
            if let Err(e) = self.fetch_described_file(c, id, info, None, ctx) {
                self.reporter
                    .log("warning", &c.code, &format!("file {id}: {e}"));
            }
        }
        Ok(())
    }

    /// Add one entry to `file-manifest.json` as it is on disk now: a download
    /// runs for minutes, and a sync may have saved the manifest meanwhile.
    pub(in crate::sync) fn record_manifest(&self, file_id: i64, entry: (String, u64)) {
        self.edit_manifest(|m| {
            m.insert(file_id.to_string(), entry.clone());
        });
    }

    /// Drop one entry at once, so that its file downloads again even if this
    /// run ends before the manifest is saved.
    pub(in crate::sync) fn forget_download(&self, file_id: i64) {
        self.edit_manifest(|m| {
            m.remove(&file_id.to_string());
        });
    }

    /// `edit` applied to the run's manifest and to the file on disk, under the
    /// manifest lock so no save lands between the read and the write.
    fn edit_manifest(&self, edit: impl Fn(&mut Manifest)) {
        let mut manifest = self.manifest();
        edit(&mut manifest);
        let path = crate::library::paths::file_manifest_path(&self.data_dir);
        let mut on_disk: Manifest = std::fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        edit(&mut on_disk);
        write_manifest(&self.data_dir, &on_disk);
    }

    /// Canvas file URLs redirect to a CDN that rejects our cookie, so prefer
    /// the signed `public_url`. An empty `info.url` must be refused: it would
    /// resolve to the Canvas home page and be saved as the file.
    pub(in crate::sync) fn download_url(
        &self,
        info: &serde_json::Value,
        file_id: i64,
    ) -> Result<Option<String>, String> {
        match self
            .canvas
            .get(&format!("/api/v1/files/{file_id}/public_url"))
        {
            Ok(r) if r.ok() => {
                if let Ok(j) = r.json() {
                    if let Some(u) = j["public_url"].as_str().filter(|u| !u.is_empty()) {
                        return Ok(Some(u.to_string()));
                    }
                }
            }
            Ok(_) => {}
            Err(e @ (CanvasError::Expired(_) | CanvasError::Throttled)) => return Err(e.into()),
            Err(_) => {}
        }
        Ok(info["url"]
            .as_str()
            .filter(|u| !u.is_empty())
            .map(str::to_string))
    }

    /// Errors never carry the URL: a download URL is signed, and these
    /// sentences reach the log and the UI.
    pub(in crate::sync) fn fetch_bytes(&self, url: &str) -> Result<Vec<u8>, String> {
        let r = self.canvas.get(url).map_err(|e| match e {
            CanvasError::Throttled => e.to_string(),
            _ => "could not reach the file server".to_string(),
        })?;
        if !r.ok() {
            return Err(format!("the file server answered HTTP {}", r.status));
        }
        // A login page where a file should be means the session lapsed
        // mid-run; saving it would quietly corrupt the library.
        if r.content_type.contains("text/html") {
            return Err("got HTML instead of the file — session or URL problem".to_string());
        }
        Ok(r.body)
    }
}

/// One file decided and placed, for a download worker to fetch and save.
pub(in crate::sync) struct FileJob {
    subject: Subject,
    file_id: i64,
    info: serde_json::Value,
    name: String,
    inner: String,
    rel: String,
    meta_size: u64,
    modified: String,
    office: Option<&'static str>,
    sheet: bool,
}

impl FileJob {
    pub(in crate::sync) fn code(&self) -> &str {
        &self.subject.code
    }

    /// What its bytes cost in memory, by the size Canvas declares.
    pub(in crate::sync) fn size(&self) -> u64 {
        self.meta_size
    }

    pub(in crate::sync) fn inner(&self) -> &str {
        &self.inner
    }
}
