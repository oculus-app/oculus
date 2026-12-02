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

/// A repository whose served version a test swaps, at its own commit.
struct Repo(std::sync::Arc<std::sync::Mutex<Option<Vec<u8>>>>);

impl Repo {
    fn serve(&self, entries: &[(&str, &[u8])], commit: &str) {
        *self.0.lock().unwrap() =
            Some(crate::test_support::codeload_zip_with(entries, &[], commit));
    }

    fn gone(&self) {
        *self.0.lock().unwrap() = None;
    }
}

fn repo_server() -> (Repo, FakeServer) {
    let held: std::sync::Arc<std::sync::Mutex<Option<Vec<u8>>>> = Default::default();
    let served = held.clone();
    let server =
        FakeServer::start(
            move |hit| match (hit.url.as_str(), served.lock().unwrap().clone()) {
                ("/example-org/skills/zip/HEAD", Some(zip)) => Reply::bytes(zip),
                _ => Reply::status(404, serde_json::json!({})),
            },
        );
    (Repo(held), server)
}

const NEWER: &str = "1111111111111111111111111111111111111111";
const NEWEST: &str = "2222222222222222222222222222222222222222";

#[cfg(unix)]
#[test]
fn a_check_finds_updates_and_an_update_swaps_the_folder() {
    let (_root, data, home) = library("skill-update");
    let home_before = tree(&home);
    let (repo, server) = repo_server();
    let old_doc = doc("pdf");
    repo.serve(
        &[
            ("skills/pdf/SKILL.md", old_doc.as_bytes()),
            ("skills/pdf/notes.md", b"old notes"),
            ("skills/pdf/gone.md", b"to be removed"),
            ("skills/other/SKILL.md", doc("other").as_bytes()),
        ],
        COMMIT,
    );
    let src = parse("example-org/skills").unwrap();
    let dir = stage::review_dir(&data, &stage::new_id().unwrap());
    let fetched = fetch_into(&server.origin(), &src, &dir).unwrap();
    for (skill, name) in [("pdf", "pdf-tools"), ("other", "other")] {
        let found = fetched.skills.iter().find(|s| s.name == skill).unwrap();
        let plan = Plan {
            from: &found.dir,
            name,
            source: &src,
            commit: COMMIT,
            rel: &found.rel,
        };
        install::install(&data, &plan, &[]).unwrap();
    }
    stage::discard(&data, dir.file_name().unwrap().to_str().unwrap());
    let check = |data: &Path| {
        let mut all: Vec<update::Checked> = update::check(data, &server.origin())
            .into_iter()
            .flat_map(|r| r.skills)
            .collect();
        all.sort_by(|a, b| a.name.cmp(&b.name));
        all
    };
    let statuses = |all: &[update::Checked]| {
        all.iter()
            .map(|c| (c.name.clone(), c.status))
            .collect::<Vec<_>>()
    };

    // The same files at another commit: nothing to update.
    repo.serve(
        &[
            ("skills/pdf/SKILL.md", old_doc.as_bytes()),
            ("skills/pdf/notes.md", b"old notes"),
            ("skills/pdf/gone.md", b"to be removed"),
            ("skills/other/SKILL.md", doc("other").as_bytes()),
        ],
        NEWER,
    );
    let first = check(&data);
    assert_eq!(
        statuses(&first),
        vec![
            ("other".to_string(), update::Status::Current),
            ("pdf-tools".to_string(), update::Status::Current),
        ]
    );
    assert_eq!(first[1].latest_commit.as_deref(), Some(NEWER));
    let staged = std::fs::read_dir(stage::reviews_dir(&data))
        .unwrap()
        .count();
    assert_eq!(staged, 0, "a check with nothing to update keeps no review");

    // A newer pdf: a changed file, a new script, one removed; other is gone.
    let new_doc = "---\nname: pdf\ndescription: Does pdf better.\n---\n";
    repo.serve(
        &[
            ("skills/pdf/SKILL.md", new_doc.as_bytes()),
            ("skills/pdf/notes.md", b"old notes"),
            ("skills/pdf/scripts/fill.py", b"print()"),
        ],
        NEWEST,
    );
    let second = check(&data);
    assert_eq!(
        statuses(&second),
        vec![
            ("other".to_string(), update::Status::Gone),
            ("pdf-tools".to_string(), update::Status::Available),
        ]
    );
    let candidate = second[1].candidate.clone().unwrap();
    let installed = installed_dir(&data).join("pdf-tools");
    let changes: Vec<_> = update::changes(&installed, &candidate)
        .into_iter()
        .map(|c| (c.rel, c.change, c.script))
        .collect();
    assert_eq!(
        changes,
        vec![
            ("SKILL.md".to_string(), update::ChangeKind::Changed, false),
            ("gone.md".to_string(), update::ChangeKind::Removed, false),
            (
                "scripts/fill.py".to_string(),
                update::ChangeKind::Added,
                true
            ),
        ]
    );
    assert!(
        std::fs::read_to_string(candidate.join("SKILL.md"))
            .unwrap()
            .starts_with("---\nname: pdf-tools\n"),
        "staged as it would be installed"
    );

    // A failed update leaves the old folder and lock.
    let lock_before = lock::read(&installed_dir(&data));
    assert!(update::update(&data, "pdf-tools", &candidate.join("missing"), NEWEST).is_err());
    assert_eq!(lock::read(&installed_dir(&data)), lock_before);
    assert!(installed.join("gone.md").is_file());

    // Switched off, it stays off through the update.
    crate::agents::relink_skills(&data, &["pdf-tools".to_string()]).unwrap();
    update::update(&data, "pdf-tools", &candidate, NEWEST).unwrap();
    assert!(installed.join("scripts/fill.py").is_file() && !installed.join("gone.md").exists());
    let entry = lock::read(&installed_dir(&data)).skills["pdf-tools"].clone();
    assert_eq!(entry.commit, NEWEST);
    assert_eq!(entry.hash, lock::folder_hash(&installed).unwrap());
    assert_eq!(
        entry.installed_at,
        lock_before.skills["pdf-tools"].installed_at
    );
    assert!(!crate::agents::agents_dir(&data)
        .join(".claude/skills/pdf-tools")
        .exists());
    let leftovers: Vec<_> = std::fs::read_dir(installed_dir(&data))
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with('.'))
        .collect();
    assert!(leftovers.is_empty(), "{leftovers:?}");
    let third = check(&data);
    assert_eq!(third[1].status, update::Status::Current);

    // A repository that answers 404 fails with the sentence.
    repo.gone();
    let fourth = check(&data);
    assert!(fourth.iter().all(|c| c.status == update::Status::Failed));
    assert_eq!(
        fourth[0].reason.as_deref(),
        Some("This repository is private or does not exist.")
    );
    assert_eq!(tree(&home), home_before, "the home folder is untouched");
}

