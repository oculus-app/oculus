//! The skills an unpacked repository holds: a `SKILL.md` at the folder the
//! link named, else every `skills/*/`, `.agents/skills/*/` and
//! `.claude/skills/*/`, else any folder holding a `SKILL.md` up to three
//! levels down. A skill needs a `name` (the Agent Skills rule: 1–64
//! lowercase letters, digits and single hyphens) and a `description`.

use std::path::{Path, PathBuf};

use serde::Serialize;

const SKILL_DOC: &str = "SKILL.md";
const CONVENTIONAL: [&str; 3] = ["skills", ".agents/skills", ".claude/skills"];
const MAX_DEPTH: usize = 3;
/// Extensions a review marks as a script.
const SCRIPTS: &[&str] = &[
    "sh",
    "bash",
    "zsh",
    "fish",
    "py",
    "js",
    "mjs",
    "cjs",
    "ts",
    "rb",
    "pl",
    "php",
    "ps1",
    "bat",
    "cmd",
    "exe",
    "lua",
    "applescript",
    "scpt",
];

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFile {
    pub rel: String,
    pub size: u64,
    pub script: bool,
}

/// One skill found.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Found {
    pub name: String,
    pub description: String,
    /// Its folder inside the repository ("" for the root).
    pub rel: String,
    pub dir: PathBuf,
    pub files: Vec<ReviewFile>,
}

/// Whether `name` may name a skill.
pub fn valid_name(name: &str) -> bool {
    (1..=64).contains(&name.len())
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !name.starts_with('-')
        && !name.ends_with('-')
        && !name.contains("--")
}

/// The skills under `root` (the unpacked repository), from `path` inside it.
pub fn find(root: &Path, path: Option<&str>) -> Result<Vec<Found>, String> {
    let base = match path {
        Some(p) => root.join(p),
        None => root.to_path_buf(),
    };
    if !base.is_dir() {
        return Err(format!(
            "There is no folder {} in this repository.",
            path.unwrap_or("")
        ));
    }
    let candidates = if base.join(SKILL_DOC).is_file() {
        vec![base.clone()]
    } else {
        let conventional: Vec<PathBuf> = CONVENTIONAL
            .iter()
            .flat_map(|c| subdirs(&base.join(c)))
            .filter(|d| d.join(SKILL_DOC).is_file())
            .collect();
        if conventional.is_empty() {
            let mut found = Vec::new();
            walk(&base, 1, &mut found);
            found
        } else {
            conventional
        }
    };
    let mut out: Vec<Found> = Vec::new();
    let mut refused = None;
    for dir in candidates {
        match read(root, &dir) {
            Ok(skill) if !out.iter().any(|s| s.name == skill.name) => out.push(skill),
            Ok(_) => {}
            Err(why) => {
                refused.get_or_insert(why);
            }
        }
    }
    if out.is_empty() {
        return Err(refused.unwrap_or_else(|| "No skills in this repository.".into()));
    }
    Ok(out)
}

fn subdirs(dir: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    out.sort();
    out
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > MAX_DEPTH {
        return;
    }
    for sub in subdirs(dir) {
        if sub.join(SKILL_DOC).is_file() {
            out.push(sub);
        } else {
            walk(&sub, depth + 1, out);
        }
    }
}

fn read(root: &Path, dir: &Path) -> Result<Found, String> {
    let rel = dir
        .strip_prefix(root)
        .map(|r| r.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    let shown = if rel.is_empty() {
        SKILL_DOC.to_string()
    } else {
        format!("{rel}/{SKILL_DOC}")
    };
    let text = std::fs::read_to_string(dir.join(SKILL_DOC))
        .map_err(|_| format!("{shown} is not readable text."))?;
    let front = crate::agents::frontmatter(&text)
        .ok_or_else(|| format!("{shown} has no readable frontmatter."))?;
    let name = front
        .get("name")
        .map(|n| n.trim().to_string())
        .unwrap_or_default();
    if name.is_empty() {
        return Err(format!("{shown} has no name."));
    }
    if !valid_name(&name) {
        return Err(format!(
            "{shown} is named \"{name}\": a skill's name is 1–64 lowercase letters, digits and hyphens."
        ));
    }
    let description = front
        .get("description")
        .map(|d| d.split_whitespace().collect::<Vec<_>>().join(" "))
        .unwrap_or_default();
    if description.is_empty() {
        return Err(format!("{shown} has no description."));
    }
    Ok(Found {
        name,
        description,
        rel,
        dir: dir.to_path_buf(),
        files: files(dir),
    })
}

/// Every file in a skill's folder, `SKILL.md` first, then by path.
pub fn files(dir: &Path) -> Vec<ReviewFile> {
    let mut out = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for p in subpaths(&d) {
            let Ok(meta) = std::fs::symlink_metadata(&p) else {
                continue;
            };
            if meta.is_dir() {
                stack.push(p);
            } else if meta.is_file() {
                let rel = p
                    .strip_prefix(dir)
                    .map(|r| r.to_string_lossy().replace('\\', "/"))
                    .unwrap_or_default();
                out.push(ReviewFile {
                    script: is_script(&p, &meta),
                    size: meta.len(),
                    rel,
                });
            }
        }
    }
    out.sort_by(|a, b| (a.rel != SKILL_DOC, &a.rel).cmp(&(b.rel != SKILL_DOC, &b.rel)));
    out
}

