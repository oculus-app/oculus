//! The LibreOffice on this machine converting six generated files in one
//! run, a broken one among them, compared with converting each alone. Run with
//! `cargo test -p oculus-core --lib one_run_matches -- --ignored --nocapture`.

use std::io::Write;
use std::path::Path;
use std::time::Instant;

use super::super::convert::{office_files_to_pdf, office_to_pdf};
use crate::test_support::Scratch;

/// A Word document of `pages` pages, each a paragraph naming `word`.
fn docx(word: &str, pages: usize) -> Vec<u8> {
    let body: String = (0..pages)
        .map(|p| {
            let brk = if p + 1 < pages {
                r#"<w:r><w:br w:type="page"/></w:r>"#
            } else {
                ""
            };
            format!(
                "<w:p><w:r><w:t>{word} page {}</w:t></w:r>{brk}</w:p>",
                p + 1
            )
        })
        .collect();
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default();
    for (name, part) in [
        (
            "[Content_Types].xml",
            r#"<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>"#.to_string(),
        ),
        (
            "_rels/.rels",
            r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#.to_string(),
        ),
        (
            "word/document.xml",
            format!(r#"<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}</w:body></w:document>"#),
        ),
    ] {
        zip.start_file(name, options).unwrap();
        zip.write_all(part.as_bytes()).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

/// Page count and power-of-two size class of a PDF: LibreOffice's PDFs
/// differ run to run in timestamps and IDs, never in pages.
fn read(pdf: &[u8]) -> (usize, u32) {
    let doc = lopdf::Document::load_mem(pdf).unwrap();
    (doc.get_pages().len(), pdf.len().ilog2())
}

#[test]
#[ignore = "runs this machine's LibreOffice"]
fn one_run_matches_converting_each_alone() {
    let dir = Scratch::new("office-batch-live");
    let good = docx("Alpha", 2);
    let files: Vec<(&str, &str, Vec<u8>)> = vec![
        ("A/notes.docx", "docx", docx("Alpha", 1)),
        ("B/notes.docx", "docx", docx("Bravo", 3)),
        ("C/broken.docx", "docx", good[..good.len() / 2].to_vec()),
        (
            "D/memo.rtf",
            "rtf",
            br"{\rtf1\ansi Memo one\page Memo two\par}".to_vec(),
        ),
        ("E/long.docx", "docx", docx("Echo", 5)),
        ("F/empty.pptx", "pptx", Vec::new()),
    ];
    for (rel, _, bytes) in &files {
        crate::test_support::write_creating(dir.join(rel), bytes);
    }
    let paths: Vec<_> = files.iter().map(|(rel, ..)| dir.join(rel)).collect();
    let inputs: Vec<(&Path, &str)> = paths
        .iter()
        .zip(&files)
        .map(|(path, (_, ext, _))| (path.as_path(), *ext))
        .collect();

    let started = Instant::now();
    let batch = office_files_to_pdf(&inputs);
    let batch_took = started.elapsed();
    let started = Instant::now();
    let alone: Vec<_> = files
        .iter()
        .map(|(_, ext, bytes)| office_to_pdf(bytes, ext))
        .collect();
    println!(
        "one run {batch_took:.1?}, each alone {:.1?}",
        started.elapsed()
    );

    for (((rel, ..), batch), alone) in files.iter().zip(&batch).zip(&alone) {
        match (batch, alone) {
            (Ok(b), Ok(a)) => {
                let (b, a) = (read(b), read(a));
                println!("{rel}: {} pages, about 2^{} bytes", b.0, b.1);
                assert_eq!(b, a, "{rel}");
            }
            (b, a) => {
                println!(
                    "{rel}: batch {b:?}, alone {a:?}",
                    b = b.as_ref().err(),
                    a = a.as_ref().err()
                );
                assert!(b.is_err() && a.is_err(), "{rel}");
            }
        }
    }
    // Same-named files kept apart: 1 page and 3 pages.
    let pages: Vec<usize> = batch
        .iter()
        .map(|r| r.as_ref().map_or(0, |pdf| read(pdf).0))
        .collect();
    assert_eq!(pages, [1, 3, 0, 2, 5, 1]);
    assert!(batch[2]
        .as_ref()
        .unwrap_err()
        .starts_with("no PDF produced"));
}
