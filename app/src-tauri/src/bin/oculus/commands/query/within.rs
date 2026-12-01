//! `--in`: narrowing `search` and `grep` to named library files and folders.

use std::path::Path;

use app_lib::library::layout::{derived_rel, DerivedKind};
use app_lib::library::paths::{doc_pdf_rel, is_sheet, slash_path};

use crate::*;

/// How many files without text a note names before counting the rest.
const NAMED: usize = 5;

/// The files `targets` name, in `files`' order and each once. A target is a
/// library path, or a folder when it ends in `/`. One that names nothing is an
/// error, so a typo can never read as "no matches".
pub(crate) fn files_within(
    files: Vec<LibFile>,
    data_dir: &Path,
    targets: &[String],
) -> Result<Vec<LibFile>, String> {
    if targets.is_empty() {
        return Ok(files);
    }
    let mut wanted = vec![false; files.len()];
    for target in targets {
        let path = library_path(target, data_dir);
        let hits = matching(&files, &path);
        if hits.is_empty() {
            return Err(unmatched(&files, target, &path));
        }
        if !path.ends_with('/') && hits.len() > 1 {
            let list: Vec<&str> = hits
                .iter()
                .map(|&i| files[i].relative_path.as_str())
                .collect();
            return Err(format!(
                "--in {target} matches {} files:\n       {}\n       Name one exactly.",
                list.len(),
                list.join("\n       ")
            ));
        }
        for i in hits {
            wanted[i] = true;
        }
    }
    Ok(files
        .into_iter()
        .zip(wanted)
        .filter_map(|(file, keep)| keep.then_some(file))
        .collect())
}

/// `target` as a `files.relative_path` is spelt. An agent runs in `agents/`,
/// so it may write `../courses/…`, or the file's absolute path.
fn library_path(target: &str, data_dir: &Path) -> String {
    let path = slash_path(target.trim());
    let root = format!("{}/", slash_path(data_dir));
    let mut rest = path.strip_prefix(&root).unwrap_or(&path);
    while let Some(next) = rest.strip_prefix("./").or_else(|| rest.strip_prefix("../")) {
        rest = next;
    }
    rest.to_string()
}

/// Indexes of the files `path` names: as spelt, then ignoring case.
fn matching(files: &[LibFile], path: &str) -> Vec<usize> {
    let tier = |fold: fn(&str) -> String| -> Vec<usize> {
        let path = fold(path);
        (0..files.len())
            .filter(|&i| {
                let rel = &files[i].relative_path;
                if path.ends_with('/') {
                    fold(rel).starts_with(&path)
                } else {
                    fold(rel) == path || derived_names(rel).iter().any(|name| fold(name) == path)
                }
            })
            .collect()
    };
    // A file's own path beats another file's derived one: a student's
    // `notes.md` beside `notes.pdf` means the note.
    let own: Vec<usize> = (0..files.len())
        .filter(|&i| files[i].relative_path == path)
        .collect();
    if !own.is_empty() {
        return own;
    }
    let spelt = tier(str::to_string);
    if spelt.is_empty() {
        tier(str::to_lowercase)
    } else {
        spelt
    }
}

/// The other paths a document's text goes by: its parsed Markdown, and an
/// Office file's converted PDF.
fn derived_names(rel: &str) -> Vec<String> {
    if is_sheet(rel) {
        return vec![app_lib::pages::sheets::md_rel(rel)];
    }
    let Some(pdf) = doc_pdf_rel(rel) else {
        return Vec::new();
    };
    let markdown = derived_rel(&pdf, DerivedKind::Markdown);
    if pdf == rel {
        vec![markdown]
    } else {
        vec![pdf, markdown]
    }
}

fn unmatched(files: &[LibFile], target: &str, path: &str) -> String {
    let folder = format!("{}/", path.to_lowercase());
    if files
        .iter()
        .any(|f| f.relative_path.to_lowercase().starts_with(&folder))
    {
        return format!("--in {target} is a folder — end it with / to search inside it");
    }
    let name = path
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or(path);
    format!(
        "--in {target} names no library file or folder (a --subject narrows which it can \
         name)\n       `oculus files -m {}` to look",
        shell_quote(name)
    )
}

/// A PDF or Office document with no parsed text: neither command can read it.
pub(crate) fn unparsed(file: &LibFile) -> bool {
    file.indexed_pages == 0 && doc_pdf_rel(&file.relative_path).is_some()
}

/// A line naming the unparsed documents among `files`, or None.
pub(crate) fn unparsed_note(files: &[LibFile]) -> Option<String> {
    let bare: Vec<&str> = files
        .iter()
        .filter(|f| unparsed(f))
        .map(|f| f.relative_path.as_str())
        .collect();
    if bare.is_empty() {
        return None;
    }
    let more = match bare.len().saturating_sub(NAMED) {
        0 => String::new(),
        n => format!(", and {n} more"),
    };
    Some(format!(
        "not parsed, so not searched: {}{more}",
        bare[..bare.len().min(NAMED)].join(", ")
    ))
}

/// A line saying how many of `files` ranked search cannot see, or None.
pub(crate) fn unranked_note(files: &[LibFile]) -> Option<String> {
    let count = files
        .iter()
        .filter(|f| doc_pdf_rel(&f.relative_path).is_none())
        .count();
    (count > 0).then(|| {
        format!(
            "{count} of the files --in names are not PDF or Office documents, so `search` \
             does not rank them — use `oculus grep --in`"
        )
    })
}
