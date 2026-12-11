use std::path::Path;

use super::commands::{file_has_content, reachable, readable};
use super::documents::{
    document_asset_ref, document_assets_dir, document_name, document_path_in, note_temp_path,
    write_note,
};
use super::uploads::step_aside;
use crate::library::drive::ops::names::free_name;

#[test]
fn content_metadata_distinguishes_files_and_stays_inside_the_library() {
    let scratch = crate::test_support::Scratch::new("file-content");
    std::fs::write(scratch.join("empty.md"), b"").unwrap();
    std::fs::write(scratch.join("full.md"), b"markdown").unwrap();
    std::fs::create_dir(scratch.join("directory")).unwrap();
    assert!(!file_has_content(&scratch, "empty.md").unwrap());
    assert!(file_has_content(&scratch, "full.md").unwrap());
    assert!(!file_has_content(&scratch, "missing.md").unwrap());
    assert!(!file_has_content(&scratch, "directory").unwrap());
    assert!(file_has_content(&scratch, "../outside.md").is_err());
    assert!(file_has_content(&scratch, "/etc/passwd").is_err());
    #[cfg(unix)]
    {
        let outside = crate::test_support::Scratch::new("file-content-outside");
        std::fs::write(outside.join("private.md"), b"outside").unwrap();
        std::os::unix::fs::symlink(outside.join("private.md"), scratch.join("escape.md")).unwrap();
        assert!(file_has_content(&scratch, "escape.md").is_err());
    }
}

/// `.assets/` sits beside the note and is not itself reachable as a note.
#[test]
fn a_note_s_pictures_sit_beside_it() {
    let note = Path::new("/data/courses/MULT20015/Exam prep/Week 3.md");
    assert_eq!(
        document_assets_dir(note).unwrap(),
        Path::new("/data/courses/MULT20015/Exam prep/.assets")
    );
    let other = Path::new("/data/courses/MULT20015/Exam prep/Ideas.md");
    assert_eq!(
        document_assets_dir(note).unwrap(),
        document_assets_dir(other).unwrap()
    );

    assert_eq!(
        document_asset_ref("20260922-101112-0a1b2c3d.png"),
        ".assets/20260922-101112-0a1b2c3d.png"
    );
    assert!(!crate::library::layout::own_file_ok(
        "courses/MULT20015/.assets/20260922-101112-0a1b2c3d.png",
        crate::library::layout::OwnKind::Document
    ));
}

/// A save replaces the note whole and leaves no staging file; a leftover
/// staging name is never taken for a note.
#[test]
fn a_note_is_replaced_whole() {
    let dir = crate::test_support::Scratch::new("note-write");
    let note = dir.join("Week 3.md");
    std::fs::write(&note, b"a much longer old text").unwrap();
    write_note(&note, b"new").unwrap();
    assert_eq!(std::fs::read(&note).unwrap(), b"new");
    assert_eq!(std::fs::read_dir(&*dir).unwrap().count(), 1);

    let tmp = note_temp_path(&note).unwrap();
    let name = tmp.file_name().unwrap().to_str().unwrap();
    assert!(
        name.starts_with(".Week 3.md.") && name.ends_with(".tmp"),
        "{name}"
    );
    assert!(!crate::library::layout::own_file_ok(
        &format!("courses/X/{name}"),
        crate::library::layout::OwnKind::Document
    ));
}

#[test]
fn an_upload_never_lands_on_a_name_already_taken() {
    let dir = crate::test_support::Scratch::new("uploads");

    let holds =
        |bytes: &'static [u8]| move |path: &Path| std::fs::read(path).is_ok_and(|b| b == bytes);
    assert_eq!(
        free_name(&dir, "notes.pdf", false, holds(b"one")),
        "notes.pdf"
    );
    std::fs::write(dir.join("notes.pdf"), b"one").unwrap();

    assert_eq!(
        free_name(&dir, "notes.pdf", false, holds(b"one")),
        "notes.pdf"
    );
    assert_eq!(
        free_name(&dir, "notes.pdf", false, holds(b"two")),
        "notes (2).pdf"
    );
    assert_eq!(free_name(&dir, "README", false, holds(b"x")), "README");
}