fn subpaths(dir: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .collect();
    out.sort();
    out
}

/// An executable bit, a `#!` first line, or a script's extension.
fn is_script(path: &Path, meta: &std::fs::Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o111 != 0 {
            return true;
        }
    }
    #[cfg(not(unix))]
    let _ = meta;
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase());
    if ext.is_some_and(|e| SCRIPTS.contains(&e.as_str())) {
        return true;
    }
    let mut head = [0u8; 2];
    use std::io::Read;
    std::fs::File::open(path)
        .and_then(|mut f| f.read_exact(&mut head))
        .is_ok_and(|()| &head == b"#!")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::Scratch;

    fn write(root: &Path, rel: &str, body: &str) {
        let p = root.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, body).unwrap();
    }

    fn doc(name: &str) -> String {
        format!("---\nname: {name}\ndescription: Does {name}.\n---\n# {name}\n")
    }

    fn names(found: &[Found]) -> Vec<(&str, &str)> {
        found
            .iter()
            .map(|f| (f.name.as_str(), f.rel.as_str()))
            .collect()
    }

    #[test]
    fn a_root_skill_wins_then_the_conventional_folders_then_a_search() {
        let root = Scratch::new("skill-find-root");
        write(&root, "SKILL.md", &doc("top"));
        write(&root, "skills/other/SKILL.md", &doc("other"));
        assert_eq!(names(&find(&root, None).unwrap()), vec![("top", "")]);

        let conv = Scratch::new("skill-find-conv");
        write(&conv, "skills/pdf/SKILL.md", &doc("pdf"));
        write(&conv, ".claude/skills/docx/SKILL.md", &doc("docx"));
        write(
            &conv,
            "deep/a/b/SKILL.md",
            &doc("ignored-when-conventional"),
        );
        assert_eq!(
            names(&find(&conv, None).unwrap()),
            vec![("pdf", "skills/pdf"), ("docx", ".claude/skills/docx")]
        );
        assert_eq!(
            names(&find(&conv, Some("skills/pdf")).unwrap()),
            vec![("pdf", "skills/pdf")]
        );

        let deep = Scratch::new("skill-find-deep");
        write(&deep, "a/b/c/SKILL.md", &doc("three-down"));
        write(&deep, "a/b/c/d/SKILL.md", &doc("inside-a-skill"));
        write(&deep, "w/x/y/z/SKILL.md", &doc("four-down"));
        assert_eq!(
            names(&find(&deep, None).unwrap()),
            vec![("three-down", "a/b/c")]
        );
        assert!(find(&deep, Some("missing"))
            .unwrap_err()
            .contains("no folder missing"));
        let empty = Scratch::new("skill-find-empty");
        assert_eq!(
            find(&empty, None).unwrap_err(),
            "No skills in this repository."
        );
    }

    #[test]
    fn a_skill_needs_a_good_name_and_a_description() {
        for (front, why) in [
            ("---\ndescription: d\n---\n", "has no name"),
            ("---\nname: Upper\ndescription: d\n---\n", "lowercase"),
            ("---\nname: has space\ndescription: d\n---\n", "lowercase"),
            ("---\nname: a/b\ndescription: d\n---\n", "lowercase"),
            (
                &format!("---\nname: {}\ndescription: d\n---\n", "a".repeat(65)),
                "lowercase",
            ),
            ("---\nname: ok-name\n---\n", "no description"),
            ("no frontmatter", "no readable frontmatter"),
        ] {
            let root = Scratch::new("skill-find-bad");
            write(&root, "SKILL.md", front);
            let err = find(&root, None).unwrap_err();
            assert!(err.contains(why), "{front:?}: {err}");
        }
        assert!(valid_name(&"a".repeat(64)) && valid_name("pdf-2"));
        assert!(!valid_name("-a") && !valid_name("a--b") && !valid_name(""));
    }

    #[test]
    fn files_are_listed_with_scripts_marked() {
        let root = Scratch::new("skill-find-files");
        write(&root, "SKILL.md", &doc("s"));
        write(&root, "scripts/run.py", "print()");
        write(&root, "bin/tool", "#!/bin/sh\n");
        write(&root, "ref/notes.md", "notes");
        let found = find(&root, None).unwrap();
        let files: Vec<_> = found[0]
            .files
            .iter()
            .map(|f| (f.rel.as_str(), f.script))
            .collect();
        assert_eq!(
            files,
            vec![
                ("SKILL.md", false),
                ("bin/tool", true),
                ("ref/notes.md", false),
                ("scripts/run.py", true),
            ]
        );
    }
}
