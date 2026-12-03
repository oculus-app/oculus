//! `archive_extract_all` (Extract here): an archive in the student's own
//! folders unpacked beside it, into a new folder named by its stem (` (2)`
//! when taken, as Drive names copies); a lone gzip becomes its one file.
//! Entries are written one by one under Drive's guards: a name that could
//! leave the folder, a link, a file past the per-entry cap and one that
//! can't be read are skipped and listed; a dot-name is left out; the total
//! cap stops the unpacking and says so, keeping what was written. Then
//! Drive's reconcile makes the rows and `drive-changed` refreshes the lists.

use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;

use serde::Serialize;
use tauri::AppHandle;

use super::format::{not_an_archive, Format};
use super::names::Name;
use super::walk::{walk, Item, Kind, Visitor, Want};
use super::{shown_cap, MB};
use crate::library::drive::ops::commands::announce;
use crate::library::drive::ops::error::{shown, DriveError, DriveResult};
use crate::library::drive::ops::events::DriveChange;
use crate::library::drive::ops::guard::{drive_target, own_entry, parent_rel};
use crate::library::drive::ops::names::{entry_name, free_name};
use crate::library::drive::ops::reconcile::reconcile_own_files_at;
use crate::library::drive::ops::rows::home_code;
use crate::library::files::uploads::ImportedFile;
use crate::library::files::view::through_link;
use crate::library::layout;

/// How much Extract here writes.
pub struct Caps {
    /// One entry; a larger one is skipped.
    pub entry: u64,
    /// Everything; past it the unpacking stops.
    pub total: u64,
}

impl Caps {
    pub const DEFAULT: Caps = Caps {
        entry: 1024 * MB,
        total: 2048 * MB,
    };
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Unpacked {
    /// What Extract here made, data-dir-relative: the new folder, or a lone
    /// gzip's file.
    pub path: String,
    /// Files written.
    pub files: usize,
    pub skipped: Vec<Skipped>,
    /// The total cap's sentence when it stopped the unpacking, or the
    /// archive's when it broke off: what was written stays.
    pub stopped: Option<String>,
    /// The rows Drive's reconcile made, for the frontend to start their
    /// parses as `reconcileOwnFiles` does.
    pub added: Vec<ImportedFile>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Skipped {
    /// The entry as the archive spells it.
    pub entry: String,
    pub why: String,
}

struct Unpacker<'a> {
    /// The folder entries land in.
    root: &'a Path,
    /// A lone gzip's file name in `root`, for its one entry.
    single: Option<&'a str>,
    caps: &'a Caps,
    written: u64,
    files: usize,
    skipped: Vec<Skipped>,
    stopped: Option<String>,
}

impl Unpacker<'_> {
    fn skip(&mut self, item: &Item, why: impl Into<String>) -> Want {
        self.skipped.push(Skipped {
            entry: item.raw.clone(),
            why: why.into(),
        });
        Want::Skip
    }

    fn too_large(&self) -> String {
        format!(
            "It is larger than {}, so it was left out.",
            shown_cap(self.caps.entry)
        )
    }

    fn stop(&mut self) {
        self.stopped = Some(format!(
            "Stopped at {}: the rest of the archive was not unpacked.",
            shown_cap(self.caps.total)
        ));
    }

    /// Where `path` lands, or `None` when a link is on its way there.
    fn target(&self, path: &str) -> Option<std::path::PathBuf> {
        match self.single {
            Some(name) => Some(self.root.join(name)),
            None => (!through_link(self.root, path)).then(|| self.root.join(path)),
        }
    }
}

impl Visitor for Unpacker<'_> {
    fn want(&mut self, item: &Item) -> Want {
        let path = match &item.name {
            Name::Plain(path) => path.clone(),
            Name::Hidden => return Want::Skip,
            Name::Refused => return self.skip(item, "Its name leads outside the folder."),
        };
        match item.kind {
            Kind::File => {}
            Kind::Link => return self.skip(item, "It is a link, which Oculus doesn't follow."),
            Kind::Other => return self.skip(item, "It isn't a file."),
            Kind::Dir => {
                if let Some(dir) = self.single.is_none().then(|| self.target(&path)).flatten() {
                    if let Err(e) = std::fs::create_dir_all(dir) {
                        return self.skip(item, format!("It couldn't be made: {e}."));
                    }
                }
                return Want::Skip;
            }
        }
        if let Some(why) = item.locked {
            return self.skip(item, why);
        }
        if item.size > self.caps.entry {
            let why = self.too_large();
            return self.skip(item, why);
        }
        if self.written.saturating_add(item.size) > self.caps.total {
            self.stop();
            return Want::Stop;
        }
        Want::Read
    }

    fn take(&mut self, item: &Item, body: &mut dyn Read) -> Result<bool, String> {
        let Name::Plain(path) = &item.name else {
            return Ok(true);
        };
        let Some(target) = self.target(path) else {
            self.skip(item, "Its name leads outside the folder.");
            return Ok(true);
        };
        let limit = self.caps.entry.min(self.caps.total - self.written);
        match write_new(body, &target, limit) {
            Ok(Some(bytes)) => {
                self.written += bytes;
                self.files += 1;
                Ok(true)
            }
            Ok(None) if limit < self.caps.entry => {
                self.stop();
                Ok(false)
            }
            Ok(None) => {
                let why = self.too_large();
                self.skip(item, why);
                Ok(true)
            }
            Err(why) => {
                self.skip(item, why);
                Ok(true)
            }
        }
    }
}