#[test]
fn a_title_becomes_a_markdown_filename() {
    assert_eq!(document_name("Week 3 notes"), "Week_3_notes.md");
    assert_eq!(document_name("  padded  "), "padded.md");
    assert_eq!(document_name(""), "Untitled.md");
    assert_eq!(document_name("   "), "Untitled.md");
    assert_eq!(document_name("..."), "Untitled.md");
    assert_eq!(document_name("???"), "Untitled.md");
    assert_eq!(document_name("Draft."), "Draft.md");
    // Never a dot-name, which the own-file guard refuses.
    assert_eq!(document_name(".plan"), "plan.md");
    assert_eq!(document_name("../../etc/passwd"), "____etc_passwd.md");
    assert_eq!(document_name("a/b"), "a_b.md");
}

#[test]
fn a_new_document_never_lands_on_a_name_already_taken() {
    let dir = crate::test_support::Scratch::new("documents");

    let name = document_name("notes");
    assert_eq!(step_aside(&dir, &name, |_| false), "notes.md");
    std::fs::write(dir.join("notes.md"), b"").unwrap();

    assert_eq!(step_aside(&dir, &name, |_| false), "notes-2.md");
    std::fs::write(dir.join("notes-2.md"), b"some text").unwrap();
    assert_eq!(step_aside(&dir, &name, |_| false), "notes-3.md");
}

/// An Office import's converted PDF (`deck.pptx.pdf`) never lands on a PDF
/// the student already has: the import steps aside until both names are free.
#[test]
fn an_office_import_never_writes_over_a_pdf_of_its_name() {
    let data = crate::test_support::Scratch::new("upload-office-pdf");
    let src = crate::test_support::Scratch::new("upload-office-pdf-src");
    std::fs::write(src.join("deck.pptx"), b"not really a deck").unwrap();
    let code = "COMP10001";
    let target = crate::library::drive::ops::guard::own_target(&data, code, None).unwrap();
    let mine = target.path.join("deck.pptx.pdf");
    std::fs::write(&mine, b"%PDF my own").unwrap();

    let outcome = super::uploads::import_into(&data, &target, &[&src.join("deck.pptx")]);

    let file = outcome[0].file.as_ref().expect("the bytes landed");
    assert_eq!(file.relative_path, format!("courses/{code}/deck (2).pptx"));
    assert_eq!(std::fs::read(&mine).unwrap(), b"%PDF my own");

    let again = super::uploads::import_into(&data, &target, &[&src.join("deck.pptx")]);
    assert_eq!(
        again[0].file.as_ref().unwrap().relative_path,
        file.relative_path,
        "identical bytes keep their name"
    );
}

#[test]
fn a_note_is_made_at_the_top_level_for_the_top_level_code() {
    use super::documents::create_document_body_in;
    use crate::library::layout::TOP_LEVEL_CODE;
    let dir = crate::test_support::Scratch::new("document-top-level");
    let made = create_document_body_in(&dir, TOP_LEVEL_CODE, "Plans", b"# plans").unwrap();
    assert_eq!(made.relative_path, "Plans.md");
    assert_eq!(made.category, "document");
    let again = create_document_body_in(&dir, TOP_LEVEL_CODE, "Plans", b"").unwrap();
    assert_eq!(again.relative_path, "Plans-2.md");
    assert!(
        !dir.join("courses").exists(),
        "no subject folder is made for the top level"
    );
}

/// `.oculus/agents/<inner>`.
fn workspace(inner: &str) -> String {
    format!("{}/{inner}", crate::agents::agents_rel())
}

