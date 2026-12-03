//! Settings → Skills and MCP's Add skill and updates: the commands over
//! `agents::installed`. A fetch, or an update check, unpacks a repository
//! into a review folder and keeps it under an id for this app run; only the
//! dialog's Install or Update, with that id, changes the library. A
//! review's skills are readable through the skill file guard while it is
//! live (`skills::readable`).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::State;

use super::{Extras, SkillGroup};
use crate::agents::installed::{
    self, fetch::CODELOAD, find::ReviewFile, stage, update, Found, SourceRef,
};
use crate::harness::app::skills::{Skill, SkillSource};
use crate::harness::app::HarnessState;

/// A name another skill already has, by the group that has it.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Clash {
    Oculus,
    Personal,
    Installed,
    Plugin,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewSkill {
    pub name: String,
    pub description: String,
    pub rel: String,
    /// The staged `SKILL.md`, for the dialog's file list and preview.
    pub skill_md: PathBuf,
    pub files: Vec<ReviewFile>,
    pub clash: Option<Clash>,
    pub picked: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillReview {
    pub id: String,
    pub source: SourceRef,
    pub commit: String,
    pub skills: Vec<ReviewSkill>,
    pub audit_url: String,
}

/// One skill the student ticked, and the name to install it as.
#[derive(Deserialize, Clone, Debug)]
pub struct Pick {
    pub name: String,
    #[serde(rename = "as")]
    pub install_as: Option<String>,
}

/// A fetch waiting for its review, in this app run.
struct Review {
    source: SourceRef,
    commit: String,
    skills: Vec<Found>,
}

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

fn reviews() -> &'static Mutex<HashMap<String, Review>> {
    static REVIEWS: std::sync::OnceLock<Mutex<HashMap<String, Review>>> =
        std::sync::OnceLock::new();
    REVIEWS.get_or_init(Default::default)
}

/// The skills of every live review and update review, for the file guard.
pub fn staged_skills() -> Vec<Skill> {
    let skill = |name: &str, dir: &Path| {
        Some(Skill {
            name: name.to_string(),
            description: String::new(),
            path: std::fs::canonicalize(dir.join("SKILL.md")).ok()?,
            source: SkillSource::Personal,
            user_invocable: true,
        })
    };
    let mut out: Vec<Skill> = reviews()
        .lock()
        .unwrap()
        .values()
        .flat_map(|r| &r.skills)
        .filter_map(|f| skill(&f.name, &f.dir))
        .collect();
    out.extend(
        updates()
            .lock()
            .unwrap()
            .values()
            .flat_map(|u| &u.candidates)
            .filter_map(|(name, dir)| skill(name, dir)),
    );
    out
}

/// Every name taken, and by which group: the rows Settings lists, and each
/// plugin's skills by their name without the plugin's.
fn taken(extras: &Extras) -> HashMap<String, Clash> {
    let mut out = HashMap::new();
    for p in &extras.plugins {
        for s in &p.skills {
            out.insert(s.name.clone(), Clash::Plugin);
        }
    }
    for s in &extras.skills {
        let clash = match s.group {
            SkillGroup::Oculus => Clash::Oculus,
            SkillGroup::Installed => Clash::Installed,
            SkillGroup::Personal => Clash::Personal,
        };
        out.insert(s.name.clone(), clash);
    }
    for name in crate::agents::builtin_skills() {
        out.insert(name.to_string(), Clash::Oculus);
    }
    out
}

/// skills.sh's page for the repository, or for the skill the link named.
fn audit_url(src: &SourceRef) -> String {
    let base = format!("https://skills.sh/{}/{}", src.owner, src.repo);
    match &src.skill {
        Some(skill) => format!("{base}/{skill}"),
        None => base,
    }
}

/// The review of what `text` links to, against the names `taken`. Fetches
/// from `base`; a failure leaves no review folder.
fn review(
    data_dir: &Path,
    base: &str,
    text: &str,
    taken: &HashMap<String, Clash>,
) -> Result<SkillReview, String> {
    let source = installed::parse(text)?;
    stage::sweep(data_dir, stage::KEEP);
    let id = stage::new_id()?;
    let dir = stage::review_dir(data_dir, &id);
    let fetched = installed::fetch_into(base, &source, &dir)?;
    if let Some(named) = &source.skill {
        if !fetched.skills.iter().any(|s| &s.name == named) {
            stage::discard(data_dir, &id);
            return Err(format!(
                "There is no skill named {named} in this repository."
            ));
        }
    }
    let only = fetched.skills.len() == 1;
    let skills = fetched
        .skills
        .iter()
        .map(|f| ReviewSkill {
            name: f.name.clone(),
            description: f.description.clone(),
            rel: f.rel.clone(),
            skill_md: f.dir.join("SKILL.md"),
            files: f.files.clone(),
            clash: taken.get(&f.name).copied(),
            picked: source.skill.as_ref().map_or(only, |s| *s == f.name),
        })
        .collect();
    let out = SkillReview {
        id: id.clone(),
        audit_url: audit_url(&source),
        source: source.clone(),
        commit: fetched.commit.clone(),
        skills,
    };
    reviews().lock().unwrap().insert(
        id,
        Review {
            source,
            commit: fetched.commit,
            skills: fetched.skills,
        },
    );
    Ok(out)
}

