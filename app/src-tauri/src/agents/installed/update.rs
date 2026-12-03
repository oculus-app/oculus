//! Checking installed skills against their sources, and updating one after
//! its review. A check fetches each repository once, at the ref the lock
//! holds (`HEAD` without one), with the install's limits, and stages each
//! skill as it would be installed (renamed as it was), so its hash compares
//! with the lock's. Only a skill whose files differ is "available", and the
//! staged copy is what an update installs. It runs only when asked.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::install::{copy_dir, installed_dir, rename_in_frontmatter};
use super::link::SourceRef;
use super::lock::{self, LockEntry};
use super::{archive, fetch, find, stage};

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    /// Its files are the source's.
    Current,
    /// The source's files differ; a review is staged.
    Available,
    /// The repository answered, but the skill is no longer in it.
    Gone,
    /// The repository could not be fetched or unpacked.
    Failed,
}

/// One installed skill, checked.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Checked {
    pub name: String,
    pub commit: String,
    pub latest_commit: Option<String>,
    pub status: Status,
    pub reason: Option<String>,
    /// The staged copy an update would install, for "available".
    pub candidate: Option<PathBuf>,
}

/// One repository's skills, checked from one fetch, and the review id its
/// staged copies sit under when any is available.
#[derive(Clone, Debug)]
pub struct RepoCheck {
    pub review: Option<String>,
    pub skills: Vec<Checked>,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ChangeKind {
    Added,
    Removed,
    Changed,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub rel: String,
    pub change: ChangeKind,
    pub script: bool,
}

/// A repository and the ref its skills were installed at.
type RepoAt = (String, Option<String>);

/// Check every lock entry, one fetch per repository and ref, from `base`.
pub fn check(data_dir: &Path, base: &str) -> Vec<RepoCheck> {
    stage::sweep(data_dir, stage::KEEP);
    let held = lock::read(&installed_dir(data_dir));
    let mut by_repo: BTreeMap<RepoAt, Vec<(String, LockEntry)>> = BTreeMap::new();
    for (name, entry) in held.skills {
        by_repo
            .entry((entry.source.clone(), entry.git_ref.clone()))
            .or_default()
            .push((name, entry));
    }
    by_repo
        .into_iter()
        .map(|((source, git_ref), entries)| check_repo(data_dir, base, &source, git_ref, &entries))
        .collect()
}

fn check_repo(
    data_dir: &Path,
    base: &str,
    source: &str,
    git_ref: Option<String>,
    entries: &[(String, LockEntry)],
) -> RepoCheck {
    let failed = |reason: String| RepoCheck {
        review: None,
        skills: entries
            .iter()
            .map(|(name, e)| Checked {
                name: name.clone(),
                commit: e.commit.clone(),
                latest_commit: None,
                status: Status::Failed,
                reason: Some(reason.clone()),
                candidate: None,
            })
            .collect(),
    };
    let Some((owner, repo)) = source.split_once('/') else {
        return failed("Its source is not owner/repo.".into());
    };
    let src = SourceRef {
        owner: owner.into(),
        repo: repo.into(),
        git_ref,
        path: None,
        skill: None,
    };
    let id = match stage::new_id() {
        Ok(id) => id,
        Err(e) => return failed(e),
    };
    let dir = stage::review_dir(data_dir, &id);
    let unpacked = fetch::download(base, &src).and_then(|zip| {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        archive::unpack(&zip, &dir.join("repo"))
    });
    let commit = match unpacked {
        Ok(u) => u.commit,
        Err(reason) => {
            stage::discard(data_dir, &id);
            return failed(reason);
        }
    };
    let repo_dir = dir.join("repo");
    let skills: Vec<Checked> = entries
        .iter()
        .map(|(name, entry)| check_skill(&repo_dir, &dir, name, entry, &commit))
        .collect();
    let available = skills.iter().any(|s| s.status == Status::Available);
    if !available {
        stage::discard(data_dir, &id);
    }
    RepoCheck {
        review: available.then_some(id),
        skills,
    }
}

fn check_skill(repo: &Path, dir: &Path, name: &str, entry: &LockEntry, latest: &str) -> Checked {
    let mut out = Checked {
        name: name.to_string(),
        commit: entry.commit.clone(),
        latest_commit: Some(latest.to_string()),
        status: Status::Current,
        reason: None,
        candidate: None,
    };
    // At its folder in the repository, else anywhere under the same name.
    let at_path = find::find(repo, Some(entry.path.as_str()).filter(|p| !p.is_empty()))
        .ok()
        .and_then(|found| found.into_iter().find(|f| f.rel == entry.path));
    let found = at_path.or_else(|| {
        find::find(repo, None)
            .ok()
            .and_then(|all| all.into_iter().find(|f| f.name == name))
    });
    let Some(found) = found else {
        out.status = Status::Gone;
        out.reason = Some(format!("{name} is no longer in {}.", entry.source));
        return out;
    };
    let candidate = dir.join("candidates").join(name);
    let staged = copy_dir(&found.dir, &candidate)
        .and_then(|()| rename_in_frontmatter(&candidate.join("SKILL.md"), name))
        .and_then(|()| lock::folder_hash(&candidate));
    match staged {
        Ok(hash) if hash == entry.hash => {}
        Ok(_) => {
            out.status = Status::Available;
            out.candidate = Some(candidate);
        }
        Err(e) => {
            out.status = Status::Failed;
            out.reason = Some(format!("Could not stage the new version: {e}"));
        }
    }
    out
}

/// What an update would change, file by file, against the installed copy.
pub fn changes(installed: &Path, candidate: &Path) -> Vec<Change> {
    let old = find::files(installed);
    let new = find::files(candidate);
    let mut out = Vec::new();
    for f in &new {
        match old.iter().find(|o| o.rel == f.rel) {
            None => out.push(Change {
                rel: f.rel.clone(),
                change: ChangeKind::Added,
                script: f.script,
            }),
            Some(_) => {
                let same = std::fs::read(installed.join(&f.rel)).ok()
                    == std::fs::read(candidate.join(&f.rel)).ok();
                if !same {
                    out.push(Change {
                        rel: f.rel.clone(),
                        change: ChangeKind::Changed,
                        script: f.script,
                    });
                }
            }
        }
    }
    for o in &old {
        if !new.iter().any(|f| f.rel == o.rel) {
            out.push(Change {
                rel: o.rel.clone(),
                change: ChangeKind::Removed,
                script: o.script,
            });
        }
    }
    out.sort_by(|a, b| a.rel.cmp(&b.rel));
    out
}

/// Replace installed skill `name` with `candidate` (a checked, reviewed
/// copy) from `commit`. The new copy is staged beside the old and swapped in
/// by rename, so a failure leaves the old folder and its lock entry. Its
/// links and its switch are kept.
pub fn update(data_dir: &Path, name: &str, candidate: &Path, commit: &str) -> Result<(), String> {
    let root = installed_dir(data_dir);
    let current = root.join(name);
    let mut held = lock::read(&root);
    let Some(entry) = held.skills.get(name).cloned() else {
        return Err(format!("{name} is not an installed skill."));
    };
    if !current.join("SKILL.md").is_file() {
        return Err(format!("{name} is not an installed skill."));
    }
    let incoming = root.join(format!(".{name}.update"));
    let outgoing = root.join(format!(".{name}.old"));
    let _ = std::fs::remove_dir_all(&incoming);
    let _ = std::fs::remove_dir_all(&outgoing);
    let fail = |e: String| {
        let _ = std::fs::remove_dir_all(&incoming);
        format!("Could not update {name}: {e}")
    };
    copy_dir(candidate, &incoming).map_err(fail)?;
    let hash = lock::folder_hash(&incoming).map_err(fail)?;
    std::fs::rename(&current, &outgoing).map_err(|e| fail(e.to_string()))?;
    if let Err(e) = std::fs::rename(&incoming, &current) {
        let _ = std::fs::rename(&outgoing, &current);
        return Err(fail(e.to_string()));
    }
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    held.skills.insert(
        name.to_string(),
        LockEntry {
            commit: commit.to_string(),
            hash,
            updated_at: now,
            ..entry
        },
    );
    if let Err(e) = lock::write(&root, &held) {
        // The lock still names the old version, so the old folder goes back.
        let _ = std::fs::rename(&current, &incoming);
        let _ = std::fs::rename(&outgoing, &current);
        let _ = std::fs::remove_dir_all(&incoming);
        return Err(format!("Could not update {name}: {e}"));
    }
    let _ = std::fs::remove_dir_all(&outgoing);
    relink_copies(data_dir, name)
}

/// A managed copy (Windows) holds the old files: replace it where it is.
/// A symlink names the folder, which the swap kept, so it needs nothing.
#[cfg(unix)]
fn relink_copies(_data_dir: &Path, _name: &str) -> Result<(), String> {
    Ok(())
}

#[cfg(not(unix))]
fn relink_copies(data_dir: &Path, name: &str) -> Result<(), String> {
    use crate::agents::links::{unlink, SCANNED_SKILL_DIRS};
    let mut was_linked = false;
    for scanned in SCANNED_SKILL_DIRS {
        let link = crate::agents::agents_dir(data_dir)
            .join(scanned)
            .join(crate::agents::SKILLS_DIR)
            .join(name);
        if link.exists() {
            was_linked = true;
            unlink(&link, name)?;
        }
    }
    if was_linked {
        super::install::link(data_dir, name)?;
    }
    Ok(())
}
