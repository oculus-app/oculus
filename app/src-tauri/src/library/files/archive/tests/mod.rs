//! Archives built in the test: zip, tar and gzip with the entries an
//! attacker or a careless tool writes (`../x`, `/etc/x`, `C:\x`, links,
//! `__MACOSX`), in a scratch data dir.

mod extract;
mod list;
mod unpack;

use std::io::{Cursor, Write};
use std::path::Path;

use flate2::write::GzEncoder;
use zip::write::SimpleFileOptions;

use crate::test_support::{write_creating, Scratch};

pub(super) enum Part<'a> {
    File(&'a str, &'a [u8]),
    Dir(&'a str),
    Link(&'a str, &'a str),
}

use Part::{Dir, File, Link};

/// A lab's zip: two files (one in a folder named with a backslash), an
/// explicit folder, macOS's leftovers, the three escapes and a link.
pub(super) fn lab() -> Vec<Part<'static>> {
    vec![
        File("./main.py", b"print('hi')\n"),
        File("docs\\notes.md", b"# Notes\n"),
        Dir("data/"),
        File("__MACOSX/._main.py", b"fork"),
        File(".DS_Store", b"ds"),
        File("src/.cache/x", b"hidden"),
        File("../evil.txt", b"escape"),
        File("/etc/evil.txt", b"absolute"),
        File("C:\\evil.txt", b"drive"),
        Link("passwd", "/etc/passwd"),
    ]
}

pub(super) fn zip_bytes(parts: &[Part<'_>]) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for part in parts {
        match part {
            File(name, body) => {
                zip.start_file(*name, options).unwrap();
                zip.write_all(body).unwrap();
            }
            Dir(name) => zip.add_directory(*name, options).unwrap(),
            Link(name, target) => zip.add_symlink(*name, *target, options).unwrap(),
        }
    }
    zip.finish().unwrap().into_inner()
}

/// Every entry marked encrypted, as a password-protected zip's are.
pub(super) fn locked(mut zip: Vec<u8>) -> Vec<u8> {
    let mut i = 0;
    while i + 10 < zip.len() {
        match &zip[i..i + 4] {
            b"PK\x03\x04" => zip[i + 6] |= 1,
            b"PK\x01\x02" => zip[i + 8] |= 1,
            _ => {}
        }
        i += 1;
    }
    zip
}

/// A tar whose names are written as given, escapes included.
pub(super) fn tar_bytes(parts: &[Part<'_>]) -> Vec<u8> {
    let mut tar = tar::Builder::new(Vec::new());
    for part in parts {
        let mut header = tar::Header::new_gnu();
        let (name, body, kind): (&str, &[u8], _) = match part {
            File(name, body) => (*name, *body, tar::EntryType::Regular),
            Dir(name) => (*name, b"", tar::EntryType::Directory),
            Link(name, target) => {
                header.set_link_name_literal(target).unwrap();
                (*name, b"", tar::EntryType::Symlink)
            }
        };
        let old = header.as_old_mut();
        old.name = [0; 100];
        old.name[..name.len()].copy_from_slice(name.as_bytes());
        header.set_entry_type(kind);
        header.set_size(body.len() as u64);
        header.set_mode(0o644);
        header.set_mtime(1_700_000_000);
        header.set_cksum();
        tar.append(&header, body).unwrap();
    }
    tar.into_inner().unwrap()
}

pub(super) fn gzip(bytes: &[u8]) -> Vec<u8> {
    let mut gz = GzEncoder::new(Vec::new(), flate2::Compression::fast());
    gz.write_all(bytes).unwrap();
    gz.finish().unwrap()
}

/// A data dir with a subject folder `courses/X/Labs/`.
pub(super) fn data(name: &str) -> Scratch {
    let dir = Scratch::new(&format!("archive-{name}"));
    std::fs::create_dir_all(dir.join("courses/X/Labs")).unwrap();
    dir
}

/// `bytes` at data-dir-relative `rel`; returns `rel`.
pub(super) fn put(dir: &Path, rel: &str, bytes: &[u8]) -> String {
    write_creating(dir.join(rel), bytes);
    rel.to_string()
}

/// Every file below `dir`, relative and sorted; empty when it is missing.
pub(super) fn files_below(dir: &Path) -> Vec<String> {
    let mut out = Vec::new();
    let mut pending = vec![dir.to_path_buf()];
    while let Some(at) = pending.pop() {
        for entry in std::fs::read_dir(&at).into_iter().flatten().flatten() {
            let kind = entry.file_type().unwrap();
            if kind.is_dir() {
                pending.push(entry.path());
            } else {
                let rel = entry.path().strip_prefix(dir).unwrap().to_owned();
                out.push(crate::library::paths::slash_path(rel));
            }
        }
    }
    out.sort();
    out
}

#[test]
fn names_are_normalised_or_refused() {
    use super::names::{normalise, Name};
    let plain = |s: &str| Name::Plain(s.to_string());
    assert_eq!(normalise("./a/./b.txt"), plain("a/b.txt"));
    assert_eq!(normalise("a//b/"), plain("a/b"));
    assert_eq!(normalise("docs\\notes.md"), plain("docs/notes.md"));
    for refused in [
        "../evil",
        "a/../../evil",
        "/etc/x",
        "C:\\x",
        "c:x",
        "..\\evil",
        "a\0b",
        "a/b\nc",
    ] {
        assert_eq!(normalise(refused), Name::Refused, "{refused:?}");
    }
    for hidden in [".DS_Store", "__MACOSX/._a", "a/.git/config", "./", ""] {
        assert_eq!(normalise(hidden), Name::Hidden, "{hidden:?}");
    }
}

#[test]
fn formats_and_stems_come_from_the_name() {
    use super::format::Format;
    assert_eq!(Format::of("a/Lab.ZIP"), Some(Format::Zip));
    assert_eq!(Format::of("a.tar"), Some(Format::Tar));
    assert_eq!(Format::of("a.tar.gz"), Some(Format::TarGz));
    assert_eq!(Format::of("a.TGZ"), Some(Format::TarGz));
    assert_eq!(Format::of("data.csv.gz"), Some(Format::Gz));
    assert_eq!(Format::of("a.7z"), None);
    assert_eq!(Format::stem("x/lab 1.tar.gz"), "lab 1");
    assert_eq!(Format::stem("data.csv.gz"), "data.csv");
    assert_eq!(Format::stem(".zip"), "archive");
}
