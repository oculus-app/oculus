use std::time::{Duration, SystemTime};

use super::super::{Face, FileView};
use super::{data, names, open, output};
use crate::test_support::write_creating;

fn face(seen: Result<FileView, String>) -> Face {
    seen.unwrap().face
}

#[test]
fn a_spreadsheet_with_no_row_opens_as_its_text_and_writes_nothing() {
    let dir = data("sheet");
    write_creating(
        dir.join("courses/X/Notes/marks.xlsx"),
        crate::pages::sheets::tests::workbook(),
    );
    write_creating(dir.join(output("marks.csv")), "Name,Mark\nAda,9\n");
    let Face::Markdown { text } = face(open(&dir, "courses/X/Notes/marks.xlsx")) else {
        panic!("not markdown");
    };
    assert!(text.starts_with("# marks.xlsx"), "{text}");
    assert!(text.contains("## Marks"), "{text}");
    assert!(text.contains("| Ada |"), "{text}");
    assert_eq!(
        face(open(&dir, &output("marks.csv"))),
        Face::Markdown {
            text: "# marks.csv\n\n## marks.csv\n\n| Name | Mark |\n| --- | --- |\n| Ada | 9 |\n"
                .into()
        }
    );
    assert_eq!(names(&dir.join("courses/X/Notes")), ["marks.xlsx"]);
    assert_eq!(names(&dir.join(output(""))), ["marks.csv", "plot.txt"]);
}

#[test]
fn a_library_sheet_reads_its_text_while_it_is_no_older_than_the_sheet() {
    let dir = data("sheet-md");
    write_creating(dir.join("courses/X/Notes/m.csv"), "a,b\n1,2\n");
    write_creating(dir.join("courses/X/Notes/m.csv.md"), "kept text");
    let md = dir.join("courses/X/Notes/m.csv.md");
    let later = SystemTime::now() + Duration::from_secs(5);
    std::fs::File::options()
        .write(true)
        .open(&md)
        .unwrap()
        .set_modified(later)
        .unwrap();
    assert_eq!(
        face(open(&dir, "courses/X/Notes/m.csv")),
        Face::Markdown {
            text: "kept text".into()
        }
    );
    // The sheet edited after its text: built again in memory.
    std::fs::File::options()
        .write(true)
        .open(dir.join("courses/X/Notes/m.csv"))
        .unwrap()
        .set_modified(later + Duration::from_secs(5))
        .unwrap();
    let Face::Markdown { text } = face(open(&dir, "courses/X/Notes/m.csv")) else {
        panic!("not markdown");
    };
    assert!(text.contains("| a | b |"), "{text}");
    assert_eq!(std::fs::read_to_string(&md).unwrap(), "kept text");
}

#[test]
fn an_unreadable_spreadsheet_is_its_code() {
    let dir = data("sheet-bad");
    write_creating(dir.join(output("junk.xlsx")), "not a workbook");
    assert_eq!(
        open(&dir, &output("junk.xlsx")),
        Err("sheet-unreadable".to_string())
    );
}

#[test]
fn small_utf8_is_text_and_anything_else_is_none() {
    let dir = data("text");
    write_creating(dir.join(output("run.log")), "step 1\nstep 2\n");
    write_creating(dir.join(output("zero.bin")), b"a\0b");
    write_creating(dir.join(output("latin.txt")), b"caf\xE9");
    write_creating(dir.join(output("big.txt")), "a".repeat(1024 * 1024 + 1));
    write_creating(dir.join(output("plain.pdf")), "%PDF-1.4 ascii only");
    let seen = open(&dir, &output("run.log")).unwrap();
    assert_eq!(seen.face, Face::Text);
    assert_eq!(seen.size, 14);
    assert!(seen.modified.is_some());
    for name in ["zero.bin", "latin.txt", "big.txt", "plain.pdf"] {
        assert_eq!(face(open(&dir, &output(name))), Face::None, "{name}");
    }
    assert_eq!(
        open(&dir, &output("missing.txt")),
        Err("not-found".to_string())
    );
}

#[test]
fn the_view_serialises_as_the_frontend_reads_it() {
    let json = |face: Face| {
        serde_json::to_value(FileView {
            size: 3,
            modified: Some(7),
            face,
        })
        .unwrap()
    };
    assert_eq!(
        json(Face::Pdf {
            path: "a.docx.pdf".into()
        }),
        serde_json::json!({ "size": 3, "modified": 7, "face": { "type": "pdf", "path": "a.docx.pdf" } })
    );
    assert_eq!(
        json(Face::Markdown { text: "# t".into() })["face"],
        serde_json::json!({ "type": "markdown", "text": "# t" })
    );
    assert_eq!(
        json(Face::Text)["face"],
        serde_json::json!({ "type": "text" })
    );
    assert_eq!(
        json(Face::None)["face"],
        serde_json::json!({ "type": "none" })
    );
}