/// A data dir holding one file in every place a text read may reach, and
/// the state files it may not.
fn read_data(name: &str) -> crate::test_support::Scratch {
    let dir = crate::test_support::Scratch::new(name);
    let state = crate::library::paths::state_rel;
    for rel in [
        "courses/X/Course/Files/a.md".to_string(),
        "courses/X/Notes/week 1.md".into(),
        "timetable.md".into(),
        workspace("outputs/plot.md"),
        workspace("memories/explain.md"),
        workspace("skills/oculus/SKILL.md"),
        "courses/X/.oculus/derived/Course/Files/a.pages.json".into(),
        state("derived/Notes/b.pages.json"),
        format!(
            "{}/archives/k/notes.txt",
            crate::library::paths::view_cache_rel()
        ),
        state("institution.json"),
        state("canvas-session/x"),
        state("vault.bin"),
        state("bin/x"),
        "courses/X/.oculus/agents/INSTRUCTIONS.md".into(),
    ] {
        crate::test_support::write_creating(dir.join(rel), "text");
    }
    dir
}

#[test]
fn a_text_read_reaches_the_library_the_workspace_and_derived_records_only() {
    let state = crate::library::paths::state_rel;
    let cache = crate::library::paths::view_cache_rel();
    let pages = crate::library::layout::DerivedKind::Pages;
    let allowed = [
        "courses/X/Course/Files/a.md".to_string(),
        "courses/X/Notes/week 1.md".into(),
        "timetable.md".into(),
        workspace("outputs/plot.md"),
        workspace("attachments/20261120-063301-0a1b2c3d.png"),
        workspace("memories/explain.md"),
        workspace("skills/oculus/SKILL.md"),
        workspace("threads/1.ndjson"),
        crate::library::layout::derived_rel("courses/X/Course/Files/a.pdf", pages),
        crate::library::layout::derived_rel("Notes/b.pdf", pages),
        "courses/X/.oculus/derived/Course/Files/a.pages.json".into(),
        state("derived/Notes/b.pages.json"),
        format!("{cache}/archives/k/notes.txt"),
    ];
    for rel in allowed {
        assert!(readable(&rel), "{rel}");
    }
    let refused = [
        String::new(),
        state("institution.json"),
        state("canvas-session/x"),
        state("vault.bin"),
        state("bin/x"),
        state("oculus.db"),
        state("derived"),
        crate::agents::agents_rel(),
        format!("{cache}/.notes.txt.1.tmp"),
        "courses/X/.oculus/agents/INSTRUCTIONS.md".into(),
        "courses/X/.oculus/agents/memories/explain.md".into(),
        "courses/X/.oculus/derived".into(),
        "courses/Y/.oculus/derived/../../X/a.md".into(),
        workspace("outputs/../../institution.json"),
        "../a.md".into(),
        "/etc/passwd".into(),
        "courses\\X\\a.md".into(),
    ];
    for rel in refused {
        assert!(!readable(&rel), "{rel}");
    }
}

#[test]
fn a_text_read_resolves_what_it_allows_and_refuses_the_state_folder() {
    use crate::library::files::view::{NOT_FOUND, OUTSIDE};
    let dir = read_data("read-guard");
    let state = crate::library::paths::state_rel;
    for rel in [
        "courses/X/Course/Files/a.md".to_string(),
        "timetable.md".into(),
        workspace("outputs/plot.md"),
        workspace("memories/explain.md"),
        workspace("skills/oculus/SKILL.md"),
        "courses/X/.oculus/derived/Course/Files/a.pages.json".into(),
        state("derived/Notes/b.pages.json"),
        format!(
            "{}/archives/k/notes.txt",
            crate::library::paths::view_cache_rel()
        ),
    ] {
        let path = reachable(&dir, &rel).unwrap_or_else(|e| panic!("{rel}: {e}"));
        assert_eq!(std::fs::read_to_string(path).unwrap(), "text", "{rel}");
    }
    for rel in [
        state("institution.json"),
        state("canvas-session/x"),
        state("vault.bin"),
        state("bin/x"),
        "courses/X/.oculus/agents/INSTRUCTIONS.md".into(),
        "../a.md".into(),
        "/etc/hosts".into(),
    ] {
        assert_eq!(reachable(&dir, &rel), Err(OUTSIDE.to_string()), "{rel}");
        assert_eq!(
            file_has_content(&dir, &rel),
            Err(OUTSIDE.to_string()),
            "{rel}"
        );
    }
    assert_eq!(
        reachable(&dir, &workspace("outputs/gone.md")),
        Err(NOT_FOUND.to_string())
    );
    assert!(!file_has_content(&dir, &workspace("outputs/gone.md")).unwrap());
    assert!(file_has_content(&dir, &workspace("memories/explain.md")).unwrap());
}