/// Install `picks` from review `id`. Every pick is checked before any is
/// installed; one that fails takes back those installed before it. The
/// review is gone afterwards.
fn install(
    data_dir: &Path,
    id: &str,
    picks: &[Pick],
    taken: &HashMap<String, Clash>,
    off: &[String],
) -> Result<(), String> {
    let review = reviews()
        .lock()
        .unwrap()
        .remove(id)
        .ok_or("This review has expired. Paste the link again.")?;
    let result = install_review(data_dir, &review, picks, taken, off);
    if result.is_err() {
        // The student may pick again, or rename, from the same review.
        reviews().lock().unwrap().insert(id.to_string(), review);
        return result;
    }
    stage::discard(data_dir, id);
    result
}

fn install_review(
    data_dir: &Path,
    review: &Review,
    picks: &[Pick],
    taken: &HashMap<String, Clash>,
    off: &[String],
) -> Result<(), String> {
    if picks.is_empty() {
        return Err("Pick a skill to install.".into());
    }
    let mut plans = Vec::new();
    let mut names: Vec<&str> = Vec::new();
    for pick in picks {
        let found = review
            .skills
            .iter()
            .find(|s| s.name == pick.name)
            .ok_or_else(|| format!("{} is not in this review.", pick.name))?;
        let name = pick.install_as.as_deref().unwrap_or(&found.name).trim();
        if !installed::find::valid_name(name) {
            return Err(format!(
                "\"{name}\" cannot name a skill: use 1–64 lowercase letters, digits and hyphens."
            ));
        }
        if let Some(clash) = taken.get(name) {
            let whose = match clash {
                Clash::Oculus => "a built-in skill",
                Clash::Personal => "one of your skills",
                Clash::Installed => "an installed skill",
                Clash::Plugin => "a plugin's skill",
            };
            return Err(format!(
                "{name} is already the name of {whose}. Install it under another name."
            ));
        }
        if names.contains(&name) {
            return Err(format!("Two picks would both be named {name}."));
        }
        names.push(name);
        plans.push((found, name));
    }
    let mut done: Vec<&str> = Vec::new();
    for (found, name) in plans {
        let plan = installed::Plan {
            from: &found.dir,
            name,
            source: &review.source,
            commit: &review.commit,
            rel: &found.rel,
        };
        if let Err(e) = installed::install::install(data_dir, &plan, off) {
            for name in done {
                let _ = installed::remove(data_dir, name);
            }
            return Err(e);
        }
        done.push(name);
    }
    Ok(())
}

