//! E-books opened in the app (docs/viewers.md, "Archives and e-books are
//! read in Rust"). `epub_open` reads the package (`package`): the title, the
//! author, and the spine's chapters titled from the table of contents
//! (`toc`, else "Chapter n"); a spine item the archive lacks is skipped with
//! a note. `epub_chapter` returns one chapter's XHTML made safe and whole
//! (`chapter`, `inline`) for the frontend's sandboxed frame, which runs no
//! scripts. A book with DRM (`drm`) lists no chapters. Nothing is parsed or
//! embedded for search.

mod chapter;
mod drm;
mod inline;
mod package;
#[cfg(test)]
mod tests;
mod toc;
mod xml;

use std::path::Path;

use serde::Serialize;

use crate::library::files::archive::shown_cap;
use crate::library::files::view::{resolve, NOT_FOUND};
use package::{opf_path, package, Archive, Package, MAX_PART};

/// The most one chapter's pictures, stylesheets and fonts add once inlined.
pub const CHAPTER_CAP: u64 = 30 * 1024 * 1024;

const DRM: &str = "This book is protected by DRM, so Oculus can't read it.";

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Book {
    /// The package's title, else the file's name.
    pub title: String,
    pub author: Option<String>,
    /// In reading order; empty when `drm`.
    pub chapters: Vec<ChapterEntry>,
    pub drm: bool,
    /// What was skipped and why, one sentence each.
    pub notes: Vec<String>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct ChapterEntry {
    /// The manifest id `epub_chapter` takes.
    pub id: String,
    pub title: String,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Chapter {
    /// A whole HTML document.
    pub html: String,
    pub title: String,
    /// Said when pictures or styles were left out for [`CHAPTER_CAP`].
    pub notice: Option<String>,
}

/// A chapter as the spine and the archive agree on it.
struct Spined {
    entry: ChapterEntry,
    path: String,
}

/// The book's chapters and what was skipped.
fn chapters(archive: &mut Archive, package: &Package) -> (Vec<Spined>, Vec<String>) {
    let titles = toc::titles(archive, package);
    let mut chapters = Vec::new();
    let mut notes = Vec::new();
    for id in &package.spine {
        let Some(item) = package.manifest.get(id) else {
            notes.push(format!(
                "The book's reading order names {id}, which it doesn't list."
            ));
            continue;
        };
        if !matches!(
            item.media_type.as_str(),
            "application/xhtml+xml" | "text/html" | ""
        ) {
            notes.push(format!(
                "{} isn't a page Oculus can show, so it was skipped.",
                item.path
            ));
            continue;
        }
        if !archive.has(&item.path) {
            notes.push(format!(
                "{} is in the book's reading order but missing from the file.",
                item.path
            ));
            continue;
        }
        let title = titles
            .get(&item.path)
            .cloned()
            .unwrap_or_else(|| format!("Chapter {}", chapters.len() + 1));
        chapters.push(Spined {
            entry: ChapterEntry {
                id: id.clone(),
                title,
            },
            path: item.path.clone(),
        });
    }
    (chapters, notes)
}

/// The archive and package of the book at `rel`, through the viewers' guard.
fn load(data_dir: &Path, rel: &str) -> Result<(Archive, Package), String> {
    let (path, _) = resolve(data_dir, rel)?;
    if !path.is_file() {
        return Err(NOT_FOUND.into());
    }
    let mut archive = Archive::open(&path)?;
    let opf = opf_path(&mut archive)?;
    let package = package(&mut archive, &opf)?;
    Ok((archive, package))
}

/// [`Book`] of the EPUB at `rel`. Refusals are the guard's codes
/// (`outside-library`, `not-found`), else a sentence.
pub fn open(data_dir: &Path, rel: &str) -> Result<Book, String> {
    let (mut archive, package) = load(data_dir, rel)?;
    let name = rel.rsplit('/').next().unwrap_or(rel);
    let title = package.title.clone().unwrap_or_else(|| {
        name.rsplit_once('.')
            .map_or(name, |(stem, _)| stem)
            .to_string()
    });
    if drm::protected(&mut archive) {
        return Ok(Book {
            title,
            author: package.author,
            chapters: Vec::new(),
            drm: true,
            notes: Vec::new(),
        });
    }
    let (chapters, notes) = chapters(&mut archive, &package);
    Ok(Book {
        title,
        author: package.author.clone(),
        chapters: chapters.into_iter().map(|c| c.entry).collect(),
        drm: false,
        notes,
    })
}

/// The chapter `id` of the EPUB at `rel`, inlined within `cap`.
pub fn chapter(data_dir: &Path, rel: &str, id: &str, cap: u64) -> Result<Chapter, String> {
    let (mut archive, package) = load(data_dir, rel)?;
    if drm::protected(&mut archive) {
        return Err(DRM.into());
    }
    let (chapters, _) = chapters(&mut archive, &package);
    let found = chapters
        .into_iter()
        .find(|c| c.entry.id == id)
        .ok_or(NOT_FOUND)?;
    let bytes = archive
        .read(&found.path, MAX_PART.min(cap))
        .ok_or_else(|| {
            format!(
                "{} is larger than {}, so Oculus can't show it.",
                found.entry.title,
                shown_cap(cap)
            )
        })?;
    let xhtml = String::from_utf8_lossy(&bytes).into_owned();
    let mut inliner = inline::Inliner {
        archive: &mut archive,
        package: &package,
        budget: cap,
        over: false,
    };
    let html = chapter::rewrite(&xhtml, &found.path, &mut inliner);
    let notice = inliner.over.then(|| {
        format!(
            "Some pictures or styles in this chapter were left out: together they are larger than {}.",
            shown_cap(cap)
        )
    });
    Ok(Chapter {
        html,
        title: found.entry.title,
        notice,
    })
}

/// The title, author and chapters of the EPUB at `relative_path`.
#[tauri::command]
pub async fn epub_open(relative_path: String) -> Result<Book, String> {
    let data_dir = crate::library::paths::data_dir();
    crate::runtime::blocking::run(move || open(&data_dir, &relative_path)).await
}

/// One chapter of the EPUB at `relative_path`, by its id from `epub_open`.
#[tauri::command]
pub async fn epub_chapter(relative_path: String, id: String) -> Result<Chapter, String> {
    let data_dir = crate::library::paths::data_dir();
    crate::runtime::blocking::run(move || chapter(&data_dir, &relative_path, &id, CHAPTER_CAP))
        .await
}
