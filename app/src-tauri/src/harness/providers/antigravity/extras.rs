//! What Settings switched off, for Antigravity: a workspace discovery
//! manifest, `agents/.agents/skills.json`, whose top-level `exclude` hides
//! each named skill folder everywhere but `~/.gemini/skills` and
//! `~/.gemini/antigravity-cli/skills` (documented, not measured). agy has no
//! per-run switch for a plugin or an MCP server. The file is app-owned: no
//! other CLI reads it (Codex, Claude Code and opencode name no `skills.json`).

use std::path::{Path, PathBuf};

/// Where agy looks for it, under its cwd, the agents folder.
pub fn skills_manifest_path(agents_dir: &Path) -> PathBuf {
    agents_dir.join(".agents").join("skills.json")
}

/// The manifest that hides `exclude` (skill folder names, exact match), or
/// `None` when nothing is off.
pub fn skills_manifest(exclude: &[String]) -> Option<String> {
    if exclude.is_empty() {
        return None;
    }
    let mut names = exclude.to_vec();
    names.sort();
    names.dedup();
    Some(serde_json::json!({ "exclude": names }).to_string())
}

/// Write the manifest, or remove it when nothing is off.
pub fn write_skills_manifest(agents_dir: &Path, exclude: &[String]) -> Result<(), String> {
    let path = skills_manifest_path(agents_dir);
    match skills_manifest(exclude) {
        Some(body) => {
            if std::fs::read_to_string(&path).is_ok_and(|b| b == body) {
                return Ok(());
            }
            if let Some(dir) = path.parent() {
                std::fs::create_dir_all(dir)
                    .map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
            }
            std::fs::write(&path, body).map_err(|e| format!("cannot write {}: {e}", path.display()))
        }
        None => match std::fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("cannot remove {}: {e}", path.display())),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_manifest_excludes_by_folder_name_and_goes_when_nothing_is_off() {
        assert_eq!(
            skills_manifest(&["notes".into(), "agy-own".into(), "notes".into()]).as_deref(),
            Some(r#"{"exclude":["agy-own","notes"]}"#)
        );
        assert!(skills_manifest(&[]).is_none());
        let dir = crate::test_support::Scratch::new("agy-skills-manifest");
        write_skills_manifest(&dir, &["notes".into()]).unwrap();
        assert!(skills_manifest_path(&dir).is_file());
        write_skills_manifest(&dir, &[]).unwrap();
        assert!(!skills_manifest_path(&dir).exists());
        write_skills_manifest(&dir, &[]).unwrap();
    }
}
