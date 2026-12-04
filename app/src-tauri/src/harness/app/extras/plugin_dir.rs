//! What a plugin's own folder says about it: its name, icon, site, hooks,
//! MCP servers (through [`mcp::entries`]) and skills.
//! Claude Code and Codex plugins share the layout: a manifest in
//! `.claude-plugin/` or `.codex-plugin/`, `skills/`, `hooks/hooks.json`,
//! `.mcp.json`.

use std::path::{Path, PathBuf};

use serde_json::Value;
use url::Url;

use super::icon;
use super::mcp::{self, McpEntry};
use crate::harness::app::skills::{read_folder, SkillSource};

#[derive(Clone, Debug, Default)]
pub struct PluginDir {
    pub label: Option<String>,
    pub icon: Option<String>,
    /// The HTTPS website host from the manifests, when present.
    pub site: Option<String>,
    pub hooks: bool,
    pub servers: Vec<(String, McpEntry)>,
    /// `(name, description)`, by the name after any `plugin:` prefix.
    pub skills: Vec<(String, String)>,
}

/// Read the plugin at `dir`. A missing folder or manifest reads as empty.
pub fn read(dir: &Path) -> PluginDir {
    let manifests = [
        ".codex-plugin",
        ".claude-plugin",
        ".plugin",
        ".cursor-plugin",
    ]
    .map(|m| mcp::read_json(&dir.join(m).join("plugin.json")));
    let manifest = manifests[..2]
        .iter()
        .flatten()
        .next()
        .unwrap_or(&Value::Null);
    let label = manifest
        .pointer("/interface/displayName")
        .or_else(|| manifest.get("displayName"))
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string);
    let hooks = dir.join("hooks").join("hooks.json").is_file()
        || manifest.get("hooks").is_some_and(|h| !h.is_null());
    let icons = manifests.iter().flatten().flat_map(|m| {
        [
            "/interface/composerIcon",
            "/interface/logo",
            "/logo",
            "/icon",
        ]
        .into_iter()
        .filter_map(|key| m.pointer(key).and_then(Value::as_str))
    });
    PluginDir {
        label,
        icon: icon::pick(dir, icons),
        site: manifests.iter().flatten().find_map(site),
        hooks,
        servers: servers(dir, manifest),
        skills: read_folder(&dir.join("skills"), SkillSource::Personal)
            .into_iter()
            .map(|s| (unprefixed(&s.name).to_string(), s.description))
            .collect(),
    }
}

/// The first HTTPS website in one manifest, reduced to its host.
fn site(manifest: &Value) -> Option<String> {
    ["/interface/websiteURL", "/homepage", "/author/url"]
        .into_iter()
        .filter_map(|key| manifest.pointer(key).and_then(Value::as_str))
        .filter_map(|value| Url::parse(value).ok())
        .filter(|url| url.scheme() == "https")
        .find_map(|url| url.host_str().map(str::to_ascii_lowercase))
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

    fn manifest(dir: &Path, folder: &str, manifest: &str) {
        let folder = dir.join(folder);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("plugin.json"), manifest).unwrap();
    }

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

    #[test]
    fn composer_icon_is_preferred_over_logo() {
        let dir = Scratch::new("extras-composer-icon");
        manifest(
            &dir,
            ".codex-plugin",
            r#"{"interface":{"composerIcon":"./small.SVG","logo":"logo.png"}}"#,
        );
        std::fs::write(dir.join("small.SVG"), b"small").unwrap();
        std::fs::write(dir.join("logo.png"), b"logo").unwrap();
        assert_eq!(
            read(&dir).icon.as_deref(),
            Some("data:image/svg+xml;base64,c21hbGw=")
        );
    }

    #[test]
    fn an_oversized_icon_falls_through_to_the_next_candidate() {
        let dir = Scratch::new("extras-oversized-icon");
        manifest(
            &dir,
            ".codex-plugin",
            r#"{"interface":{"composerIcon":"large.svg","logo":"logo.png"}}"#,
        );
        std::fs::write(dir.join("large.svg"), vec![0; 64 * 1024 + 1]).unwrap();
        std::fs::write(dir.join("logo.png"), b"logo").unwrap();
        assert_eq!(
            read(&dir).icon.as_deref(),
            Some("data:image/png;base64,bG9nbw==")
        );
    }

    #[test]
    fn parent_segments_and_absolute_paths_are_refused() {
        let dir = Scratch::new("extras-icon-path");
        std::fs::create_dir(dir.join("assets")).unwrap();
        let icon = dir.join("logo.png");
        std::fs::write(&icon, b"logo").unwrap();
        manifest(
            &dir,
            ".codex-plugin",
            &serde_json::json!({"logo":"assets/../logo.png","icon":icon}).to_string(),
        );
        assert!(read(&dir).icon.is_none());
    }

    #[cfg(unix)]
    #[test]
    fn an_icon_symlink_cannot_escape_the_plugin_folder() {
        let root = Scratch::new("extras-icon-symlink");
        let dir = root.join("plugin");
        let neighbor = root.join("plugin-neighbor");
        std::fs::create_dir(&neighbor).unwrap();
        std::fs::write(neighbor.join("logo.svg"), b"outside").unwrap();
        manifest(&dir, ".codex-plugin", r#"{"icon":"logo.svg"}"#);
        std::os::unix::fs::symlink(neighbor.join("logo.svg"), dir.join("logo.svg")).unwrap();
        assert!(read(&dir).icon.is_none());
    }

    #[test]
    fn a_missing_icon_gives_none() {
        let dir = Scratch::new("extras-missing-icon");
        manifest(&dir, ".codex-plugin", r#"{"logo":"missing.svg"}"#);
        assert!(read(&dir).icon.is_none());
    }

    #[test]
    fn a_top_level_logo_in_another_manifest_is_found() {
        let dir = Scratch::new("extras-plugin-logo");
        manifest(&dir, ".codex-plugin", r#"{"name":"example-plugin"}"#);
        manifest(&dir, ".plugin", r#"{"logo":"./logo.webp"}"#);
        std::fs::write(dir.join("logo.webp"), b"logo").unwrap();
        assert_eq!(
            read(&dir).icon.as_deref(),
            Some("data:image/webp;base64,bG9nbw==")
        );
    }

    #[test]
    fn a_plugin_site_keeps_only_the_first_https_host_in_manifest_order() {
        let dir = Scratch::new("extras-plugin-site");
        manifest(
            &dir,
            ".codex-plugin",
            r#"{"interface":{"websiteURL":"http://ignored.example"},"homepage":"https://PLUGin.Example/docs?token=private","author":{"url":"https://author.example"}}"#,
        );
        manifest(
            &dir,
            ".claude-plugin",
            r#"{"interface":{"websiteURL":"https://later.example/"}}"#,
        );
        assert_eq!(read(&dir).site.as_deref(), Some("plugin.example"));

        manifest(
            &dir,
            ".codex-plugin",
            r#"{"interface":{"websiteURL":"invalid"},"homepage":"http://ignored.example","author":{"url":"ftp://ignored.example"}}"#,
        );
        assert_eq!(read(&dir).site.as_deref(), Some("later.example"));
        manifest(
            &dir,
            ".claude-plugin",
            r#"{"homepage":"http://ignored.example"}"#,
        );
        assert_eq!(read(&dir).site, None);
    }
}
