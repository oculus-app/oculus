//! A fetch from a fake codeload, an install and a removal, over scratch
//! libraries: what is left in the library, and that nothing else changes.

use std::path::{Path, PathBuf};

use super::*;
use crate::test_support::Scratch;
use crate::test_support::{
    codeload_zip as zip, dead_origin, FakeServer, Reply, CODELOAD_COMMIT as COMMIT,
};

fn doc(name: &str) -> String {
    format!("---\nname: {name}\ndescription: Does {name}.\n---\n# {name}\n")
}

/// Every path under `dir`, with each file's bytes.
fn tree(dir: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut out = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            let p = e.path();
            let meta = std::fs::symlink_metadata(&p).unwrap();
            if meta.is_dir() {
                stack.push(p.clone());
                out.push((p, Vec::new()));
            } else {
                out.push((p.clone(), std::fs::read(&p).unwrap_or_default()));
            }
        }
    }
    out.sort();
    out
}

fn library(name: &str) -> (Scratch, PathBuf, PathBuf) {
    let root = Scratch::new(name);
    let data = root.join("data");
    let home = root.join("home");
    std::fs::create_dir_all(home.join(".claude/skills/mine")).unwrap();
    std::fs::write(home.join(".claude/skills/mine/SKILL.md"), doc("mine")).unwrap();
    crate::agents::ensure_library_docs(&data).unwrap();
    (root, data, home)
}

#[test]
fn a_fetch_reads_codeload_and_a_failure_leaves_nothing() {
    let repo = zip(&[
        ("skills/pdf/SKILL.md", doc("pdf").as_bytes()),
        ("skills/pdf/scripts/fill.py", b"print()"),
        ("skills/docx/SKILL.md", doc("docx").as_bytes()),
    ]);
    let server = FakeServer::start(move |hit| match hit.url.as_str() {
        "/example-org/skills/zip/HEAD" | "/example-org/skills/zip/v1" => Reply::bytes(repo.clone()),
        "/example-org/big/zip/HEAD" => Reply::bytes(vec![0; (fetch::MAX_DOWNLOAD + 1) as usize]),
        "/example-org/broken/zip/HEAD" => Reply::bytes(b"not a zip".to_vec()),
        _ => Reply::status(404, serde_json::json!({})),
    });
    let (_root, data, _home) = library("skill-fetch");
    let review = |text: &str| {
        let src = parse(text).unwrap();
        let dir = stage::review_dir(&data, &stage::new_id().unwrap());
        (fetch_into(&server.origin(), &src, &dir), dir)
    };

    let (fetched, dir) = review("example-org/skills");
    let fetched = fetched.unwrap();
    assert_eq!(fetched.commit, COMMIT);
    let names: Vec<_> = fetched.skills.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(names, vec!["docx", "pdf"]);
    assert!(fetched.skills[1].dir.starts_with(&dir));
    let (one, _) = review("https://github.com/example-org/skills/tree/v1/skills/pdf");
    assert_eq!(one.unwrap().skills.len(), 1);

    for (text, why) in [
        ("example-org/missing", "private or does not exist"),
        ("example-org/big", "larger than 10 MiB"),
        ("example-org/broken", "not a zip"),
    ] {
        let (failed, dir) = review(text);
        assert!(failed.unwrap_err().contains(why), "{text}");
        assert!(!dir.exists(), "{text} left its review folder");
    }
    let src = parse("example-org/skills").unwrap();
    let dir = stage::review_dir(&data, &stage::new_id().unwrap());
    let offline = fetch_into(&dead_origin(), &src, &dir).unwrap_err();
    assert!(offline.contains("Could not reach GitHub"), "{offline}");
    assert!(!dir.exists());
    // Only the reviews' own folder was ever written.
    assert!(!installed_dir(&data).exists());
}

