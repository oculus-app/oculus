//! The real download, once, into a scratch data dir named by
//! `OCULUS_LIBREOFFICE_SCRATCH` (never the live one): fetched, checked,
//! unpacked, started, and a real `.docx` converted with it. Run with
//! `cargo test -p oculus-core --lib managed_copy -- --ignored --nocapture`.

use std::cell::Cell;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Instant;

use super::super::convert::{convert, in_turn};
use super::super::find::describe;
use super::super::managed::{self, Phase, RELEASE};

/// A one-paragraph Word document.
fn docx() -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default();
    for (name, body) in [
        (
            "[Content_Types].xml",
            r#"<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>"#,
        ),
        (
            "_rels/.rels",
            r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#,
        ),
        (
            "word/document.xml",
            r#"<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Converted by the LibreOffice Oculus manages.</w:t></w:r></w:p></w:body></w:document>"#,
        ),
    ] {
        zip.start_file(name, options).unwrap();
        zip.write_all(body.as_bytes()).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn bytes_under(dir: &Path) -> u64 {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => bytes_under(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map_or(0, |m| m.len()),
            _ => 0,
        })
        .sum()
}

#[test]
#[ignore = "downloads about 300 MB from The Document Foundation"]
fn the_managed_copy_downloads_installs_and_converts() {
    let data = PathBuf::from(
        std::env::var_os("OCULUS_LIBREOFFICE_SCRATCH").expect("OCULUS_LIBREOFFICE_SCRATCH"),
    );
    assert!(!data.starts_with(crate::library::paths::data_dir()));
    let release = RELEASE.expect("a platform Oculus downloads for");
    let started = Instant::now();
    let installing = Cell::new(None);
    managed::download(
        &data,
        release,
        &|p| {
            if p.phase == Phase::Installing && installing.get().is_none() {
                installing.set(Some(started.elapsed()));
            }
        },
        &|_| {},
    )
    .unwrap();
    let done = started.elapsed();
    let fetched = installing.get().unwrap_or_default();
    println!(
        "download+verify {fetched:.1?}, unpack+start {:.1?}, total {done:.1?}",
        done - fetched
    );

    let soffice = managed::soffice(&data).unwrap();
    let app = soffice.ancestors().nth(3).unwrap().to_path_buf();
    println!(
        "image {} bytes, app {} bytes",
        release.bytes,
        bytes_under(&app)
    );
    for notice in ["LICENSE", "NOTICE"] {
        assert!(
            app.join("Contents/Resources").join(notice).is_file(),
            "{notice}"
        );
    }
    assert_eq!(
        std::fs::read_dir(managed::dir(&data))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect::<Vec<_>>(),
        ["LibreOffice.app"]
    );
    let seen = describe(Some((soffice.clone(), true)));
    println!("version {:?}", seen.version);
    assert!(seen
        .version
        .as_deref()
        .is_some_and(|v| v.starts_with(release.version)));

    let converting = Instant::now();
    let pdf = in_turn(|| convert(&soffice, &docx(), "docx")).unwrap();
    println!(
        "docx converted in {:.1?}, {} PDF bytes",
        converting.elapsed(),
        pdf.len()
    );
    assert!(pdf.starts_with(b"%PDF"));
}
