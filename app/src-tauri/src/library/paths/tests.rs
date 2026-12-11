use super::*;

#[test]
fn identifier_matches_tauri_conf() {
    let conf: serde_json::Value =
        serde_json::from_str(include_str!("../../../tauri.conf.json")).unwrap();
    assert_eq!(conf["identifier"], IDENTIFIER);
}

/// The webview's asset scope (`tauri.conf.json`, and Windows' copy) loads
/// the library and three folders of the state folder, never the rest of it:
/// the database, the vault, the sessions. Matched as Tauri's `FsScope` does
/// (`require_literal_separator`, and the file's leading-dot setting).
#[test]
fn the_asset_scope_reaches_the_library_and_never_the_rest_of_the_state_folder() {
    let confs = [
        (
            include_str!("../../../tauri.conf.json"),
            "/scope/allow",
            "$APPDATA",
        ),
        (
            include_str!("../../../tauri.windows.conf.json"),
            "/scope/allow",
            "$HOME/Oculus",
        ),
    ];
    for (raw, scope, base) in confs {
        let conf: serde_json::Value = serde_json::from_str(raw).unwrap();
        let protocol = &conf["app"]["security"]["assetProtocol"];
        assert_eq!(
            protocol["scope"]["requireLiteralLeadingDot"],
            serde_json::Value::Bool(false),
            "{base}: requireLiteralLeadingDot must be false"
        );
        let dot = protocol["scope"]["requireLiteralLeadingDot"]
            .as_bool()
            .unwrap();
        let options = glob::MatchOptions {
            require_literal_separator: true,
            require_literal_leading_dot: dot,
            ..Default::default()
        };
        let patterns: Vec<glob::Pattern> = protocol
            .pointer(scope)
            .and_then(|s| s.as_array())
            .unwrap()
            .iter()
            .map(|p| p.as_str().unwrap().replace(base, "/d"))
            .map(|p| glob::Pattern::new(&p).unwrap())
            .collect();
        let allowed = |rel: &str| {
            patterns
                .iter()
                .any(|p| p.matches_with(&format!("/d/{rel}"), options))
        };
        for rel in [
            "courses/X/Course/Files/a.pdf",
            "courses/X/.assets/p.png",
            "courses/X/.oculus/derived/a.pages.json",
            "timetable.png",
            "Receipts/march.pdf",
            "Videos/Raw/.assets/p.png",
            ".assets/p.png",
            ".oculus/agents/outputs/a.png",
            ".oculus/whiteboard-pages/n1/p1.png",
            ".oculus/studio/videos/v1/thumb.png",
            ".oculus/view-cache/a.pdf",
        ] {
            assert!(allowed(rel), "{base}: {rel} is in the scope");
        }
        let lib = std::path::Path::new("/d");
        let state: Vec<String> = [
            db_path(lib),
            keyd_core::paths::vault(lib),
            keyd_core::paths::cookie(lib),
            keyd_core::paths::ed_token(lib),
            keyd_core::paths::authenticated(lib),
            keyd_core::paths::sign_in_record(lib),
            keyd_core::paths::installed_helper(lib),
            models_dir(lib).join("m.bin"),
            file_manifest_path(lib),
        ]
        .into_iter()
        // Windows' endpoint is a named pipe, never a file in the library.
        .chain((!cfg!(windows)).then(|| keyd_core::paths::socket(lib)))
        .map(|p| slash_path(p.strip_prefix(lib).unwrap()))
        .chain(
            [
                ".oculus",
                ".oculus/oculus.db-wal",
                ".oculus/institution.json",
                ".library-move/journal.json",
                ".DS_Store",
                ".env",
            ]
            .map(String::from),
        )
        .collect();
        for rel in state {
            assert!(!allowed(&rel), "{base}: {rel} is outside the scope");
        }
    }
}

