//! Copying a reviewed skill into `agents/skills-installed/<name>/`, linking
//! it beside the built-ins, and removing it. The folder is app-owned like
//! `agents/skills/`: agents may read it and may not write it. Nothing is
//! written outside the library.

use std::path::{Path, PathBuf};

use super::link::SourceRef;
use super::lock::{self, LockEntry};
use crate::agents::links::{unlink, SCANNED_SKILL_DIRS};
use crate::agents::{agents_dir, SKILLS_DIR, SKILL_DOC_NAME};

/// The installed skills' folder, beside `skills/`.
pub const INSTALLED_DIR: &str = "skills-installed";

pub fn installed_dir(data_dir: &Path) -> PathBuf {
    agents_dir(data_dir).join(INSTALLED_DIR)
}

/// The installed skills by name: each folder holding a `SKILL.md`.
pub fn installed_names(data_dir: &Path) -> Vec<String> {
    let mut out: Vec<String> = std::fs::read_dir(installed_dir(data_dir))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().join(SKILL_DOC_NAME).is_file())
        .filter_map(|e| e.file_name().to_str().map(str::to_string))
        .filter(|n| !n.starts_with('.'))
        .collect();
    out.sort();
    out
}

/// One skill to install: its staged folder, the name it is installed as,
/// and where it came from.
pub struct Plan<'a> {
    pub from: &'a Path,
    pub name: &'a str,
    pub source: &'a SourceRef,
    pub commit: &'a str,
    /// Its folder in the repository.
    pub rel: &'a str,
}

/// Copy, rename if asked, record and link one skill. A name already
/// installed is refused (the caller has refused every other clash). On a
/// failure nothing of it is left.
pub fn install(data_dir: &Path, plan: &Plan, off: &[String]) -> Result<LockEntry, String> {
    if !super::find::valid_name(plan.name) {
        return Err(format!(
            "\"{}\" cannot name a skill: use 1–64 lowercase letters, digits and hyphens.",
            plan.name
        ));
    }
    let root = installed_dir(data_dir);
    let target = root.join(plan.name);
    if target.exists() {
        return Err(format!("A skill named {} is already installed.", plan.name));
    }
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let partial = root.join(format!(".{}.partial", plan.name));
    let _ = std::fs::remove_dir_all(&partial);
    let copied = copy_dir(plan.from, &partial)
        .and_then(|()| rename_in_frontmatter(&partial.join(SKILL_DOC_NAME), plan.name))
        .and_then(|()| std::fs::rename(&partial, &target).map_err(|e| e.to_string()));
    if let Err(e) = copied {
        let _ = std::fs::remove_dir_all(&partial);
        return Err(format!("cannot install {}: {e}", plan.name));
    }
    let recorded = record(&root, &target, plan);
    let linked = recorded.and_then(|entry| {
        if !off.iter().any(|o| o == plan.name) {
            link(data_dir, plan.name)?;
        }
        Ok(entry)
    });
    if linked.is_err() {
        let _ = remove(data_dir, plan.name);
    }
    linked
}

fn record(root: &Path, target: &Path, plan: &Plan) -> Result<LockEntry, String> {
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let entry = LockEntry {
        source: format!("{}/{}", plan.source.owner, plan.source.repo),
        source_type: "github".into(),
        source_url: format!(
            "https://github.com/{}/{}",
            plan.source.owner, plan.source.repo
        ),
        git_ref: plan.source.git_ref.clone(),
        commit: plan.commit.to_string(),
        path: plan.rel.to_string(),
        hash: lock::folder_hash(target)?,
        installed_at: now.clone(),
        updated_at: now,
    };
    let mut held = lock::read(root);
    held.skills.insert(plan.name.to_string(), entry.clone());
    lock::write(root, &held)?;
    Ok(entry)
}

/// Remove an installed skill: its links, its folder and its lock entry.
pub fn remove(data_dir: &Path, name: &str) -> Result<(), String> {
    if !super::find::valid_name(name) {
        return Err(format!("{name} is not an installed skill."));
    }
    for scanned in SCANNED_SKILL_DIRS {
        unlink(
            &agents_dir(data_dir)
                .join(scanned)
                .join(SKILLS_DIR)
                .join(name),
            name,
        )?;
    }
    let root = installed_dir(data_dir);
    match std::fs::remove_dir_all(root.join(name)) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("cannot remove {name}: {e}")),
    }
    let mut held = lock::read(&root);
    if held.skills.remove(name).is_some() {
        lock::write(&root, &held)?;
    }
    Ok(())
}

