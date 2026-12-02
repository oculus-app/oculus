//! The PDF of an Office file in the agents' workspace, made in
//! `paths::view_cache_dir` rather than beside it: the agent would see a
//! second file appear in its folder. Named `<path hash>-<stamp hash>.pdf`,
//! so an edited file converts again and replaces its stale entry.

use std::fs::Metadata;
use std::path::Path;
use std::time::UNIX_EPOCH;

use sha2::{Digest, Sha256};

use crate::library::paths::{view_cache_dir, view_cache_rel};
use crate::parse::{InFlight, ParseError, CONVERSION_FAILED};
use crate::sync::doc_pdf::Convert;

/// One conversion per entry at a time; a second open waits for the first.
static CONVERTING: InFlight = InFlight::new();

fn hex(parts: &[&[u8]]) -> String {
    let mut hash = Sha256::new();
    for part in parts {
        hash.update((part.len() as u64).to_le_bytes());
        hash.update(part);
    }
    format!("{:x}", hash.finalize())
}

/// The entry's name: the source path's hash, then its size and modified
/// time's.
fn entry_name(rel: &str, meta: &Metadata) -> (String, String) {
    let prefix = hex(&[rel.as_bytes()])[..32].to_string();
    let nanos = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos());
    let stamp = hex(&[&nanos.to_le_bytes(), &meta.len().to_le_bytes()]);
    let name = format!("{prefix}-{}.pdf", &stamp[..16]);
    (prefix, name)
}

/// `rel`'s PDF in the cache, converted from `source` when it is not there
/// yet; returns it data-dir-relative. `converting` is called once, when
/// there is a conversion to wait for. A failure is `CONVERSION_FAILED`.
pub(super) fn pdf(
    data_dir: &Path,
    rel: &str,
    source: &Path,
    meta: &Metadata,
    convert: &Convert<'_>,
    converting: &dyn Fn(),
) -> Result<String, ParseError> {
    let (prefix, name) = entry_name(rel, meta);
    let dir = view_cache_dir(data_dir);
    let target = dir.join(&name);
    let found = format!("{}/{name}", view_cache_rel());
    if target.is_file() {
        return Ok(found);
    }
    converting();
    let _claim = CONVERTING.claim(&target);
    if target.is_file() {
        return Ok(found);
    }
    let failed = || ParseError::Document {
        code: CONVERSION_FAILED.into(),
    };
    let ext = crate::sync::office_ext_of(rel).ok_or_else(failed)?;
    let bytes = std::fs::read(source)
        .map_err(|_| ParseError::Io(format!("not on disk: {}", source.display())))?;
    let made = convert(&bytes, ext).map_err(|e| {
        elog!("[oculus] convert {rel}: {e}");
        failed()
    })?;
    std::fs::create_dir_all(&dir)
        .map_err(|e| ParseError::Io(format!("could not make {}: {e}", dir.display())))?;
    let temp = dir.join(format!(
        ".{name}.{}.tmp",
        crate::runtime::clock::now_nanos()
    ));
    crate::runtime::atomic_write::write(&target, &temp, &made)
        .map_err(|e| ParseError::Io(format!("could not save the converted PDF: {e}")))?;
    remove_stale(&dir, &prefix, &name);
    Ok(found)
}

/// The same source's older entries.
fn remove_stale(dir: &Path, prefix: &str, keep: &str) {
    let stale = format!("{prefix}-");
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with(&stale) && name != keep {
            std::fs::remove_file(entry.path()).ok();
        }
    }
}

/// A PDF directly in the cache, by spelling: what `pdf_view` may open there.
pub fn is_cached_pdf(rel: &str) -> bool {
    rel.strip_prefix(view_cache_rel().as_str())
        .and_then(|r| r.strip_prefix('/'))
        .is_some_and(|name| {
            name.len() > ".pdf".len()
                && name.ends_with(".pdf")
                && !name.starts_with('.')
                && !name.contains(['/', '\\', '\0', ':'])
        })
}
