//! Settings → Skills and MCP's installed skills: checking them for updates,
//! reviewing and applying one, and removing one, over `agents::installed`.
//! An update check unpacks each source repository into a review folder and
//! keeps it under an id for this app run; only the dialog's Update, with
//! that id, changes the library. A review's skills are readable through the
//! skill file guard while it is live (`skills::readable`).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::State;

use super::Extras;
use crate::agents::installed::{self, fetch::CODELOAD, find::ReviewFile, stage, update};
use crate::harness::app::skills::{Skill, SkillSource};
use crate::harness::app::HarnessState;

/// An update check's staged copies, by installed name, under one review id.
struct UpdateHeld {
    latest_commit: String,
    candidates: HashMap<String, PathBuf>,
}

fn updates() -> &'static Mutex<HashMap<String, UpdateHeld>> {
    static UPDATES: std::sync::OnceLock<Mutex<HashMap<String, UpdateHeld>>> =
        std::sync::OnceLock::new();
    UPDATES.get_or_init(Default::default)
}

/// The skills of every live update review, for the file guard.
pub fn staged_skills() -> Vec<Skill> {
    updates()
        .lock()
        .unwrap()
        .values()
        .flat_map(|u| &u.candidates)
        .filter_map(|(name, dir)| {
            Some(Skill {
                name: name.to_string(),
                description: String::new(),
                path: std::fs::canonicalize(dir.join("SKILL.md")).ok()?,
                source: SkillSource::Personal,
                user_invocable: true,
            })
        })
        .collect()
}

fn discard(data_dir: &Path, id: &str) {
    updates().lock().unwrap().remove(id);
    stage::discard(data_dir, id);
}

/// One installed skill, checked against its source.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillUpdate {
    pub name: String,
    pub commit: String,
    pub latest_commit: Option<String>,
    pub status: update::Status,
    pub reason: Option<String>,
    /// Set when an update is available: what `harness_skill_update_review`
    /// and `harness_skill_update` take.
    pub review_id: Option<String>,
}

/// What an update would change, for its review.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateReview {
    pub name: String,
    pub from_commit: String,
    pub to_commit: String,
    /// The staged new `SKILL.md`, as it would be installed.
    pub skill_md: PathBuf,
    /// The installed one.
    pub installed_skill_md: PathBuf,
    pub changes: Vec<update::Change>,
    pub files: Vec<ReviewFile>,
}