fn discard(data_dir: &Path, id: &str) {
    reviews().lock().unwrap().remove(id);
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

/// Fetch and unpack what a pasted link names, for review. Installs nothing.
#[tauri::command]
pub async fn harness_skill_fetch(
    state: State<'_, HarnessState>,
    text: String,
) -> Result<SkillReview, String> {
    let h = state.harness.clone();
    crate::runtime::blocking::run(move || {
        let data = crate::library::paths::data_dir();
        let taken = taken(&super::gather(&h, Default::default(), false));
        review(&data, CODELOAD, &text, &taken)
    })
    .await
}

/// Install the picked skills of a review this app run fetched.
#[tauri::command]
pub async fn harness_skill_install(
    state: State<'_, HarnessState>,
    id: String,
    picks: Vec<Pick>,
) -> Result<Extras, String> {
    let seen = super::seen::load().await;
    let h = state.harness.clone();
    crate::runtime::blocking::run(move || {
        let data = crate::library::paths::data_dir();
        let taken = taken(&super::gather(&h, Default::default(), false));
        let off = super::off::current(&data).skills.clone();
        install(&data, &id, &picks, &taken, &off)?;
        Ok(super::gather(&h, seen, false))
    })
    .await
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

/// Drop a review, an install's or an update's, and its folder.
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
    use crate::test_support::{codeload_zip, FakeServer, Reply, Scratch, CODELOAD_COMMIT};

    fn doc(name: &str) -> String {
        format!("---\nname: {name}\ndescription: Does {name}.\n---\n# {name}\n")
    }

    /// A repository of four skills, served as codeload serves it.
    fn server() -> FakeServer {
        let repo = codeload_zip(&[
            ("README.md", b"not a skill's"),
            ("skills/pdf/SKILL.md", doc("pdf").as_bytes()),
            ("skills/pdf/scripts/fill.py", b"print()"),
            ("skills/notes-kit/SKILL.md", doc("notes-kit").as_bytes()),
            ("skills/oculus-plan/SKILL.md", doc("oculus-plan").as_bytes()),
            (
                "skills/vercel-deploy/SKILL.md",
                doc("vercel-deploy").as_bytes(),
            ),
        ]);
        FakeServer::start(move |hit| match hit.url.as_str() {
            "/example-org/skills/zip/HEAD" => Reply::bytes(repo.clone()),
            _ => Reply::status(404, serde_json::json!({})),
        })
    }

    fn taken() -> HashMap<String, Clash> {
        [
            ("oculus-plan", Clash::Oculus),
            ("notes-kit", Clash::Personal),
            ("vercel-deploy", Clash::Plugin),
            ("already-here", Clash::Installed),
        ]
        .into_iter()
        .map(|(n, c)| (n.to_string(), c))
        .collect()
    }

    fn pick(name: &str, install_as: Option<&str>) -> Pick {
        Pick {
            name: name.into(),
            install_as: install_as.map(Into::into),
        }
    }

    #[test]
    fn a_review_marks_clashes_and_picks_the_named_skill() {
        let root = Scratch::new("skill-review");
        let fake = server();
        let all = review(&root, &fake.origin(), "example-org/skills", &taken()).unwrap();
        assert_eq!(all.commit, CODELOAD_COMMIT);
        assert_eq!(all.audit_url, "https://skills.sh/example-org/skills");
        let rows: Vec<_> = all
            .skills
            .iter()
            .map(|s| (s.name.as_str(), s.clash, s.picked))
            .collect();
        assert_eq!(
            rows,
            vec![
                ("notes-kit", Some(Clash::Personal), false),
                ("oculus-plan", Some(Clash::Oculus), false),
                ("pdf", None, false),
                ("vercel-deploy", Some(Clash::Plugin), false),
            ]
        );
        let pdf = &all.skills[2];
        assert!(pdf
            .files
            .iter()
            .any(|f| f.rel == "scripts/fill.py" && f.script));

        let named = review(
            &root,
            &fake.origin(),
            "https://skills.sh/example-org/skills/pdf",
            &taken(),
        )
        .unwrap();
        assert_eq!(named.audit_url, "https://skills.sh/example-org/skills/pdf");
        assert!(named.skills.iter().all(|s| s.picked == (s.name == "pdf")));
        let missing = review(
            &root,
            &fake.origin(),
            "npx skills add example-org/skills --skill nope",
            &taken(),
        );
        assert!(missing.unwrap_err().contains("no skill named nope"));
        assert!(review(&root, &fake.origin(), "not a link", &taken()).is_err());
        assert!(
            review(&root, &fake.origin(), "example-org/private", &taken())
                .unwrap_err()
                .contains("private or does not exist")
        );
        discard(&root, &all.id);
        discard(&root, &named.id);
        let left: Vec<_> = std::fs::read_dir(stage::reviews_dir(&root))
            .unwrap()
            .flatten()
            .collect();
        assert!(
            left.is_empty(),
            "a refused or discarded review leaves no folder"
        );
    }

    #[test]
    fn the_guard_admits_a_staged_skill_and_nothing_else_of_its_review() {
        use crate::harness::app::skill_files::{list, read};
        let root = Scratch::new("skill-review-guard");
        let fake = server();
        let r = review(&root, &fake.origin(), "example-org/skills", &taken()).unwrap();
        let staged = staged_skills();
        let pdf = r.skills.iter().find(|s| s.name == "pdf").unwrap();
        let doc = std::fs::canonicalize(&pdf.skill_md).unwrap();
        assert_eq!(list(&doc, &staged).unwrap()[0].rel, "SKILL.md");
        assert!(read(&doc.parent().unwrap().join("scripts/fill.py"), &staged).is_ok());
        let readme = stage::review_dir(&root, &r.id).join("repo/README.md");
        assert!(
            read(&readme, &staged).is_err(),
            "the repository's other files stay shut"
        );
        discard(&root, &r.id);
        assert!(
            read(&doc, &staged_skills()).is_err(),
            "a discarded review is shut"
        );
    }

    #[cfg(unix)]
    #[test]
    fn install_refuses_every_clash_and_renames_only_the_copy() {
        let root = Scratch::new("skill-install-clash");
        let data = root.join("data");
        crate::agents::ensure_library_docs(&data).unwrap();
        let fake = server();
        let r = review(&data, &fake.origin(), "example-org/skills", &taken()).unwrap();
        for (name, whose) in [
            ("oculus-plan", "a built-in skill"),
            ("notes-kit", "one of your skills"),
            ("vercel-deploy", "a plugin's skill"),
        ] {
            let err = install(&data, &r.id, &[pick(name, None)], &taken(), &[]).unwrap_err();
            assert!(err.contains(whose), "{name}: {err}");
        }
        let err = install(
            &data,
            &r.id,
            &[pick("pdf", Some("already-here"))],
            &taken(),
            &[],
        )
        .unwrap_err();
        assert!(err.contains("an installed skill"), "{err}");
        for bad in ["Pdf", "has space", "a/b", &"a".repeat(65)] {
            assert!(
                install(&data, &r.id, &[pick("pdf", Some(bad))], &taken(), &[]).is_err(),
                "{bad}"
            );
        }
        assert!(install(&data, &r.id, &[], &taken(), &[]).is_err());
        assert!(
            !crate::agents::installed::installed_dir(&data)
                .join("pdf")
                .exists(),
            "a refused install installs nothing"
        );

        // Two picks: one renamed past its clash.
        install(
            &data,
            &r.id,
            &[pick("pdf", None), pick("notes-kit", Some("notes-kit-2"))],
            &taken(),
            &[],
        )
        .unwrap();
        let installed = crate::agents::installed::installed_dir(&data);
        let renamed = std::fs::read_to_string(installed.join("notes-kit-2/SKILL.md")).unwrap();
        assert_eq!(
            renamed,
            doc("notes-kit").replacen("name: notes-kit", "name: notes-kit-2", 1)
        );
        assert_eq!(
            crate::agents::installed::installed_names(&data),
            vec!["notes-kit-2", "pdf"]
        );
        assert!(
            !stage::review_dir(&data, &r.id).exists(),
            "the review goes on install"
        );
        assert!(install(&data, &r.id, &[pick("pdf", None)], &taken(), &[])
            .unwrap_err()
            .contains("expired"));

        // The rows and the `/` menu read them as installed.
        let ctx = super::super::Ctx::new(&data, super::super::Homes::at(None));
        let extras = super::super::collect(
            &ctx,
            super::super::Inputs {
                installed: [true, true, false, false],
                claude: None,
                codex: None,
                seen: Default::default(),
                off: Default::default(),
            },
        );
        let pdf = extras.skills.iter().find(|s| s.name == "pdf").unwrap();
        assert_eq!(pdf.group, SkillGroup::Installed);
        assert_eq!(pdf.agents.len(), 2);
        let from = pdf.installed.as_ref().unwrap();
        assert_eq!(from.source, "example-org/skills/skills/pdf");
        assert_eq!(from.commit, CODELOAD_COMMIT);
        let menu =
            crate::harness::app::skills::scan(&crate::harness::app::skills::roots(&data, None));
        let pdf = menu.iter().find(|s| s.name == "pdf").unwrap();
        assert_eq!(pdf.source, SkillSource::Installed);
        let wire = serde_json::to_value(&extras).unwrap();
        let row = wire["skills"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["name"] == "pdf")
            .unwrap();
        assert_eq!(row["group"], "installed");
        assert_eq!(row["installed"]["commit"], CODELOAD_COMMIT);
        assert!(row["installed"]["installedAt"].is_string());
    }

    #[cfg(unix)]
    #[test]
    fn an_update_needs_its_review_and_shows_what_changes() {
        use crate::harness::app::skill_files::read;
        use crate::test_support::codeload_zip_with;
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
        let r = review(&data, &fake.origin(), "example-org/skills", &HashMap::new()).unwrap();
        install(&data, &r.id, &[pick("pdf", None)], &HashMap::new(), &[]).unwrap();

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
        let r = review(
            &data,
            CODELOAD,
            "https://skills.sh/anthropics/skills/pdf",
            &HashMap::new(),
        )
        .unwrap();
        install(
            &data,
            &r.id,
            &[pick("pdf", Some(NAME))],
            &HashMap::new(),
            &[],
        )
        .unwrap();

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
