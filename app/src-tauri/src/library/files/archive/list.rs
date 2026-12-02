//! `archive_list`: what an archive holds, for its viewer to draw as Drive's
//! list. Folders the archive only implies (`a/b.txt` with no `a/` entry) are
//! listed too, so the tree is whole.

use std::collections::BTreeMap;
use std::io::Read;
use std::path::Path;

use serde::Serialize;

use super::format::{not_an_archive, Format};
use super::names::Name;
use super::walk::{walk, Item, Kind, Visitor, Want};
use crate::library::files::view::{resolve, NOT_FOUND};

/// The most entries one listing holds; the rest is `truncated`.
pub const MAX_LISTED: usize = 10_000;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    /// Sorted by path.
    pub entries: Vec<ListedEntry>,
    /// More than [`MAX_LISTED`] entries: the rest are not listed.
    pub truncated: bool,
    /// Entries whose names could leave their folder (`../x`, `/etc/x`,
    /// `C:\x`): never listed or written.
    pub refused: usize,
    /// Why the entries can't be opened, though their names are listed: a
    /// password, or a compression Oculus can't read.
    pub unsupported: Option<String>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListedEntry {
    /// Normalised, `/`-separated: what `archive_extract` takes.
    pub path: String,
    pub size: u64,
    /// Unix milliseconds.
    pub modified: Option<u64>,
    pub dir: bool,
}

struct Lister {
    entries: BTreeMap<String, ListedEntry>,
    max: usize,
    truncated: bool,
    refused: usize,
    unsupported: Option<String>,
}

impl Lister {
    /// Add `path` and the folders above it; false when the cap is reached.
    fn add(&mut self, path: &str, item: &Item, dir: bool) -> bool {
        let mut parent = path;
        let mut parents = Vec::new();
        while let Some((above, _)) = parent.rsplit_once('/') {
            parents.push(above);
            parent = above;
        }
        for folder in parents.into_iter().rev() {
            if self.entries.contains_key(folder) {
                continue;
            }
            if !self.room() {
                return false;
            }
            self.entries.insert(
                folder.to_string(),
                ListedEntry {
                    path: folder.to_string(),
                    size: 0,
                    modified: None,
                    dir: true,
                },
            );
        }
        if self.entries.contains_key(path) {
            return true;
        }
        if !self.room() {
            return false;
        }
        let entry = ListedEntry {
            path: path.to_string(),
            size: if dir { 0 } else { item.size },
            modified: item.modified,
            dir,
        };
        self.entries.insert(path.to_string(), entry);
        true
    }

    fn room(&mut self) -> bool {
        if self.entries.len() >= self.max {
            self.truncated = true;
        }
        !self.truncated
    }
}

impl Visitor for Lister {
    fn want(&mut self, item: &Item) -> Want {
        let path = match &item.name {
            Name::Plain(path) => path,
            Name::Hidden => return Want::Skip,
            Name::Refused => {
                self.refused += 1;
                return Want::Skip;
            }
        };
        let dir = match item.kind {
            Kind::File => false,
            Kind::Dir => true,
            Kind::Link | Kind::Other => return Want::Skip,
        };
        if let (Some(why), None, false) = (item.locked, &self.unsupported, dir) {
            self.unsupported = Some(why.to_string());
        }
        if self.add(path, item, dir) {
            Want::Skip
        } else {
            Want::Stop
        }
    }

    fn take(&mut self, _: &Item, _: &mut dyn Read) -> Result<bool, String> {
        Ok(true)
    }
}

/// The listing of the archive at data-dir-relative `rel`. Refusals are the
/// guard's codes (`outside-library`, `not-found`), else a sentence.
pub fn list(data_dir: &Path, rel: &str, max: usize) -> Result<Listing, String> {
    let (path, _) = resolve(data_dir, rel)?;
    if !path.is_file() {
        return Err(NOT_FOUND.into());
    }
    let format = Format::of(rel).ok_or_else(|| not_an_archive(rel))?;
    let mut lister = Lister {
        entries: BTreeMap::new(),
        max,
        truncated: false,
        refused: 0,
        unsupported: None,
    };
    walk(&path, format, &Format::stem(rel), &mut lister)?;
    Ok(Listing {
        entries: lister.entries.into_values().collect(),
        truncated: lister.truncated,
        refused: lister.refused,
        unsupported: lister.unsupported,
    })
}

/// What the archive at `relative_path` holds.
#[tauri::command]
pub async fn archive_list(relative_path: String) -> Result<Listing, String> {
    let data_dir = crate::library::paths::data_dir();
    crate::runtime::blocking::run(move || list(&data_dir, &relative_path, MAX_LISTED)).await
}
