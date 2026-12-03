//! What a plugin's own folder says about it: a display name, whether it
//! brings hooks, its MCP servers (through [`mcp::entries`]) and its skills.
//! Claude Code and Codex plugins share the layout: a manifest in
//! `.claude-plugin/` or `.codex-plugin/`, `skills/`, `hooks/hooks.json`,
//! `.mcp.json`.

use std::path::{Path, PathBuf};

use serde_json::Value;

use super::mcp::{self, McpEntry};
use crate::harness::app::skills::{read_folder, SkillSource};

#[derive(Clone, Debug, Default)]
pub struct PluginDir {
    pub label: Option<String>,
    pub hooks: bool,
    pub servers: Vec<(String, McpEntry)>,
    /// `(name, description)`, by the name after any `plugin:` prefix.
    pub skills: Vec<(String, String)>,
}

/// Read the plugin at `dir`. A missing folder or manifest reads as empty.
pub fn read(dir: &Path) -> PluginDir {
    let manifest = [".codex-plugin", ".claude-plugin"]
        .iter()
        .find_map(|m| mcp::read_json(&dir.join(m).join("plugin.json")))
        .unwrap_or(Value::Null);
    let label = manifest
        .pointer("/interface/displayName")
        .or_else(|| manifest.get("displayName"))
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string);
    let hooks = dir.join("hooks").join("hooks.json").is_file()
        || manifest.get("hooks").is_some_and(|h| !h.is_null());
    PluginDir {
        label,
        hooks,
        servers: servers(dir, &manifest),
        skills: read_folder(&dir.join("skills"), SkillSource::Personal)
            .into_iter()
            .map(|s| (unprefixed(&s.name).to_string(), s.description))
            .collect(),
    }
}

/// The manifest's `mcpServers` (an object, or a path to a file), else
/// `.mcp.json`. Either file may wrap the servers in `mcpServers` or not.
fn servers(dir: &Path, manifest: &Value) -> Vec<(String, McpEntry)> {
    let from_file = |file: PathBuf| {
        let v = mcp::read_json(&file)?;
        Some(match v.get("mcpServers") {
            Some(inner) => mcp::entries(Some(inner)),
            None => mcp::entries(Some(&v)),
        })
    };
    match manifest.get("mcpServers") {
        Some(Value::Object(_)) => mcp::entries(manifest.get("mcpServers")),
        Some(Value::String(rel)) => {
            let rel = rel.trim_start_matches("./");
            // A path that climbs out of the plugin is not followed.
            if rel.split(['/', '\\']).any(|part| part == "..") {
                return Vec::new();
            }
            from_file(dir.join(rel)).unwrap_or_default()
        }
        _ => from_file(dir.join(".mcp.json")).unwrap_or_default(),
    }
}

/// `skill` from `plugin:skill`.
pub fn unprefixed(name: &str) -> &str {
    name.split_once(':').map_or(name, |(_, rest)| rest)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::Scratch;

    #[test]
    fn a_plugin_folder_gives_its_label_hooks_servers_and_skills() {
        let dir = Scratch::new("extras-plugin-dir");
        std::fs::create_dir_all(dir.join(".codex-plugin")).unwrap();
        std::fs::write(
            dir.join(".codex-plugin").join("plugin.json"),
            r#"{"name":"example-plugin","interface":{"displayName":"Example"},"mcpServers":"./.mcp.json"}"#,
        )
        .unwrap();
        std::fs::write(
            dir.join(".mcp.json"),
            r#"{"mcpServers":{"example":{"type":"http","url":"https://mcp.example.com/x?key=planted-query","headers":{"Authorization":"planted-header"}}}}"#,
        )
        .unwrap();
        std::fs::create_dir_all(dir.join("hooks")).unwrap();
        std::fs::write(dir.join("hooks").join("hooks.json"), "{}").unwrap();
        let skill = dir.join("skills").join("example-skill");
        std::fs::create_dir_all(&skill).unwrap();
        std::fs::write(
            skill.join("SKILL.md"),
            "---\nname: example-skill\ndescription: Shows example data.\n---\n",
        )
        .unwrap();

        let found = read(&dir);
        assert_eq!(found.label.as_deref(), Some("Example"));
        assert!(found.hooks);
        assert_eq!(found.servers.len(), 1);
        assert_eq!(found.servers[0].0, "example");
        assert_eq!(found.servers[0].1.runs.as_deref(), Some("mcp.example.com"));
        assert!(!format!("{found:?}").contains("planted"));
        assert_eq!(
            found.skills,
            vec![(
                "example-skill".to_string(),
                "Shows example data.".to_string()
            )]
        );
        let empty = read(&dir.join("absent"));
        assert!(empty.label.is_none() && !empty.hooks && empty.servers.is_empty());
    }
}