/// `body` as a new file at `target`, its folders made; `None`, with the file
/// removed, past `limit` bytes. An existing file is never replaced.
fn write_new(body: &mut dyn Read, target: &Path, limit: u64) -> Result<Option<u64>, String> {
    if let Some(dir) = target.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("Its folder couldn't be made: {e}."))?;
    }
    let mut out: File = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(target)
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => "Another entry has the same name.".to_string(),
            _ => format!("It couldn't be written: {e}."),
        })?;
    let copied = std::io::copy(&mut body.take(limit + 1), &mut out).and_then(|n| {
        out.flush()?;
        Ok(n)
    });
    match copied {
        Ok(n) if n <= limit => Ok(Some(n)),
        Ok(_) => {
            drop(out);
            std::fs::remove_file(target).ok();
            Ok(None)
        }
        Err(e) => {
            drop(out);
            std::fs::remove_file(target).ok();
            Err(format!("It couldn't be read: {e}."))
        }
    }
}

/// Unpack the archive at `rel` (an own file) beside it. Refused as Drive
/// refuses: a synced or hidden archive is `read_only`. `added` is empty: the
/// command fills it once the rows are made.
pub fn unpack(data_dir: &Path, rel: &str, caps: &Caps) -> DriveResult<Unpacked> {
    let archive = own_entry(data_dir, rel)?;
    if archive.dir {
        return Err(DriveError::invalid_name(not_an_archive(rel)));
    }
    let format = Format::of(rel).ok_or_else(|| DriveError::invalid_name(not_an_archive(rel)))?;
    let parent = drive_target(data_dir, parent_rel(rel))?;
    let lone = format == Format::Gz;
    let pick = |name: &str| free_name(&parent.path, name, !lone, |_| false);
    let name = pick(&entry_name(&Format::stem(rel)));
    let name = if parent.keeps_name(&name) {
        pick(&format!("{name} copy"))
    } else {
        name
    };
    let made_rel = parent.child_rel(&name);
    if !layout::own_path_ok(&made_rel) {
        return Err(DriveError::read_only(&made_rel));
    }
    let made = data_dir.join(&made_rel);
    if !lone {
        std::fs::create_dir(&made)?;
    }
    let mut unpacker = Unpacker {
        root: if lone { &parent.path } else { &made },
        single: lone.then_some(name.as_str()),
        caps,
        written: 0,
        files: 0,
        skipped: Vec::new(),
        stopped: None,
    };
    let walked = walk(&archive.path, format, &Format::stem(rel), &mut unpacker);
    let nothing = unpacker.files == 0;
    let failure = match (&walked, unpacker.skipped.first()) {
        (Err(e), _) if nothing => Some(e.clone()),
        (Ok(()), Some(first)) if nothing && unpacker.stopped.is_none() => Some(first.why.clone()),
        _ => None,
    };
    if let Some(why) = failure {
        if !lone {
            std::fs::remove_dir_all(&made).ok();
        }
        return Err(DriveError::io(format!(
            "Nothing in {} could be unpacked. {why}",
            shown(rel)
        )));
    }
    if let Err(e) = walked {
        unpacker.stopped = Some(e);
    }
    Ok(Unpacked {
        path: made_rel,
        files: unpacker.files,
        skipped: unpacker.skipped,
        stopped: unpacker.stopped,
        added: Vec::new(),
    })
}

/// The rows for what was unpacked, by Drive's reconcile of its home; the
/// rows and renamed drawings it made, or nothing when it failed (the
/// frontend's own reconcile catches up).
pub(super) async fn reconcile(
    data_dir: &Path,
    pool: &sqlx::SqlitePool,
    made: &str,
) -> (
    Vec<ImportedFile>,
    Vec<crate::library::drive::ops::events::Moved>,
) {
    let Some(home) = layout::home_of(made) else {
        return (Vec::new(), Vec::new());
    };
    let code = match home_code(pool, home).await {
        Ok(Some(code)) => code,
        Ok(None) => return (Vec::new(), Vec::new()),
        Err(e) => {
            elog!(
                "[oculus] extract here: no subject for {made}: {}",
                e.message
            );
            return (Vec::new(), Vec::new());
        }
    };
    match reconcile_own_files_at(data_dir, pool, &code).await {
        Ok((_, inserted, moved)) => (inserted, moved),
        Err(e) => {
            elog!("[oculus] extract here: reconcile {code}: {}", e.message);
            (Vec::new(), Vec::new())
        }
    }
}

/// Unpack the archive at `relative_path` beside it, make the rows and
/// announce them on `drive-changed`. Refuses with a JSON `DriveError`.
#[tauri::command]
pub async fn archive_extract_all(
    app: AppHandle,
    relative_path: String,
) -> Result<Unpacked, String> {
    let data_dir = crate::library::paths::data_dir();
    let dir = data_dir.clone();
    let mut unpacked = tokio::task::spawn_blocking(move || {
        unpack(&dir, &relative_path, &Caps::DEFAULT).map_err(String::from)
    })
    .await
    .map_err(|e| String::from(DriveError::io(e.to_string())))??;
    let pool = crate::db::store::open_pool()
        .await
        .map_err(|e| String::from(DriveError::io(e)))?;
    let (added, moved) = reconcile(&data_dir, &pool, &unpacked.path).await;
    let change = DriveChange {
        added: std::iter::once(unpacked.path.clone())
            .chain(added.iter().map(|f| f.relative_path.clone()))
            .collect(),
        moved,
        ..DriveChange::default()
    };
    announce(&app, &pool, change).await;
    pool.close().await;
    unpacked.added = added;
    Ok(unpacked)
}
