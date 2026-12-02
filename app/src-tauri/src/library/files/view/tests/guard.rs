use super::super::guard::{place_of, resolve, NOT_FOUND, OUTSIDE};
use super::super::Place;
use super::{attachment, data, open, output};

#[test]
fn the_guard_allows_the_library_and_the_workspace_outputs_only() {
    let ws = crate::agents::agents_rel();
    let allowed = [
        ("courses/X/Course/Files/a.pdf".to_string(), Place::Library),
        ("courses/X/Notes/week 1.md".to_string(), Place::Library),
        ("timetable.png".to_string(), Place::Library),
        ("Receipts/march.pdf".to_string(), Place::Library),
        (output("dfa.docx"), Place::Workspace),
        (output("plots/week.png"), Place::Workspace),
        (attachment("20261120-063301-0a1b2c3d.png"), Place::Workspace),
    ];
    for (rel, place) in allowed {
        assert_eq!(place_of(&rel), Some(place), "{rel}");
    }
    let refused = [
        String::new(),
        ".oculus/vault.bin".into(),
        ".oculus/oculus.db".into(),
        ".library-move/journal.json".into(),
        format!("{ws}/memories/explain.md"),
        format!("{ws}/skills/oculus/SKILL.md"),
        format!("{ws}/TASTE.md"),
        format!("{ws}/threads/1.ndjson"),
        format!("{ws}/.claude/settings.json"),
        format!("{ws}/outputs"),
        format!("{ws}/outputs/"),
        format!("{ws}/outputs/.hidden.png"),
        format!("{ws}/outputs/../memories/explain.md"),
        format!("{ws}/outputs/..\\TASTE.md"),
        format!("{ws}/./outputs/a.png"),
        format!("{ws}//outputs/a.png"),
        format!("{ws}/Outputs/a.png"),
        "courses/X/.oculus/agents/memories/explain.md".into(),
        "courses/X/.oculus/derived/a.pages.json".into(),
        "../a.pdf".into(),
        "courses/../../a.pdf".into(),
        "/etc/passwd".into(),
        "C:/x.pdf".into(),
        "courses\\X\\a.pdf".into(),
    ];
    for rel in refused {
        assert_eq!(place_of(&rel), None, "{rel}");
    }
}

#[test]
fn every_allowed_place_resolves_and_the_rest_is_refused() {
    let dir = data("guard");
    for rel in [
        "courses/X/Course/Files/a.txt".to_string(),
        "timetable.txt".into(),
        output("plot.txt"),
        attachment("20261120-063301-0a1b2c3d.txt"),
    ] {
        assert!(open(&dir, &rel).is_ok(), "{rel}");
    }
    let ws = crate::agents::agents_rel();
    for rel in [
        ".oculus/vault.bin".to_string(),
        format!("{ws}/memories/explain.md"),
        format!("{ws}/skills/oculus/SKILL.md"),
        "../a.txt".into(),
        "/etc/hosts".into(),
    ] {
        assert_eq!(open(&dir, &rel), Err(OUTSIDE.to_string()), "{rel}");
    }
    assert_eq!(open(&dir, &output("gone.txt")), Err(NOT_FOUND.to_string()));
    assert_eq!(open(&dir, "courses/X"), Err(NOT_FOUND.to_string()));
}

/// A link in the workspace's outputs, or in the student's own folder, is
/// judged by where it leads.
#[test]
#[cfg(unix)]
fn a_link_out_of_an_allowed_folder_is_refused() {
    use std::os::unix::fs::symlink;
    let dir = data("guard-links");
    let outputs = dir.join(output(""));
    let ws = crate::agents::agents_dir(&dir);
    symlink(dir.join(".oculus/vault.bin"), outputs.join("vault.txt")).unwrap();
    symlink(ws.join("memories/explain.md"), outputs.join("memory.md")).unwrap();
    symlink("/etc/hosts", outputs.join("hosts.txt")).unwrap();
    symlink(ws.join("memories"), outputs.join("memories")).unwrap();
    symlink(dir.join(".oculus/vault.bin"), dir.join("vault.txt")).unwrap();
    for rel in [
        output("vault.txt"),
        output("memory.md"),
        output("hosts.txt"),
        output("memories/explain.md"),
        "vault.txt".into(),
    ] {
        assert_eq!(
            resolve(&dir, &rel).map(|_| ()),
            Err(OUTSIDE.to_string()),
            "{rel}"
        );
    }
    // A link that stays in an allowed place is that place's file.
    symlink(dir.join("timetable.txt"), outputs.join("timetable.txt")).unwrap();
    assert!(resolve(&dir, &output("timetable.txt")).is_ok());
}