/// Link every installed skill but those in `off`, unlink those, and drop a
/// link left to an installed skill that is gone.
pub fn link_all(data_dir: &Path, off: &[String]) -> Result<(), String> {
    let names = installed_names(data_dir);
    for name in &names {
        if off.iter().any(|o| o == name) {
            for scanned in SCANNED_SKILL_DIRS {
                let link = agents_dir(data_dir)
                    .join(scanned)
                    .join(SKILLS_DIR)
                    .join(name);
                unlink(&link, name)?;
            }
        } else {
            link(data_dir, name)?;
        }
    }
    let prefix = format!("../../{INSTALLED_DIR}/");
    for scanned in SCANNED_SKILL_DIRS {
        let dir = agents_dir(data_dir).join(scanned).join(SKILLS_DIR);
        for e in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let stale = std::fs::read_link(e.path()).is_ok_and(|t| {
                t.to_string_lossy()
                    .strip_prefix(&prefix)
                    .is_some_and(|n| !names.iter().any(|m| m == n))
            });
            if stale {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
    Ok(())
}

/// Link one installed skill under both scanned folders, as the built-ins
/// are: a relative link on Unix, a managed copy elsewhere.
pub(super) fn link(data_dir: &Path, name: &str) -> Result<(), String> {
    let target = format!("../../{INSTALLED_DIR}/{name}");
    for scanned in SCANNED_SKILL_DIRS {
        let into = agents_dir(data_dir).join(scanned).join(SKILLS_DIR);
        std::fs::create_dir_all(&into).map_err(|e| e.to_string())?;
        let link = into.join(name);
        match std::fs::symlink_metadata(&link) {
            Ok(meta) if meta.file_type().is_symlink() => {
                if std::fs::read_link(&link).is_ok_and(|t| t == Path::new(&target)) {
                    continue;
                }
                std::fs::remove_file(&link).map_err(|e| format!("cannot relink {name}: {e}"))?;
            }
            Ok(meta)
                if meta.is_dir()
                    && link
                        .join(format!("{SKILL_DOC_NAME}.oculus-managed"))
                        .is_file() =>
            {
                continue;
            }
            Ok(_) => {
                elog!("[oculus] {} is not ours — left alone", link.display());
                continue;
            }
            Err(_) => {}
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(&target, &link)
            .map_err(|e| format!("cannot link {name}: {e}"))?;
        #[cfg(not(unix))]
        {
            copy_dir(&installed_dir(data_dir).join(name), &link)?;
            std::fs::write(
                link.join(format!("{SKILL_DOC_NAME}.oculus-managed")),
                lock::folder_hash(&link)?,
            )
            .map_err(|e| format!("cannot link {name}: {e}"))?;
        }
    }
    Ok(())
}

/// Copy a folder's files and folders; links are not followed or copied.
pub(super) fn copy_dir(from: &Path, to: &Path) -> Result<(), String> {
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;
    for e in std::fs::read_dir(from)
        .map_err(|e| e.to_string())?
        .flatten()
    {
        let src = e.path();
        let dst = to.join(e.file_name());
        let meta = std::fs::symlink_metadata(&src).map_err(|e| e.to_string())?;
        if meta.is_dir() {
            copy_dir(&src, &dst)?;
        } else if meta.is_file() {
            std::fs::copy(&src, &dst).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Set the frontmatter's `name` to `name` in a copied `SKILL.md`, the
/// Agent Skills rule being that a folder's name is its skill's. Only that
/// line changes; a file already naming it is left as it is.
pub(super) fn rename_in_frontmatter(doc: &Path, name: &str) -> Result<(), String> {
    let text = std::fs::read_to_string(doc).map_err(|e| e.to_string())?;
    let mut out = String::with_capacity(text.len());
    let mut in_front = false;
    let mut done = false;
    for (i, line) in text.split_inclusive('\n').enumerate() {
        let bare = line.trim_end();
        if i == 0 && bare.trim_start_matches('\u{feff}') == "---" {
            in_front = true;
        } else if in_front && (bare == "---" || bare == "...") {
            in_front = false;
        } else if in_front && !done && bare.starts_with("name:") {
            done = true;
            if bare["name:".len()..].trim().trim_matches(['"', '\'']) == name {
                return Ok(());
            }
            let ending = &line[bare.len()..];
            out.push_str(&format!("name: {name}{ending}"));
            continue;
        }
        out.push_str(line);
    }
    if !done {
        return Err("its SKILL.md has no name line".into());
    }
    std::fs::write(doc, out).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_rename_touches_only_the_frontmatter_name() {
        let dir = crate::test_support::Scratch::new("skill-rename");
        let doc = dir.join("SKILL.md");
        let body =
            "---\nname: pdf\ndescription: Reads pdf files.\n---\n\nname: pdf stays in the body\n";
        std::fs::write(&doc, body).unwrap();
        rename_in_frontmatter(&doc, "pdf-tools").unwrap();
        assert_eq!(
            std::fs::read_to_string(&doc).unwrap(),
            "---\nname: pdf-tools\ndescription: Reads pdf files.\n---\n\nname: pdf stays in the body\n"
        );
        rename_in_frontmatter(&doc, "pdf-tools").unwrap();
        std::fs::write(&doc, "---\ndescription: none\n---\nname: x\n").unwrap();
        assert!(rename_in_frontmatter(&doc, "y").is_err());
    }
}