/// A link is judged by where it leads as well as by its spelling.
#[test]
#[cfg(unix)]
fn a_link_out_of_a_readable_folder_is_refused() {
    use crate::library::files::view::OUTSIDE;
    use std::os::unix::fs::symlink;
    let dir = read_data("read-guard-links");
    let outputs = dir.join(workspace("outputs"));
    let state = crate::library::paths::state_dir(&dir);
    symlink(state.join("institution.json"), outputs.join("profile.md")).unwrap();
    symlink(state.join("bin"), outputs.join("bin")).unwrap();
    symlink("/etc/hosts", outputs.join("hosts.md")).unwrap();
    symlink(state.join("vault.bin"), dir.join("vault.md")).unwrap();
    for rel in [
        workspace("outputs/profile.md"),
        workspace("outputs/bin/x"),
        workspace("outputs/hosts.md"),
        "vault.md".into(),
    ] {
        assert_eq!(reachable(&dir, &rel), Err(OUTSIDE.to_string()), "{rel}");
        assert_eq!(
            file_has_content(&dir, &rel),
            Err(OUTSIDE.to_string()),
            "{rel}"
        );
    }
    // A link that stays in a readable place reads that place's file.
    symlink(dir.join("timetable.md"), outputs.join("timetable.md")).unwrap();
    assert!(reachable(&dir, &workspace("outputs/timetable.md")).is_ok());
}

#[cfg(unix)]
#[test]
fn a_document_path_never_goes_through_a_symlink() {
    use std::os::unix::fs::symlink;

    let scratch = crate::test_support::Scratch::new("document-symlinks");
    let root = scratch.join("lib");
    let outside = scratch.join("outside");
    std::fs::create_dir_all(root.join("courses/X/Notes")).unwrap();
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("secret.md"), "x").unwrap();
    std::fs::write(root.join("courses/X/Notes/plain.md"), "x").unwrap();

    // A plain note, and one not yet written, resolve under the root.
    let root_real = crate::runtime::platform::canonicalize(&root).unwrap();
    assert_eq!(
        document_path_in(&root, "courses/X/Notes/plain.md").unwrap(),
        root_real.join("courses/X/Notes/plain.md")
    );
    assert_eq!(
        document_path_in(&root, "courses/X/New/Sub/fresh.md").unwrap(),
        root_real
            .join("courses")
            .join("X")
            .join("New")
            .join("Sub")
            .join("fresh.md")
    );

    // A folder that links out of the library, a note that does, and a link
    // that stays inside it are all refused.
    symlink(&outside, root.join("courses/X/Escape")).unwrap();
    symlink(
        outside.join("secret.md"),
        root.join("courses/X/Notes/linked.md"),
    )
    .unwrap();
    symlink(root.join("courses/X/Notes"), root.join("courses/X/Alias")).unwrap();
    for rel in [
        "courses/X/Escape/secret.md",
        "courses/X/Escape/new.md",
        "courses/X/Notes/linked.md",
        "courses/X/Alias/plain.md",
    ] {
        let err = document_path_in(&root, rel).unwrap_err();
        assert!(err.contains("symlink"), "{rel}: {err}");
    }

    // A note's pictures folder may not be a link either.
    let note = root_real.join("courses/X/Notes/plain.md");
    symlink(
        &outside,
        note.parent()
            .unwrap()
            .join(crate::library::layout::note_assets_dir()),
    )
    .unwrap();
    assert!(document_assets_dir(&note).is_err());
    assert_eq!(
        std::fs::read_to_string(outside.join("secret.md")).unwrap(),
        "x"
    );
}
