//! The result archive: page counts, safe extraction, and finding the content list.

use crate::parse::ParseError;
use crate::providers::ratelimit::Permits;
use std::fs;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// Caps concurrent full-PDF reads and `hayro` page-tree parses so a burst of
/// downloaded PDFs does not spike RAM and CPU all at once.
pub(in crate::parse::mineru) const PAGE_COUNT_PERMITS: usize = 2;

fn page_count_permits() -> &'static Permits {
    static PERMITS: OnceLock<Permits> = OnceLock::new();
    PERMITS.get_or_init(|| Permits::new(PAGE_COUNT_PERMITS))
}

struct PermitGuard<'a>(&'a Permits);

impl Drop for PermitGuard<'_> {
    fn drop(&mut self) {
        self.0.release();
    }
}

pub(in crate::parse::mineru) fn with_page_count_permit<T>(
    permits: &Permits,
    f: impl FnOnce() -> T,
) -> T {
    permits.acquire();
    let _guard = PermitGuard(permits);
    f()
}

/// The renderer's count (`pdf_render::page_count`), which the embedder
/// rasterises against, since `page_no` is the join key. It opens a PDF
/// encrypted with an empty user password.
pub(in crate::parse::mineru) fn page_count(pdf: &Path) -> Result<u32, ParseError> {
    with_page_count_permit(page_count_permits(), || {
        use crate::library::pdf_render::{self, OpenError};
        let document = |code: &str| ParseError::Document { code: code.into() };
        let pages = pdf_render::page_count(pdf).map_err(|error| match error {
            OpenError::Read(message) => {
                ParseError::Io(format!("read {}: {message}", pdf.display()))
            }
            OpenError::Encrypted => document("encrypted-pdf"),
            OpenError::Invalid => document("unreadable-pdf"),
            // What `sync::parse_pdf_reporting` says of any panic on this thread.
            OpenError::Panicked => ParseError::Io("the parser crashed on this file".into()),
        })?;
        if pages == 0 {
            return Err(ParseError::Document {
                code: "empty-pdf".into(),
            });
        }
        Ok(pages)
    })
}

/// How much a result archive may unpack to. A parse's archive holds a
/// content list, a layout JSON and one picture per figure or table, so a
/// thousand-page book stays well inside these; an archive past them is a
/// zip bomb, refused before it fills the disk or memory.
pub(in crate::parse::mineru) struct Limits {
    pub entries: usize,
    pub entry_bytes: u64,
    pub total_bytes: u64,
}

pub(in crate::parse::mineru) const LIMITS: Limits = Limits {
    entries: 20_000,
    entry_bytes: 256 * 1024 * 1024,
    total_bytes: 1024 * 1024 * 1024,
};

// A long book still fits, and one entry can never outgrow the whole.
const _: () = assert!(
    LIMITS.entries >= 10_000
        && LIMITS.entry_bytes <= LIMITS.total_bytes
        && LIMITS.total_bytes <= 4 * 1024 * 1024 * 1024
);

fn oversized() -> ParseError {
    ParseError::Document {
        code: "oversized-result-zip".into(),
    }
}

/// Extract with a zip-slip guard (every member must resolve inside the
/// destination) and within [`LIMITS`].
pub(in crate::parse::mineru) fn safe_extract(
    zip_path: &Path,
    destination: &Path,
) -> Result<(), ParseError> {
    extract_within(zip_path, destination, &LIMITS)
}

/// [`safe_extract`] under `limits`. Sizes are counted as bytes are written,
/// never taken from the archive's own headers, which can lie.
pub(in crate::parse::mineru) fn extract_within(
    zip_path: &Path,
    destination: &Path,
    limits: &Limits,
) -> Result<(), ParseError> {
    fs::create_dir_all(destination)
        .map_err(|e| ParseError::Io(format!("create {}: {e}", destination.display())))?;
    let file = fs::File::open(zip_path)
        .map_err(|e| ParseError::Io(format!("open {}: {e}", zip_path.display())))?;
    let mut archive =
        zip::ZipArchive::new(BufReader::new(file)).map_err(|_| ParseError::Document {
            code: "invalid-result-zip".into(),
        })?;
    if archive.len() > limits.entries {
        return Err(oversized());
    }

    let mut written = 0u64;
    for index in 0..archive.len() {
        let mut member = archive.by_index(index).map_err(|_| ParseError::Document {
            code: "invalid-result-zip".into(),
        })?;
        let name = member.enclosed_name().ok_or(ParseError::Document {
            code: "unsafe-zip-path".into(),
        })?;
        let target = destination.join(&name);
        if !target.starts_with(destination) {
            return Err(ParseError::Document {
                code: "unsafe-zip-path".into(),
            });
        }
        if member.is_dir() {
            fs::create_dir_all(&target)
                .map_err(|e| ParseError::Io(format!("create {}: {e}", target.display())))?;
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| ParseError::Io(format!("create {}: {e}", parent.display())))?;
        }
        let room = limits.entry_bytes.min(limits.total_bytes - written);
        if member.size() > room {
            return Err(oversized());
        }
        let mut out = fs::File::create(&target)
            .map_err(|e| ParseError::Io(format!("create {}: {e}", target.display())))?;
        // One byte past the room is how an overrun shows.
        let copied = std::io::copy(&mut (&mut member).take(room + 1), &mut out)
            .map_err(|e| ParseError::Io(format!("extract {}: {e}", target.display())))?;
        if copied > room {
            drop(out);
            fs::remove_file(&target).ok();
            return Err(oversized());
        }
        written += copied;
    }
    Ok(())
}

/// The first `*_content_list.json` under the extracted result, in stable order.
pub(in crate::parse::mineru) fn find_content_list(root: &Path) -> Option<PathBuf> {
    let mut found = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if path
                .file_name()
                .map(|name| name.to_string_lossy().ends_with("_content_list.json"))
                .unwrap_or(false)
            {
                found.push(path);
            }
        }
    }
    found.sort();
    found.into_iter().next()
}