#[test]
fn db_url_matches_platform_path_mapping() {
    #[cfg(not(windows))]
    {
        let data = std::path::Path::new("/Users/x/Library/Application Support/com.tchan.oculus");
        assert_eq!(db_url(data), DB_URL);

        let abs = db::db_url_absolute(data);
        assert_eq!(
            abs,
            "sqlite:/Users/x/Library/Application Support/com.tchan.oculus/.oculus/oculus.db"
        );
        let mut app_path = PathBuf::from("/unrelated/app/config");
        app_path.push(abs.split_once(':').unwrap().1);
        assert_eq!(app_path, db_path(data));

        for (raw, encoded) in [
            (
                "/Users/a%20b/Oculus",
                "/Users/a%2520b/Oculus/.oculus/oculus.db",
            ),
            (
                "/Users/100%Face/Oculus",
                "/Users/100%25Face/Oculus/.oculus/oculus.db",
            ),
        ] {
            let url = db::db_url_absolute(std::path::Path::new(raw));
            assert_eq!(url, format!("sqlite:{encoded}"));
            let mut mapped = PathBuf::from("/unrelated/app/config");
            mapped.push(url.split_once(':').unwrap().1);
            assert_eq!(mapped, std::path::Path::new(encoded));
        }
    }

    #[cfg(windows)]
    {
        let data = std::path::Path::new(r"C:\Users\x\Oculus");
        let url = db_url(data);
        assert_eq!(url, r"sqlite:C:\Users\x\Oculus\.oculus\oculus.db");

        // Mirrors `tauri-plugin-sql`'s `path_mapper`: pushing an absolute path
        // onto `%APPDATA%\com.tchan.oculus` replaces it with `db_path(data)`.
        let mut app_path = PathBuf::from(r"C:\Users\x\AppData\Roaming\com.tchan.oculus");
        app_path.push(url.split_once(':').unwrap().1);
        assert_eq!(app_path, db_path(data));

        for (raw, encoded) in [
            (
                r"C:\Users\a%20b\Oculus",
                r"C:\Users\a%2520b\Oculus\.oculus\oculus.db",
            ),
            (
                r"C:\Users\100%Face\Oculus",
                r"C:\Users\100%25Face\Oculus\.oculus\oculus.db",
            ),
        ] {
            let url = db_url(std::path::Path::new(raw));
            assert_eq!(url, format!("sqlite:{encoded}"));
            let mut mapped = PathBuf::from(r"C:\Users\x\AppData\Roaming\com.tchan.oculus");
            mapped.push(url.split_once(':').unwrap().1);
            assert_eq!(mapped, std::path::Path::new(encoded));
        }
    }
}

#[test]
fn timestamps_match_the_shell_agent_they_replaced() {
    // `date -u +%Y-%m-%dT%H:%M:%SZ` at these instants.
    assert_eq!(iso8601_utc(0), "1970-01-01T00:00:00");
    assert_eq!(iso8601_utc(1_756_886_400), "2025-09-03T08:00:00");
    // A leap day, where naive day-count arithmetic goes wrong.
    assert_eq!(iso8601_utc(1_709_164_800), "2024-02-29T00:00:00");
}

#[test]
fn path_components_are_sanitised() {
    assert_eq!(
        safe_filename("Lecture 1: Intro.pdf"),
        "Lecture_1__Intro.pdf"
    );
    // No traversal survives: dots collapse, separators become underscores.
    assert_eq!(safe_filename("../../etc/passwd"), "____etc_passwd");
    assert_eq!(safe_rel_path("files/a.pdf").unwrap(), "files/a.pdf");
    assert_eq!(safe_rel_path("../../x").unwrap(), "x");
    assert!(safe_rel_path("///").is_none());
}

#[test]
fn doc_pdf_resolution() {
    assert_eq!(doc_pdf_rel("files/a.pdf").as_deref(), Some("files/a.pdf"));
    assert_eq!(
        doc_pdf_rel("files/SCAN.PDF").as_deref(),
        Some("files/SCAN.PDF")
    );
    assert_eq!(
        doc_pdf_rel("files/deck.pptx").as_deref(),
        Some("files/deck.pptx.pdf")
    );
    assert_eq!(
        doc_pdf_rel("files/notes.DOCX").as_deref(),
        Some("files/notes.DOCX.pdf")
    );
    assert_eq!(doc_pdf_rel("files/marks.xlsx"), None);
    assert_eq!(doc_pdf_rel("files/legacy.XLS"), None);
    assert_eq!(doc_pdf_rel("pages/intro.md"), None);
    assert_eq!(doc_pdf_rel("images/x.png"), None);
}

#[test]
fn a_pdf_is_known_by_its_extension_in_any_case() {
    assert!(is_pdf("courses/X/Course/Files/a.pdf"));
    assert!(is_pdf("courses/X/Course/Files/SCAN.PDF"));
    assert!(is_pdf("courses/X/Course/Files/deck.pptx.Pdf"));
    assert!(!is_pdf("courses/X/Course/Files/deck.pptx"));
    assert!(!is_pdf("courses/X/Course/Files/pdf"));
}

#[test]
fn the_sql_list_is_pdf_plus_every_office_extension() {
    assert_eq!(
        pdf_backed_sql_list(),
        "('pdf', 'pptx', 'docx', 'ppt', 'doc', 'ppsx', 'pps', 'odt', 'odp', 'rtf')"
    );
}

#[test]
fn spreadsheets_are_known_by_extension_and_are_never_pdf_backed() {
    for rel in ["f/marks.xlsx", "f/MACROS.XLSM", "f/old.xls", "f/calc.ods"] {
        assert!(is_sheet(rel), "{rel}");
        assert!(doc_pdf_rel(rel).is_none(), "{rel}");
    }
    assert!(!is_sheet("f/marks.xlsx.md"));
    assert!(!is_sheet("f/deck.pptx"));
    assert!(SHEET_EXTS.iter().all(|e| !OFFICE_EXTS.contains(e)));
}

