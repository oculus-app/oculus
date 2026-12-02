use super::super::xml::{dir_of, resolve};
use super::super::{open, ChapterEntry};
use super::{book, shelf, with, CONTAINER, OPF};
use crate::library::files::view::{NOT_FOUND, OUTSIDE};

fn titles(chapters: &[ChapterEntry]) -> Vec<(&str, &str)> {
    chapters
        .iter()
        .map(|c| (c.id.as_str(), c.title.as_str()))
        .collect()
}

#[test]
fn a_book_lists_its_spine_titled_by_its_nav_and_skips_what_is_missing() {
    let (dir, rel) = shelf("open", &book());
    let opened = open(&dir, &rel).unwrap();
    assert_eq!(opened.title, "Discrete Maths & Logic");
    assert_eq!(opened.author.as_deref(), Some("Ada Lovelace"));
    assert!(!opened.drm);
    // c2 is in the spine but not the archive; c3 has no title in the toc.
    assert_eq!(
        titles(&opened.chapters),
        [("c1", "Sets and logic"), ("c3", "Chapter 2")]
    );
    assert_eq!(
        opened.notes,
        ["OEBPS/text/c2.xhtml is in the book's reading order but missing from the file."]
    );
}

/// Each chapter carries its archive path, so a link resolved against the
/// chapter it is in names the chapter it leads to whatever the ids are.
#[test]
fn a_chapter_names_its_file_so_a_link_finds_it_whatever_its_id() {
    let opf = r#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <manifest>
    <item id="item7" href="Text/ch05.xhtml" media-type="application/xhtml+xml"/>
    <item id="x-1" href="Text/Part%202/ch06.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="item7"/><itemref idref="x-1"/></spine>
</package>"#;
    let page = b"<html xmlns=\"http://www.w3.org/1999/xhtml\"><body/></html>".to_vec();
    let files = vec![
        ("mimetype", b"application/epub+zip".to_vec()),
        ("META-INF/container.xml", CONTAINER.into()),
        ("OEBPS/content.opf", opf.into()),
        ("OEBPS/Text/ch05.xhtml", page.clone()),
        ("OEBPS/Text/Part 2/ch06.xhtml", page),
    ];
    let (dir, rel) = shelf("arbitrary-ids", &files);
    let chapters = open(&dir, &rel).unwrap().chapters;
    let paths: Vec<_> = chapters
        .iter()
        .map(|c| (c.id.as_str(), c.path.as_str()))
        .collect();
    assert_eq!(
        paths,
        [
            ("item7", "OEBPS/Text/ch05.xhtml"),
            ("x-1", "OEBPS/Text/Part 2/ch06.xhtml")
        ]
    );
    let (five, six) = (&chapters[0].path, &chapters[1].path);
    assert_eq!(
        resolve(dir_of(five), "Part%202/ch06.xhtml#sec2").as_ref(),
        Some(six)
    );
    assert_eq!(resolve(dir_of(six), "../ch05.xhtml").as_ref(), Some(five));
}

#[test]
fn without_a_nav_the_ncx_titles_the_chapters() {
    let opf = OPF.replace(r#" properties="nav""#, "");
    let (dir, rel) = shelf("ncx", &with("OEBPS/content.opf", Some(&opf)));
    let opened = open(&dir, &rel).unwrap();
    assert_eq!(
        titles(&opened.chapters),
        [("c1", "From the NCX"), ("c3", "Chapter 2")]
    );
}

#[test]
fn a_book_without_its_package_says_so() {
    let (dir, rel) = shelf("no-container", &with("META-INF/container.xml", None));
    let error = open(&dir, &rel).unwrap_err();
    assert!(error.contains("container.xml"), "{error}");
    let (dir, rel) = shelf("no-opf", &with("OEBPS/content.opf", None));
    let error = open(&dir, &rel).unwrap_err();
    assert!(error.contains("OEBPS/content.opf is missing"), "{error}");
}

#[test]
fn drm_is_detected_and_font_obfuscation_is_not_drm() {
    let encrypted = r#"<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
        xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
      <enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
      <enc:CipherData><enc:CipherReference URI="OEBPS/text/chapter%201.xhtml"/></enc:CipherData></enc:EncryptedData>
    </encryption>"#;
    let (dir, rel) = shelf("drm", &with("META-INF/encryption.xml", Some(encrypted)));
    let opened = open(&dir, &rel).unwrap();
    assert!(opened.drm);
    assert!(opened.chapters.is_empty());
    assert_eq!(opened.title, "Discrete Maths & Logic");
    assert_eq!(
        super::super::chapter(&dir, &rel, "c1", 1 << 20).unwrap_err(),
        super::super::DRM
    );

    let fonts = encrypted.replace(
        "http://www.w3.org/2001/04/xmlenc#aes128-cbc",
        "http://www.idpf.org/2008/embedding",
    );
    let (dir, rel) = shelf("fonts", &with("META-INF/encryption.xml", Some(&fonts)));
    let opened = open(&dir, &rel).unwrap();
    assert!(!opened.drm);
    assert_eq!(opened.chapters.len(), 2);
}

#[test]
fn only_what_a_viewer_may_open_is_read() {
    let (dir, _) = shelf("guard", &book());
    assert_eq!(open(&dir, "../book.epub"), Err(OUTSIDE.into()));
    assert_eq!(open(&dir, ".oculus/book.epub"), Err(OUTSIDE.into()));
    assert_eq!(
        open(&dir, "courses/X/Books/gone.epub"),
        Err(NOT_FOUND.into())
    );
}