/// Check every installed skill against `base`. Earlier update reviews give
/// way to this check's.
fn check_updates(data_dir: &Path, base: &str) -> Vec<SkillUpdate> {
    let earlier: Vec<String> = updates()
        .lock()
        .unwrap()
        .drain()
        .map(|(id, _)| id)
        .collect();
    for id in earlier {
        stage::discard(data_dir, &id);
    }
    let mut out = Vec::new();
    for repo in update::check(data_dir, base) {
        if let Some(id) = &repo.review {
            let latest_commit = repo
                .skills
                .iter()
                .find_map(|s| s.latest_commit.clone())
                .unwrap_or_default();
            let candidates = repo
                .skills
                .iter()
                .filter_map(|s| Some((s.name.clone(), s.candidate.clone()?)))
                .collect();
            updates().lock().unwrap().insert(
                id.clone(),
                UpdateHeld {
                    latest_commit,
                    candidates,
                },
            );
        }
        for s in repo.skills {
            out.push(SkillUpdate {
                review_id: (s.status == update::Status::Available)
                    .then(|| repo.review.clone())
                    .flatten(),
                name: s.name,
                commit: s.commit,
                latest_commit: s.latest_commit,
                status: s.status,
                reason: s.reason,
            });
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// The staged copy of `name` under update review `id`.
fn candidate(id: &str, name: &str) -> Result<(PathBuf, String), String> {
    let held = updates().lock().unwrap();
    let review = held
        .get(id)
        .ok_or("This update's review has expired. Check for updates again.")?;
    let dir = review
        .candidates
        .get(name)
        .ok_or_else(|| format!("{name} has no update in this review."))?;
    Ok((dir.clone(), review.latest_commit.clone()))
}

fn update_review(data_dir: &Path, id: &str, name: &str) -> Result<UpdateReview, String> {
    let (dir, to_commit) = candidate(id, name)?;
    let installed = installed::installed_dir(data_dir).join(name);
    let entry = installed::lock::read(&installed::installed_dir(data_dir))
        .skills
        .get(name)
        .cloned()
        .ok_or_else(|| format!("{name} is not an installed skill."))?;
    Ok(UpdateReview {
        name: name.to_string(),
        from_commit: entry.commit,
        to_commit,
        skill_md: dir.join("SKILL.md"),
        installed_skill_md: installed.join("SKILL.md"),
        changes: update::changes(&installed, &dir),
        files: installed::find::files(&dir),
    })
}

/// Apply a reviewed update; its review id is needed, so nothing updates
/// without the review step. The review goes once it has no skill left.
fn apply_update(data_dir: &Path, id: &str, name: &str) -> Result<(), String> {
    let (dir, commit) = candidate(id, name)?;
    update::update(data_dir, name, &dir, &commit)?;
    let mut held = updates().lock().unwrap();
    let empty = held.get_mut(id).is_some_and(|u| {
        u.candidates.remove(name);
        u.candidates.is_empty()
    });
    if empty {
        held.remove(id);
        drop(held);
        stage::discard(data_dir, id);
    }
    Ok(())
}

/// Sweep review folders left from earlier runs, at startup.
pub fn sweep_reviews() {
    stage::sweep(&crate::library::paths::data_dir(), stage::KEEP);
}

/// Check every installed skill against its source. Only when asked: never
/// on a timer or at launch.
#[tauri::command]
pub async fn harness_skill_check_updates() -> Result<Vec<SkillUpdate>, String> {
    crate::runtime::blocking::run(|| {
        Ok(check_updates(&crate::library::paths::data_dir(), CODELOAD))
    })
    .await
}

/// What an available update would change.
#[tauri::command]
pub async fn harness_skill_update_review(
    review_id: String,
    name: String,
) -> Result<UpdateReview, String> {
    crate::runtime::blocking::run(move || {
        update_review(&crate::library::paths::data_dir(), &review_id, &name)
    })
    .await
}

/// Apply a reviewed update.
#[tauri::command]
pub async fn harness_skill_update(
    state: State<'_, HarnessState>,
    review_id: String,
    name: String,
) -> Result<Extras, String> {
    let seen = super::seen::load().await;
    let h = state.harness.clone();
    crate::runtime::blocking::run(move || {
        apply_update(&crate::library::paths::data_dir(), &review_id, &name)?;
        Ok(super::gather(&h, seen, false))
    })
    .await
}

/// Drop an update review and its folder.
#[tauri::command]
pub async fn harness_skill_discard(id: String) -> Result<(), String> {
    crate::runtime::blocking::run(move || {
        discard(&crate::library::paths::data_dir(), &id);
        Ok(())
    })
    .await
}

/// Remove an installed skill: its folder, links and lock entry, and its
/// name from what is switched off.
#[tauri::command]
pub async fn harness_skill_remove(
    state: State<'_, HarnessState>,
    name: String,
) -> Result<Extras, String> {
    let data = crate::library::paths::data_dir();
    if !installed::installed_names(&data).contains(&name) {
        return Err(format!("{name} is not an installed skill."));
    }
    let removing = data.clone();
    let gone = name.clone();
    crate::runtime::blocking::run(move || installed::remove(&removing, &gone)).await?;
    let mut off = (*super::off::current(&data)).clone();
    if off.skills.contains(&name) {
        off.skills.retain(|s| *s != name);
        super::switches::store(off).await?;
    }
    let seen = super::seen::load().await;
    let h = state.harness.clone();
    crate::runtime::blocking::run(move || Ok(super::gather(&h, seen, false))).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{codeload_zip_with, FakeServer, Reply, Scratch, CODELOAD_COMMIT};

    fn doc(name: &str) -> String {
        format!("---\nname: {name}\ndescription: Does {name}.\n---\n# {name}\n")
    }

    /// Install `skill` of the repository `link` names, served from `base`, as `name`.
    fn install_from(data: &Path, base: &str, link: &str, skill: &str, name: &str) {
        let source = installed::parse(link).unwrap();
        let dir = stage::review_dir(data, &stage::new_id().unwrap());
        let fetched = installed::fetch_into(base, &source, &dir).unwrap();
        let found = fetched.skills.iter().find(|s| s.name == skill).unwrap();
        let plan = installed::Plan {
            from: &found.dir,
            name,
            source: &source,
            commit: &fetched.commit,
            rel: &found.rel,
        };
        installed::install::install(data, &plan, &[]).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn an_update_needs_its_review_and_shows_what_changes() {
        use crate::harness::app::skill_files::read;
        let root = Scratch::new("skill-update-review");
        let data = root.join("data");
        crate::agents::ensure_library_docs(&data).unwrap();
        let served: std::sync::Arc<Mutex<Vec<u8>>> = Default::default();
        let serve = |entries: &[(&str, &[u8])], commit: &str| {
            *served.lock().unwrap() = codeload_zip_with(entries, &[], commit);
        };
        let held = served.clone();
        let fake = FakeServer::start(move |hit| match hit.url.as_str() {
            "/example-org/skills/zip/HEAD" => Reply::bytes(held.lock().unwrap().clone()),
            _ => Reply::status(404, serde_json::json!({})),
        });
        serve(
            &[("skills/pdf/SKILL.md", doc("pdf").as_bytes())],
            CODELOAD_COMMIT,
        );
        install_from(&data, &fake.origin(), "example-org/skills", "pdf", "pdf");

        let newer = "3333333333333333333333333333333333333333";
        serve(
            &[
                (
                    "skills/pdf/SKILL.md",
                    doc("pdf").replace("Does", "Now does").as_bytes(),
                ),
                ("skills/pdf/run.sh", b"#!/bin/sh\n"),
            ],
            newer,
        );
        let checked = check_updates(&data, &fake.origin());
        assert_eq!(checked.len(), 1);
        assert_eq!(checked[0].status, update::Status::Available);
        assert_eq!(checked[0].latest_commit.as_deref(), Some(newer));
        let id = checked[0].review_id.clone().unwrap();

        let rev = update_review(&data, &id, "pdf").unwrap();
        assert_eq!(
            (rev.from_commit.as_str(), rev.to_commit.as_str()),
            (CODELOAD_COMMIT, newer)
        );
        let changes: Vec<_> = rev
            .changes
            .iter()
            .map(|c| (c.rel.as_str(), c.change, c.script))
            .collect();
        assert_eq!(
            changes,
            vec![
                ("SKILL.md", update::ChangeKind::Changed, false),
                ("run.sh", update::ChangeKind::Added, true),
            ]
        );
        assert!(
            read(&rev.skill_md, &staged_skills()).is_ok(),
            "the guard admits the staged copy"
        );
        let wire = serde_json::to_value(&checked[0]).unwrap();
        assert_eq!(wire["status"], "available");
        assert!(wire["reviewId"].is_string() && wire["latestCommit"].is_string());

        assert!(apply_update(&data, "0".repeat(32).as_str(), "pdf")
            .unwrap_err()
            .contains("expired"));
        apply_update(&data, &id, "pdf").unwrap();
        let lock = installed::lock::read(&installed::installed_dir(&data));
        assert_eq!(lock.skills["pdf"].commit, newer);
        assert!(
            !stage::review_dir(&data, &id).exists(),
            "the review goes with its last skill"
        );
        assert!(
            apply_update(&data, &id, "pdf").is_err(),
            "a review is used once"
        );
        assert_eq!(
            check_updates(&data, &fake.origin())[0].status,
            update::Status::Current
        );

        // A new check's review is discarded like an install's.
        serve(
            &[("skills/pdf/SKILL.md", doc("pdf").as_bytes())],
            CODELOAD_COMMIT,
        );
        let again = check_updates(&data, &fake.origin());
        let id = again[0].review_id.clone().unwrap();
        discard(&data, &id);
        assert!(update_review(&data, &id, "pdf").is_err());
        assert!(!stage::review_dir(&data, &id).exists());
    }

    /// A skill installed from GitHub into a scratch library, under a name
    /// nothing else has, is listed by a strict Claude Code probe and by
    /// Codex's `skills/list` (each the test's own process, killed after),
    /// and no longer once removed. No turn, no model request.
    /// `cargo test -p oculus-harness --lib installed_skill_reaches_claude_and_codex -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn installed_skill_reaches_claude_and_codex() {
        use crate::harness::codex::{CodexServer, CodexSpawn, ListCall};
        use crate::harness::discover;
        use crate::harness::Provider;
        const NAME: &str = "oculus-live-pdf";
        let root = Scratch::new("skill-live-sessions");
        let data = root.join("data");
        crate::agents::ensure_library_docs(&data).unwrap();
        let agents = crate::agents::agents_dir(&data);
        install_from(
            &data,
            CODELOAD,
            "https://skills.sh/anthropics/skills/pdf",
            "pdf",
            NAME,
        );

        let claude_lists = || {
            let bin = discover::binary(Provider::Claude).expect("claude");
            let probe = crate::harness::claude::control_probe(
                &bin,
                &agents,
                &discover::child_env(),
                &[("i", "initialize"), ("d", "get_skills_dialog")],
                std::time::Duration::from_secs(30),
                "list its skills",
            );
            let dialog = probe.answers.get("d").expect("the dialog answered");
            let skills = crate::harness::claude::answer_of(dialog).unwrap()["skills"].clone();
            skills
                .as_array()
                .unwrap()
                .iter()
                .find(|s| s["name"] == NAME)
                .map(|s| s["source"].as_str().unwrap_or("").to_string())
        };
        let codex_lists = || {
            let server = CodexServer::spawn(CodexSpawn {
                bin: discover::binary(Provider::Codex).expect("codex"),
                env: discover::child_env(),
                raw_log: None,
                account_sink: None,
            })
            .unwrap();
            let listed = server.list(ListCall::Skills, &agents).unwrap();
            server.kill();
            listed["data"][0]["skills"]
                .as_array()
                .unwrap()
                .iter()
                .find(|s| s["name"] == NAME)
                .map(|s| {
                    (
                        s["scope"].as_str().unwrap_or("").to_string(),
                        s["path"].as_str().unwrap_or("").to_string(),
                    )
                })
        };
        let claude = claude_lists();
        let codex = codex_lists();
        elog!(
            "installed: claude source {claude:?}; codex (scope, path in skills-installed) {:?}",
            codex.as_ref().map(|(scope, p)| (
                scope.clone(),
                p.contains("skills-installed") || p.contains(".agents/skills")
            ))
        );
        crate::agents::installed::remove(&data, NAME).unwrap();
        let claude_after = claude_lists();
        let codex_after = codex_lists();
        elog!(
            "removed: claude {claude_after:?}; codex {:?}",
            codex_after.is_some()
        );
        assert!(claude.is_some() && codex.is_some());
        assert!(claude_after.is_none() && codex_after.is_none());
    }
}
