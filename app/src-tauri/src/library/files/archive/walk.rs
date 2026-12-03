//! One pass over an archive's entries for every caller. A zip is read by its
//! central directory, each entry opened only when the visitor asks; a tar
//! (gzipped or not) is streamed, so it is read to the end or to a stop; a
//! lone gzip is one entry named by the archive's stem.

use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

use flate2::read::MultiGzDecoder;
use zip::CompressionMethod;

use super::format::Format;
use super::names::{normalise, Name};

pub(super) const PASSWORD: &str =
    "This archive is password-protected, so Oculus can't open what's inside.";
pub(super) const COMPRESSION: &str =
    "This archive is compressed in a way Oculus can't read (only zip's stored and deflated entries are).";
/// A 0-byte file, such as a download that never finished.
pub(super) const EMPTY: &str = "The file is empty (0 bytes), so there's nothing inside it.";
/// A zip with no readable central directory: cut short, damaged, or not a zip.
pub(super) const DAMAGED: &str =
    "The archive can't be read: it's damaged or cut short, or it isn't really a zip.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Kind {
    File,
    Dir,
    Link,
    /// A device, a pipe, or a sparse file: never listed or written.
    Other,
}

#[derive(Debug)]
pub(super) struct Item {
    /// The archive's own spelling, for the sentences.
    pub raw: String,
    pub name: Name,
    pub kind: Kind,
    /// Uncompressed bytes as the archive states them; a lone gzip's is its
    /// trailer's, which wraps at 4 GiB.
    pub size: u64,
    /// Unix milliseconds.
    pub modified: Option<u64>,
    /// Why the entry's bytes can't be read: [`PASSWORD`] or [`COMPRESSION`].
    pub locked: Option<&'static str>,
}

pub(super) enum Want {
    Skip,
    Read,
    Stop,
}

pub(super) trait Visitor {
    fn want(&mut self, item: &Item) -> Want;
    /// The bytes of an entry `want` asked for; `Ok(false)` stops the walk.
    fn take(&mut self, item: &Item, body: &mut dyn Read) -> Result<bool, String>;
}

/// Visit every entry of the archive at `path`, in the archive's order.
pub(super) fn walk(
    path: &Path,
    format: Format,
    stem: &str,
    visitor: &mut dyn Visitor,
) -> Result<(), String> {
    let file = File::open(path).map_err(|e| format!("The archive can't be opened: {e}."))?;
    if file.metadata().is_ok_and(|meta| meta.len() == 0) {
        return Err(EMPTY.into());
    }
    match format {
        Format::Zip => walk_zip(file, visitor),
        Format::Tar => walk_tar(BufReader::new(file), visitor),
        Format::TarGz => walk_tar(MultiGzDecoder::new(BufReader::new(file)), visitor),
        Format::Gz => walk_gz(file, stem, visitor),
    }
}

fn unreadable(e: impl std::fmt::Display) -> String {
    format!("The archive can't be read: {e}.")
}

fn walk_zip(file: File, visitor: &mut dyn Visitor) -> Result<(), String> {
    let mut zip = zip::ZipArchive::new(BufReader::new(file)).map_err(|e| match e {
        zip::result::ZipError::InvalidArchive(_) => DAMAGED.to_string(),
        e => unreadable(e),
    })?;
    for index in 0..zip.len() {
        let item = {
            let entry = zip.by_index_raw(index).map_err(unreadable)?;
            let kind = if entry.is_symlink() {
                Kind::Link
            } else if entry.is_dir() {
                Kind::Dir
            } else {
                Kind::File
            };
            let locked = if entry.encrypted() {
                Some(PASSWORD)
            } else if matches!(
                entry.compression(),
                CompressionMethod::Stored | CompressionMethod::Deflated
            ) {
                None
            } else {
                Some(COMPRESSION)
            };
            Item {
                raw: entry.name().to_string(),
                name: normalise(entry.name()),
                kind,
                size: entry.size(),
                modified: entry.last_modified().and_then(zip_ms),
                locked,
            }
        };
        match visitor.want(&item) {
            Want::Skip => continue,
            Want::Stop => break,
            Want::Read => {
                let mut body = zip.by_index(index).map_err(unreadable)?;
                if !visitor.take(&item, &mut body)? {
                    break;
                }
            }
        }
    }
    Ok(())
}

/// A zip's DOS time, which carries no zone: read as this machine's.
fn zip_ms(time: zip::DateTime) -> Option<u64> {
    use chrono::{Local, NaiveDate, TimeZone};
    let naive =
        NaiveDate::from_ymd_opt(time.year().into(), time.month().into(), time.day().into())?
            .and_hms_opt(
                time.hour().into(),
                time.minute().into(),
                time.second().into(),
            )?;
    let ms = Local
        .from_local_datetime(&naive)
        .earliest()?
        .timestamp_millis();
    u64::try_from(ms).ok()
}

fn walk_tar(reader: impl Read, visitor: &mut dyn Visitor) -> Result<(), String> {
    let mut archive = tar::Archive::new(reader);
    for entry in archive.entries().map_err(unreadable)? {
        let mut entry = entry.map_err(unreadable)?;
        let header = entry.header();
        let kind = match header.entry_type() {
            tar::EntryType::Regular | tar::EntryType::Continuous => Kind::File,
            tar::EntryType::Directory => Kind::Dir,
            tar::EntryType::Symlink | tar::EntryType::Link => Kind::Link,
            _ => Kind::Other,
        };
        let modified = header
            .mtime()
            .ok()
            .filter(|secs| *secs > 0)
            .map(|secs| secs.saturating_mul(1000));
        let raw = String::from_utf8_lossy(&entry.path_bytes()).into_owned();
        let item = Item {
            name: normalise(&raw),
            raw,
            kind,
            size: entry.size(),
            modified,
            locked: None,
        };
        match visitor.want(&item) {
            Want::Skip => continue,
            Want::Stop => break,
            Want::Read => {
                if !visitor.take(&item, &mut entry)? {
                    break;
                }
            }
        }
    }
    Ok(())
}

fn walk_gz(mut file: File, stem: &str, visitor: &mut dyn Visitor) -> Result<(), String> {
    let meta = file.metadata().map_err(unreadable)?;
    let item = Item {
        raw: stem.to_string(),
        name: normalise(stem),
        kind: Kind::File,
        size: gzip_size(&mut file).unwrap_or(0),
        modified: crate::library::drive::listing::modified_ms(&meta),
        locked: None,
    };
    match visitor.want(&item) {
        Want::Read => {
            file.seek(SeekFrom::Start(0)).map_err(unreadable)?;
            visitor.take(&item, &mut MultiGzDecoder::new(BufReader::new(file)))?;
        }
        Want::Skip | Want::Stop => {}
    }
    Ok(())
}

/// The gzip trailer's ISIZE: the last member's size modulo 4 GiB.
fn gzip_size(file: &mut File) -> Option<u64> {
    if file.metadata().ok()?.len() < 18 {
        return None;
    }
    file.seek(SeekFrom::End(-4)).ok()?;
    let mut size = [0u8; 4];
    file.read_exact(&mut size).ok()?;
    Some(u32::from_le_bytes(size).into())
}