#[cfg(unix)]
#[test]
fn install_links_records_and_remove_takes_all_of_it_back() {
    let (_root, data, home) = library("skill-install");
    let home_before = tree(&home);
    let staged = Scratch::new("skill-install-staged");
    std::fs::write(staged.join("SKILL.md"), doc("pdf")).unwrap();
    std::fs::create_dir_all(staged.join("scripts")).unwrap();
    std::fs::write(staged.join("scripts/fill.py"), "print()").unwrap();
    let src = parse("example-org/skills@v1").unwrap();
    let agents = crate::agents::agents_dir(&data);
    let before = tree(&agents);

    let plan = |name: &'static str| Plan {
        from: &staged,
        name,
        source: &src,
        commit: COMMIT,
        rel: "skills/pdf",
    };
    let entry = install::install(&data, &plan("pdf-tools"), &[]).unwrap();
    assert_eq!(entry.source, "example-org/skills");
    assert_eq!(entry.git_ref.as_deref(), Some("v1"));
    assert_eq!(entry.path, "skills/pdf");
    assert_eq!(entry.hash.len(), 64);
    let installed = installed_dir(&data).join("pdf-tools");
    assert!(std::fs::read_to_string(installed.join("SKILL.md"))
        .unwrap()
        .starts_with("---\nname: pdf-tools\n"));
    assert_eq!(
        std::fs::read_to_string(staged.join("SKILL.md")).unwrap(),
        doc("pdf"),
        "the staged original is untouched"
    );
    for cli in [".claude", ".agents"] {
        let link = agents.join(cli).join("skills/pdf-tools");
        assert_eq!(
            std::fs::read_link(&link).unwrap(),
            Path::new("../../skills-installed/pdf-tools")
        );
        assert!(link.join("scripts/fill.py").is_file());
    }
    let held = lock::read(&installed_dir(&data));
    assert!(held.skills.contains_key("pdf-tools"));
    assert!(install::install(&data, &plan("pdf-tools"), &[])
        .unwrap_err()
        .contains("already installed"));
    assert!(install::install(&data, &plan("Bad Name"), &[]).is_err());

    // Off unlinks it, on relinks it, and a sync keeps the state.
    let off = vec!["pdf-tools".to_string()];
    crate::agents::relink_skills(&data, &off).unwrap();
    assert!(!agents.join(".claude/skills/pdf-tools").exists());
    crate::agents::ensure_library_docs_with(&data, &off).unwrap();
    assert!(!agents.join(".agents/skills/pdf-tools").exists());
    crate::agents::relink_skills(&data, &[]).unwrap();
    assert!(agents.join(".agents/skills/pdf-tools").exists());

    remove(&data, "pdf-tools").unwrap();
    assert!(!installed.exists());
    assert!(lock::read(&installed_dir(&data)).skills.is_empty());
    let after: Vec<_> = tree(&agents)
        .into_iter()
        .filter(|(p, _)| !p.starts_with(installed_dir(&data)))
        .collect();
    let before: Vec<_> = before
        .into_iter()
        .filter(|(p, _)| !p.starts_with(installed_dir(&data)))
        .collect();
    assert_eq!(
        after, before,
        "no file or link is left outside the lock folder"
    );
    assert_eq!(tree(&home), home_before, "the home folder is untouched");
}

/// Every link form against the real codeload, into a scratch library:
/// prints the commit, the skills, the download's size and time, and that
/// each form gives the same files for the skill it names.
/// `cargo test -p oculus-core --lib each_link_form_fetches_the_same_skill -- --ignored --nocapture`
#[test]
#[ignore]
fn each_link_form_fetches_the_same_skill() {
    let (_root, data, _home) = library("skill-live-forms");
    let started = std::time::Instant::now();
    let zip = fetch::download(fetch::CODELOAD, &parse("anthropics/skills").unwrap()).unwrap();
    elog!("download: {} bytes in {:?}", zip.len(), started.elapsed());
    let mut hashes = Vec::new();
    for text in [
        "anthropics/skills",
        "anthropics/skills@main",
        "https://github.com/anthropics/skills",
        "https://github.com/anthropics/skills/tree/main/skills/pdf",
        "https://skills.sh/anthropics/skills/pdf",
        "npx skills add anthropics/skills --skill pdf",
    ] {
        let src = parse(text).unwrap();
        let dir = stage::review_dir(&data, &stage::new_id().unwrap());
        let started = std::time::Instant::now();
        let fetched = fetch_into(fetch::CODELOAD, &src, &dir).unwrap();
        let pdf = fetched
            .skills
            .iter()
            .find(|s| s.name == "pdf")
            .expect("pdf");
        let hash = lock::folder_hash(&pdf.dir).unwrap();
        elog!(
            "{text}: commit {}, {} skills [{}], {:?}",
            fetched.commit,
            fetched.skills.len(),
            fetched
                .skills
                .iter()
                .map(|s| s.name.as_str())
                .collect::<Vec<_>>()
                .join(", "),
            started.elapsed()
        );
        hashes.push((fetched.commit, hash));
        stage::discard(&data, dir.file_name().unwrap().to_str().unwrap());
    }
    assert!(hashes.windows(2).all(|w| w[0] == w[1]), "{hashes:?}");
}
