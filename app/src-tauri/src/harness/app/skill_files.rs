//! The files of one installed skill, for Settings → Skills and MCP: what its
//! folder holds and the text of one file. Both refuse any path that is not
//! inside the folder of a skill [`skills::readable`] found, after links
//! resolve: the same folders `harness_extras` lists skills from, so the page
//! can read a Personal skill in `~/.claude/skills` without opening the rest
//! of the home folder. Read-only: nothing here writes.

use std::path::{Path, PathBuf};

use serde::Serialize;

use super::skills::{self, Skill};

/// Folders deeper than this below a skill's own are not listed.
const MAX_DEPTH: usize = 6;
/// A skill folder listing stops here.
const MAX_FILES: usize = 500;
/// The largest file the page reads; a skill's files are prose and code.
const MAX_READ: u64 = 2 * 1024 * 1024;

/// One file in a skill's folder.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillFile {
    /// Relative to the skill's folder, `/`-separated.
    pub rel: String,
    /// Absolute, links resolved: what [`read`] takes.
    pub path: PathBuf,
    pub size: u64,
}

/// The folder of the installed skill whose `SKILL.md` is `doc`.
fn skill_dir(doc: &Path, installed: &[Skill]) -> Result<PathBuf, String> {
    let doc = std::fs::canonicalize(doc).map_err(|e| e.to_string())?;
    installed
        .iter()
        .find(|s| s.path == doc)
        .and_then(|s| s.path.parent().map(Path::to_path_buf))
        .ok_or_else(|| "not an installed skill".to_string())
}

/// Every file under the skill whose `SKILL.md` is `doc`, `SKILL.md` first and
/// the rest by path. Dot-names are skipped, and so is a link that leads out
/// of the folder.
pub fn list(doc: &Path, installed: &[Skill]) -> Result<Vec<SkillFile>, String> {
    let dir = skill_dir(doc, installed)?;
    let mut out = Vec::new();
    walk(&dir, &dir, 0, &mut out);
    out.sort_by(|a, b| {
        let first = |f: &SkillFile| f.rel != "SKILL.md";
        first(a).cmp(&first(b)).then_with(|| a.rel.cmp(&b.rel))
    });
    Ok(out)
}

fn walk(root: &Path, dir: &Path, depth: usize, out: &mut Vec<SkillFile>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<PathBuf> = entries.filter_map(|e| e.ok().map(|e| e.path())).collect();
    paths.sort();
    for path in paths {
        if out.len() >= MAX_FILES {
            return;
        }
        let hidden = path
            .file_name()
            .is_some_and(|n| n.to_string_lossy().starts_with('.'));
        let Ok(real) = std::fs::canonicalize(&path) else {
            continue;
        };
        if hidden || !real.starts_with(root) {
            continue;
        }
        let Ok(meta) = std::fs::metadata(&real) else {
            continue;
        };
        if meta.is_dir() {
            if depth < MAX_DEPTH {
                walk(root, &real, depth + 1, out);
            }
        } else if meta.is_file() {
            let Ok(rel) = real.strip_prefix(root) else {
                continue;
            };
            out.push(SkillFile {
                rel: crate::library::paths::slash_path(rel),
                path: real,
                size: meta.len(),
            });
        }
    }
}

/// The text of `path`, a file inside an installed skill's folder.
pub fn read(path: &Path, installed: &[Skill]) -> Result<String, String> {
    let real = std::fs::canonicalize(path).map_err(|e| e.to_string())?;
    let inside = installed
        .iter()
        .any(|s| s.path.parent().is_some_and(|dir| real.starts_with(dir)));
    if !inside {
        return Err("not a file of an installed skill".into());
    }
    let meta = std::fs::metadata(&real).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("not a file".into());
    }
    if meta.len() > MAX_READ {
        return Err("too large to preview".into());
    }
    std::fs::read_to_string(&real).map_err(|_| "not a text file".to_string())
}

#[tauri::command]
pub async fn harness_skill_files(skill: PathBuf) -> Result<Vec<SkillFile>, String> {
    crate::runtime::blocking::run(move || list(&skill, &skills::readable())).await
}

#[tauri::command]
pub async fn harness_skill_read(path: PathBuf) -> Result<String, String> {
    crate::runtime::blocking::run(move || read(&path, &skills::readable())).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::harness::app::skills::{scan, SkillSource};

    fn scratch(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("harness-skill-files-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::canonicalize(dir).unwrap()
    }

    fn skill(root: &Path) -> Vec<Skill> {
        let dir = root.join("skills").join("notes");
        std::fs::create_dir_all(dir.join("refs")).unwrap();
        std::fs::write(
            dir.join("SKILL.md"),
            "---\nname: notes\ndescription: Notes.\n---\n# Notes\n",
        )
        .unwrap();
        std::fs::write(dir.join("refs").join("style.md"), "Short lines.").unwrap();
        std::fs::write(dir.join(".DS_Store"), "x").unwrap();
        std::fs::write(root.join("secret.txt"), "not a skill's").unwrap();
        scan(&[(root.join("skills"), SkillSource::Personal)])
    }

    #[test]
    fn a_skill_lists_its_files_skill_md_first_without_dot_names() {
        let root = scratch("list");
        let installed = skill(&root);
        let files = list(&installed[0].path, &installed).unwrap();
        let rels: Vec<_> = files.iter().map(|f| f.rel.as_str()).collect();
        assert_eq!(rels, ["SKILL.md", "refs/style.md"]);
    }

    #[test]
    fn a_read_stays_inside_an_installed_skill() {
        let root = scratch("read");
        let installed = skill(&root);
        let dir = root.join("skills").join("notes");
        assert_eq!(
            read(&dir.join("refs").join("style.md"), &installed).unwrap(),
            "Short lines."
        );
        assert!(read(&root.join("secret.txt"), &installed).is_err());
        assert!(read(
            &dir.join("refs")
                .join("..")
                .join("..")
                .join("..")
                .join("secret.txt"),
            &installed
        )
        .is_err());
        assert!(list(&root.join("secret.txt"), &installed).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_link_out_of_the_folder_is_neither_listed_nor_read() {
        let root = scratch("link");
        let installed = skill(&root);
        let dir = root.join("skills").join("notes");
        std::os::unix::fs::symlink(root.join("secret.txt"), dir.join("leak.txt")).unwrap();
        let files = list(&installed[0].path, &installed).unwrap();
        assert!(files.iter().all(|f| f.rel != "leak.txt"));
        assert!(read(&dir.join("leak.txt"), &installed).is_err());
    }
}