#[test]
fn purging_a_sheet_takes_its_text_and_any_pdf_route_files() {
    let scratch = crate::test_support::Scratch::new("purge-sheet");
    let dir = scratch.join("courses/X/Course/Files");
    std::fs::create_dir_all(dir.join("m.xlsx_images")).unwrap();
    let records = scratch.join("courses/X/.oculus/derived/Course/Files");
    std::fs::create_dir_all(&records).unwrap();
    for name in ["m.xlsx", "m.xlsx.md", "m.xlsx.pdf"] {
        std::fs::write(dir.join(name), b"x").unwrap();
    }
    for name in ["m.xlsx.pages.json", "m.xlsx.emb.json"] {
        std::fs::write(records.join(name), b"x").unwrap();
    }
    purge_parse_artifacts(&scratch, "courses/X/Course/Files/m.xlsx");
    assert_eq!(std::fs::read_dir(&records).unwrap().count(), 0);
    let left: Vec<String> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(left, vec!["m.xlsx".to_string()]);
}

#[test]
fn filenames_are_portable_to_windows_volumes() {
    for name in ["CON", "con.pdf", "NUL.txt", "COM1.md", "LPT9", "COM¹"] {
        assert_eq!(safe_filename(name), format!("_{name}"));
    }
    assert_eq!(safe_filename("notes..."), "notes_");
    assert_eq!(safe_dir("CON"), "_CON");
    assert_eq!(
        slash_path(r"courses\X\Course\Files\a.pdf"),
        "courses/X/Course/Files/a.pdf"
    );
}

#[test]
fn purging_an_own_pdf_keeps_a_note_the_parser_did_not_write() {
    let scratch = crate::test_support::Scratch::new("purge-own");
    let dir = scratch.join("courses/X/Exam prep");
    let records = scratch.join("courses/X/.oculus/derived/Exam prep");
    std::fs::create_dir_all(dir.join("notes_images")).unwrap();
    std::fs::create_dir_all(&records).unwrap();
    for name in ["notes.pdf", "notes.md"] {
        std::fs::write(dir.join(name), b"x").unwrap();
    }
    std::fs::write(records.join("notes.emb.json"), b"x").unwrap();
    purge_parse_artifacts(&scratch, "courses/X/Exam prep/notes.pdf");
    assert!(dir.join("notes.md").is_file(), "the student's note stays");
    assert!(!records.join("notes.emb.json").exists());
    assert!(!dir.join("notes_images").exists());

    // With a parse record, the markdown is the parser's.
    std::fs::write(records.join("notes.pages.json"), b"{}").unwrap();
    purge_parse_artifacts(&scratch, "courses/X/Exam prep/notes.pdf");
    assert!(!dir.join("notes.md").exists());
    assert!(!records.join("notes.pages.json").exists());
    assert!(dir.join("notes.pdf").is_file());
}

#[test]
fn purging_a_synced_pdf_takes_every_artifact() {
    let scratch = crate::test_support::Scratch::new("purge-synced");
    let dir = scratch.join("courses/X/Course/Files");
    let records = scratch.join("courses/X/.oculus/derived/Course/Files");
    std::fs::create_dir_all(dir.join("w1_images")).unwrap();
    std::fs::create_dir_all(&records).unwrap();
    for name in ["w1.pdf", "w1.md"] {
        std::fs::write(dir.join(name), b"x").unwrap();
    }
    for name in ["w1.pages.json", "w1.emb.json"] {
        std::fs::write(records.join(name), b"x").unwrap();
    }
    purge_parse_artifacts(&scratch, "courses/X/Course/Files/w1.pdf");
    assert_eq!(std::fs::read_dir(&records).unwrap().count(), 0);
    let left: Vec<String> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(left, vec!["w1.pdf".to_string()]);
    // A path that could leave the data dir purges nothing.
    purge_parse_artifacts(&scratch, "courses/X/Course/Files/../../../w1.pdf");
}

/// The frontend's kinds table and these lists answer alike for every
/// extension Rust derives something for (`app/tests/fixtures/files/kinds.json`,
/// which `app/tests/lib/files/kinds.test.ts` holds the table to).
#[test]
fn the_rust_lists_match_the_shared_kinds_fixture() {
    use std::collections::BTreeSet;
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../../../tests/fixtures/files/kinds.json")).unwrap();
    let kind = |name: &str| -> BTreeSet<String> {
        fixture["kinds"][name]
            .as_array()
            .unwrap_or_else(|| panic!("the fixture has no {name} kind"))
            .iter()
            .map(|e| e.as_str().unwrap().to_string())
            .collect()
    };
    let dotted = |list: &[&str]| -> BTreeSet<String> {
        list.iter()
            .map(|e| e.trim_start_matches('.').to_string())
            .collect()
    };
    assert_eq!(dotted(OFFICE_EXTS), kind("office"));
    assert_eq!(dotted(SHEET_EXTS), kind("sheet"));
    assert_eq!(dotted(crate::sync::VIDEO_EXTS), kind("video"));
    assert_eq!(kind("pdf"), BTreeSet::from(["pdf".to_string()]));
    for (name, list) in fixture["kinds"].as_object().unwrap() {
        for ext in list.as_array().unwrap() {
            let file = format!("a.{}", ext.as_str().unwrap());
            assert_eq!(is_pdf(&file), name == "pdf", "{file}");
            assert_eq!(is_office(&file), name == "office", "{file}");
            assert_eq!(is_sheet(&file), name == "sheet", "{file}");
        }
    }
}
