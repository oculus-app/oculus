use super::super::chapter;
use super::{book, shelf};
use crate::library::files::view::NOT_FOUND;

const CAP: u64 = 1 << 20;

#[test]
fn scripts_handlers_and_unsafe_links_are_stripped() {
    let (dir, rel) = shelf("chapter-safe", &book());
    let got = chapter(&dir, &rel, "c1", CAP).unwrap();
    assert_eq!(got.title, "Sets and logic");
    assert_eq!(got.notice, None);
    let html = got.html.to_ascii_lowercase();
    for gone in [
        "<script",
        "alert(",
        "onload",
        "onclick",
        "javascript:",
        "<iframe",
        "inside",
        "<base",
        "http-equiv",
        "srcset",
        "<?xml",
    ] {
        assert!(!html.contains(gone), "{gone} in {html}");
    }
    assert!(html.starts_with("<!doctype html>"));
    assert!(got
        .html
        .contains(r#"<a href="https://example.com/more">the web</a>"#));
    assert!(got
        .html
        .contains(r#"<img src="https://example.com/remote.png" alt="Remote"/>"#));
    assert!(got.html.contains("Sets &amp; logic"));
    // XHTML's self-closed non-void elements are written open and closed.
    assert!(got.html.contains(r#"<a id="p1"></a>"#), "{}", got.html);
    assert!(got.html.contains("<div></div>"));
    assert!(got.html.contains(r#"<circle r="1"></circle>"#));
}

#[test]
fn pictures_and_stylesheets_are_inlined() {
    let (dir, rel) = shelf("chapter-inline", &book());
    let html = chapter(&dir, &rel, "c1", CAP).unwrap().html;
    assert!(
        html.contains(r#"<img src="data:image/png;base64,"#),
        "{html}"
    );
    // The linked sheet and the inline one, each with its picture.
    assert_eq!(html.matches("<style>").count(), 2, "{html}");
    assert_eq!(
        html.matches(r#"url("data:image/png;base64,"#).count(),
        2,
        "{html}"
    );
    assert!(html.contains("p > em { color: red }"), "{html}");
}

#[test]
fn past_the_cap_pictures_are_left_out_and_it_says_so() {
    let big = vec![b'x'; 4000];
    let mut files: Vec<_> = book()
        .into_iter()
        .filter(|(p, _)| *p != "OEBPS/images/fig.png")
        .collect();
    files.push(("OEBPS/images/fig.png", big));
    let (dir, rel) = shelf("chapter-cap", &files);
    let got = chapter(&dir, &rel, "c1", 3000).unwrap();
    assert_eq!(
        got.notice.as_deref(),
        Some("Some pictures or styles in this chapter were left out: together they are larger than 1 MB.")
    );
    assert!(
        got.html.contains(r#"<img src="../images/fig.png""#),
        "{}",
        got.html
    );
}

#[test]
fn a_chapter_not_in_the_spine_or_archive_is_not_found() {
    let (dir, rel) = shelf("chapter-missing", &book());
    assert_eq!(chapter(&dir, &rel, "c2", CAP), Err(NOT_FOUND.into()));
    assert_eq!(chapter(&dir, &rel, "css", CAP), Err(NOT_FOUND.into()));
    assert!(chapter(&dir, &rel, "c3", CAP)
        .unwrap()
        .html
        .contains("<p>Three</p>"));
}
