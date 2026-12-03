use super::super::{office_ext, office_ext_of};
use crate::library::paths;

/// Every format LibreOffice converts well is converted, by type and by name.
#[test]
fn the_added_formats_convert_like_a_docx() {
    for (ct, ext) in [
        ("application/vnd.oasis.opendocument.text", "odt"),
        ("application/vnd.oasis.opendocument.presentation", "odp"),
        ("application/rtf", "rtf"),
        ("text/rtf", "rtf"),
        (
            "application/vnd.openxmlformats-officedocument.presentationml.slideshow",
            "ppsx",
        ),
    ] {
        assert_eq!(office_ext(ct), Some(ext), "{ct}");
    }
    for name in [
        "a.odt", "b.ODP", "c.rtf", "d.pps", "e.ppsx", "f.docx", "g.pptx",
    ] {
        let ext = office_ext_of(name).unwrap_or_else(|| panic!("{name}"));
        assert!(
            name.to_ascii_lowercase().ends_with(&format!(".{ext}")),
            "{name}"
        );
        assert!(paths::is_office(name), "{name}");
        assert_eq!(paths::doc_pdf_rel(name), Some(format!("{name}.pdf")));
    }
    assert_eq!(office_ext_of("deck.ppsx"), Some("ppsx"));
    assert_eq!(office_ext_of("deck.pps"), Some("pps"));
    for name in ["talk.key", "essay.pages", "budget.numbers", "marks.xlsx"] {
        assert_eq!(office_ext_of(name), None, "{name}");
        assert!(!paths::is_office(name), "{name}");
    }
}
