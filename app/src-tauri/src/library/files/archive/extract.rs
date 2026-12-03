//! `archive_extract`: one entry written into the view cache, under
//! `view-cache/archives/<key>/` with its own name and folders, so the
//! frontend's kinds table knows it and it opens through the one opener like
//! any file. The key is the archive's (`view::source_key`: its path, size
//! and modified time), so an unchanged entry is written once and an edited
//! archive's old folder is removed when the new one is made.

use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;

use serde::Serialize;

use super::format::{not_an_archive, Format};
use super::names::{normalise, Name};
use super::walk::{walk, Item, Kind, Visitor, Want};
use super::{shown_cap, MB};
use crate::library::files::view::{
    cache_file, in_view_cache, resolve, source_key, through_link, NOT_FOUND, OUTSIDE,
};
use crate::library::paths::{view_cache_dir, view_cache_rel};
use crate::parse::InFlight;

/// The largest entry written for a viewer.
pub const VIEW_CAP: u64 = 200 * MB;

/// The view cache's folder of archive entries.
const ARCHIVES_DIR: &str = "archives";

/// One write per cached entry at a time; a second open waits for the first.
static EXTRACTING: InFlight = InFlight::new();

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Extracted {
    /// Data-dir-relative, in the view cache.
    pub path: String,
}

/// What the walk found of the wanted entry.
enum Found {
    Nothing,
    Written,
    Refusal(String),
}

struct Finder<'a> {
    wanted: &'a str,
    target: &'a Path,
    cap: u64,
    found: Found,
}

impl Visitor for Finder<'_> {
    fn want(&mut self, item: &Item) -> Want {
        if item.name != Name::Plain(self.wanted.to_string()) {
            return Want::Skip;
        }
        let refusal = match (item.kind, item.locked) {
            (Kind::File, None) if item.size <= self.cap => return Want::Read,
            (Kind::File, None) => too_large(self.wanted, self.cap),
            (Kind::File, Some(why)) => why.to_string(),
            (Kind::Link, _) => format!(
                "{} is a link, which Oculus doesn't follow.",
                shown(self.wanted)
            ),
            (Kind::Dir | Kind::Other, _) => NOT_FOUND.to_string(),
        };
        self.found = Found::Refusal(refusal);
        Want::Stop
    }

    fn take(&mut self, _: &Item, body: &mut dyn Read) -> Result<bool, String> {
        self.found = match write_capped(body, self.target, self.cap)? {
            true => Found::Written,
            false => Found::Refusal(too_large(self.wanted, self.cap)),
        };
        Ok(false)
    }
}

fn shown(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn too_large(path: &str, cap: u64) -> String {
    format!(
        "{} is larger than {}; extract it to open it.",
        shown(path),
        shown_cap(cap)
    )
}

/// `body` at `target` by way of a dot-named temporary beside it (which no
/// reader of the cache opens); false, with nothing left, past `cap` bytes.
fn write_capped(body: &mut dyn Read, target: &Path, cap: u64) -> Result<bool, String> {
    let dir = target.parent().ok_or(NOT_FOUND)?;
    std::fs::create_dir_all(dir).map_err(|e| format!("The view cache can't be written: {e}."))?;
    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let temp = dir.join(format!(
        ".{name}.{}.tmp",
        crate::runtime::clock::now_nanos()
    ));
    let written = (|| {
        let mut out = File::create(&temp)?;
        let copied = std::io::copy(&mut body.take(cap + 1), &mut out)?;
        out.flush()?;
        Ok::<_, std::io::Error>(copied)
    })();
    match written {
        Ok(copied) if copied <= cap => std::fs::rename(&temp, target)
            .map(|()| true)
            .map_err(|e| format!("The view cache can't be written: {e}.")),
        Ok(_) => {
            std::fs::remove_file(&temp).ok();
            Ok(false)
        }
        Err(e) => {
            std::fs::remove_file(&temp).ok();
            Err(format!("The entry can't be read: {e}."))
        }
    }
}

/// `entry` of the archive at `rel`, written into the view cache unless it is
/// there already; returns its data-dir-relative path. Refusals are the
/// guard's codes (`outside-library` for a name that could leave its folder,
/// `not-found`), else a sentence: past `cap`, a password, a link.
pub fn extract(data_dir: &Path, rel: &str, entry: &str, cap: u64) -> Result<Extracted, String> {
    let (archive, _) = resolve(data_dir, rel)?;
    let meta = std::fs::metadata(&archive).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err(NOT_FOUND.into());
    }
    let format = Format::of(rel).ok_or_else(|| not_an_archive(rel))?;
    let wanted = match normalise(entry) {
        Name::Plain(path) => path,
        Name::Hidden => return Err(NOT_FOUND.into()),
        Name::Refused => return Err(OUTSIDE.into()),
    };
    let (prefix, key) = source_key(rel, &meta);
    let found = format!("{}/{ARCHIVES_DIR}/{key}/{wanted}", view_cache_rel());
    // The guard must read it back, and nothing on its way may be a link.
    if !in_view_cache(&found) || through_link(data_dir, &found) {
        return Err(OUTSIDE.into());
    }
    let done = Extracted {
        path: found.clone(),
    };
    match cache_file(data_dir, &found) {
        Ok(_) => return Ok(done),
        Err(e) if e != NOT_FOUND => return Err(e),
        Err(_) => {}
    }
    let target = data_dir.join(&found);
    let _claim = EXTRACTING.claim(&target);
    if target.is_file() {
        return Ok(done);
    }
    let mut finder = Finder {
        wanted: &wanted,
        target: &target,
        cap,
        found: Found::Nothing,
    };
    walk(&archive, format, &Format::stem(rel), &mut finder)?;
    match finder.found {
        Found::Written => {
            remove_stale(&view_cache_dir(data_dir).join(ARCHIVES_DIR), &prefix, &key);
            Ok(done)
        }
        Found::Nothing => Err(NOT_FOUND.into()),
        Found::Refusal(why) => Err(why),
    }
}

/// The same archive's folders from before it last changed.
fn remove_stale(dir: &Path, prefix: &str, keep: &str) {
    let stale = format!("{prefix}-");
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
        if is_dir && name.starts_with(&stale) && name != keep {
            std::fs::remove_dir_all(entry.path()).ok();
        }
    }
}

/// Write `entry` of the archive at `relative_path` into the view cache and
/// return its path, for the frontend to open like any file.
#[tauri::command]
pub async fn archive_extract(relative_path: String, entry: String) -> Result<Extracted, String> {
    let data_dir = crate::library::paths::data_dir();
    crate::runtime::blocking::run(move || extract(&data_dir, &relative_path, &entry, VIEW_CAP))
        .await
}
