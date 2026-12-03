//! Turning the stored row into each bridge's payload at spawn, and
//! `harness_extras_set`, which stores it and applies what is not per run:
//! built-in skills' links (`agents::relink_skills`) and Antigravity's
//! exclude manifest. Claude Code's `--settings` and Codex's thread config
//! are built by their bridges from the row; opencode's file is rendered
//! before its server starts.

use std::path::Path;

use serde_json::{Map, Value};

use super::off::{self, ExtrasOff};
use super::{folders, Homes};
use crate::harness::Provider;

/// A Codex chat thread's config keys for what is off.
pub fn codex_payload(off: &ExtrasOff) -> Map<String, Value> {
    if off.is_empty() {
        return Map::new();
    }
    crate::harness::codex::extras_config(off, &super::codex::configured(&Homes::from_env()))
}

/// opencode's `permission.skill` rule and `mcp` stubs for what is off.
pub fn opencode_payload(data_dir: &Path) -> (Value, Value) {
    let off = off::current(data_dir);
    let configured = super::opencode::configured_servers(&Homes::from_env());
    crate::harness::opencode::extras_rules(&off, &configured)
}

/// The skill folder names agy's manifest excludes for `off`: each off name,
/// and the folder of every skill by that name in a folder agy loads.
fn antigravity_exclude(data_dir: &Path, homes: &Homes, off: &ExtrasOff) -> Vec<String> {
    if off.skills.is_empty() {
        return Vec::new();
    }
    let folders = folders::skill_folders(data_dir, homes);
    let mut out = off.skills.clone();
    for (i, skill) in folders::scan_all(&folders) {
        let folder = &folders[i];
        if !folder.loads(Provider::Antigravity) || !off.skills.contains(&skill.name) {
            continue;
        }
        let name = skill.path.parent().and_then(Path::file_name);
        if let Some(name) = name {
            out.push(name.to_string_lossy().into_owned());
        }
    }
    out.sort();
    out.dedup();
    out
}

/// Write (or remove) `agents/.agents/skills.json` for the row now held.
pub fn write_antigravity_manifest(data_dir: &Path) -> Result<(), String> {
    write_manifest(data_dir, &Homes::from_env(), &off::current(data_dir))
}

fn write_manifest(data_dir: &Path, homes: &Homes, off: &ExtrasOff) -> Result<(), String> {
    let exclude = antigravity_exclude(data_dir, homes, off);
    crate::harness::antigravity::write_skills_manifest(
        &crate::agents::agents_dir(data_dir),
        &exclude,
    )
}

/// What is not per run, applied now: the built-in skills' links and agy's
/// manifest. Nothing outside the library is written.
fn apply(data_dir: &Path, homes: &Homes, off: &ExtrasOff) -> Result<(), String> {
    crate::agents::relink_skills(data_dir, &off.skills)?;
    write_manifest(data_dir, homes, off)
}

/// Store what is switched off, as the page sends it (`ExtrasOff`), and
/// apply it. A locked built-in skill or a plugin's own server is dropped,
/// not stored; what is stored comes back. Writes are one at a time.
#[tauri::command]
pub async fn harness_extras_set(off: Value) -> Result<ExtrasOff, String> {
    store(ExtrasOff::parse(&off).validated()).await
}

/// Store `off` and apply it, one write at a time; what is stored comes back.
pub(super) async fn store(off: ExtrasOff) -> Result<ExtrasOff, String> {
    static WRITING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _one = WRITING.lock().await;
    let json = serde_json::to_string(&off).map_err(|e| e.to_string())?;
    let pool = crate::db::store::open_pool().await?;
    crate::db::store::set_setting(&pool, off::KEY, &json).await?;
    let data = crate::library::paths::data_dir();
    off::replace(&data, off.clone());
    let stored = off.clone();
    crate::runtime::blocking::run(move || apply(&data, &Homes::from_env(), &off)).await?;
    Ok(stored)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::Scratch;
    use serde_json::json;

    fn skill(dir: &Path, folder: &str, name: &str) {
        let dir = dir.join(folder);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("SKILL.md"),
            format!("---\nname: {name}\ndescription: d\n---\n"),
        )
        .unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn applying_unlinks_off_built_ins_writes_agys_manifest_and_nothing_outside() {
        let root = Scratch::new("extras-apply");
        let data = root.join("data");
        let home = root.join("home");
        std::fs::create_dir_all(&home).unwrap();
        skill(&home.join(".gemini/config/skills"), "notes-folder", "notes");
        crate::agents::ensure_library_docs(&data).unwrap();
        let agents = crate::agents::agents_dir(&data);
        let homes = Homes::at(Some(&home));
        let linked = |name: &str| {
            [".claude", ".agents"]
                .iter()
                .map(|d| agents.join(d).join("skills").join(name).exists())
                .collect::<Vec<_>>()
        };
        assert_eq!(linked("oculus-studio"), vec![true, true]);

        let off = ExtrasOff::parse(&json!({"skills": ["oculus-studio", "oculus-plan", "notes"]}))
            .validated();
        assert_eq!(
            off.skills,
            vec!["notes", "oculus-studio"],
            "oculus-plan is locked"
        );
        let before = list(&home);
        apply(&data, &homes, &off).unwrap();
        assert_eq!(linked("oculus-studio"), vec![false, false]);
        assert_eq!(linked("oculus-plan"), vec![true, true]);
        assert!(
            agents.join("skills/oculus-studio/SKILL.md").is_file(),
            "its files stay"
        );
        let manifest: Value = serde_json::from_str(
            &std::fs::read_to_string(agents.join(".agents/skills.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(
            manifest,
            json!({"exclude": ["notes", "notes-folder", "oculus-studio"]})
        );
        // A sync's `ensure_library_docs` keeps it off; on again relinks it.
        crate::agents::ensure_library_docs_with(&data, &off.skills).unwrap();
        assert_eq!(linked("oculus-studio"), vec![false, false]);
        apply(&data, &homes, &ExtrasOff::default()).unwrap();
        assert_eq!(linked("oculus-studio"), vec![true, true]);
        assert!(!agents.join(".agents/skills.json").exists());
        assert_eq!(list(&home), before, "the home folder is untouched");
    }

    fn list(dir: &Path) -> Vec<(std::path::PathBuf, u64)> {
        let mut out = Vec::new();
        let mut stack = vec![dir.to_path_buf()];
        while let Some(d) = stack.pop() {
            for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
                let p = e.path();
                let meta = std::fs::symlink_metadata(&p).unwrap();
                if meta.is_dir() {
                    stack.push(p.clone());
                }
                out.push((p, meta.len()));
            }
        }
        out.sort();
        out
    }
}