/// `anthropics/skills`'s `pdf` as it was at an older commit, installed as if
/// from the default branch back then, then checked and updated against the
/// real codeload, in a scratch library.
/// `cargo test -p oculus-core --lib an_old_install_updates_from_github -- --ignored --nocapture`
#[test]
#[ignore]
fn an_old_install_updates_from_github() {
    // The commit before the latest one that changed `skills/pdf`.
    const OLD: &str = "2c5958ecac7cee2b583967a2c4981d0f4a75c579";
    let (_root, data, home) = library("skill-live-update");
    let home_before = tree(&home);
    let at_old = parse(&format!("anthropics/skills@{OLD}")).unwrap();
    let dir = stage::review_dir(&data, &stage::new_id().unwrap());
    let fetched = fetch_into(fetch::CODELOAD, &at_old, &dir).unwrap();
    assert_eq!(fetched.commit, OLD);
    let pdf = fetched.skills.iter().find(|s| s.name == "pdf").unwrap();
    let from_head = parse("anthropics/skills").unwrap();
    let plan = Plan {
        from: &pdf.dir,
        name: "pdf",
        source: &from_head,
        commit: OLD,
        rel: &pdf.rel,
    };
    install::install(&data, &plan, &[]).unwrap();
    stage::discard(&data, dir.file_name().unwrap().to_str().unwrap());

    let checked = update::check(&data, fetch::CODELOAD);
    let first = &checked[0].skills[0];
    let changes = update::changes(
        &installed_dir(&data).join("pdf"),
        first.candidate.as_ref().expect("an update"),
    );
    elog!(
        "check: {:?} from {} to {:?}; {} files change ({} added, {} removed)",
        first.status,
        first.commit,
        first.latest_commit,
        changes.len(),
        changes
            .iter()
            .filter(|c| c.change == update::ChangeKind::Added)
            .count(),
        changes
            .iter()
            .filter(|c| c.change == update::ChangeKind::Removed)
            .count(),
    );
    assert_eq!(first.status, update::Status::Available);
    let latest = first.latest_commit.clone().unwrap();
    update::update(&data, "pdf", first.candidate.as_ref().unwrap(), &latest).unwrap();
    let again = update::check(&data, fetch::CODELOAD);
    elog!(
        "after the update: {:?} at {}",
        again[0].skills[0].status,
        again[0].skills[0].commit
    );
    assert_eq!(again[0].skills[0].status, update::Status::Current);
    assert_eq!(tree(&home), home_before);
}
