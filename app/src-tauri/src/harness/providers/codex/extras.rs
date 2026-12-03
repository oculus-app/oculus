//! What Settings switched off, as a Codex thread's `config` (stage 0,
//! measured on 0.170.0 for plugins and servers; the skill entries are parsed
//! per thread but their effect on the skill index needs a turn to see).

use serde_json::{json, Map, Value};

use crate::harness::app::extras::ExtrasOff;
use crate::harness::Provider;

/// What the student's own `config.toml` holds that the payload must respect.
#[derive(Clone, Debug, Default)]
pub struct CodexConfigured {
    /// Every `mcp_servers.<name>`: a switch names only these, since a
    /// `mcp_servers.<name>.enabled` for a server Codex does not have would be
    /// a server with no transport.
    pub servers: Vec<String>,
    /// Their own `skills.config` entries: the thread's array replaces it, so
    /// theirs ride along.
    pub skills_config: Vec<Value>,
}

/// The thread config keys for `off`. A dotted id or name cannot be a key
/// segment, so it is left out and logged.
pub fn extras_config(off: &ExtrasOff, configured: &CodexConfigured) -> Map<String, Value> {
    let mut out = Map::new();
    if !off.skills.is_empty() {
        let entries: Vec<Value> = off
            .skills
            .iter()
            .map(|name| json!({ "name": name, "enabled": false }))
            .chain(configured.skills_config.iter().cloned())
            .collect();
        out.insert("skills.config".into(), entries.into());
    }
    let segment = |s: &str| {
        let ok = !s.contains('.') && !s.is_empty();
        if !ok {
            elog!("[oculus] extras: codex cannot switch {s:?}: a dot in its name");
        }
        ok
    };
    for id in off.plugin_ids(Provider::Codex).filter(|id| segment(id)) {
        out.insert(format!("plugins.{id}.enabled"), json!(false));
    }
    for name in off
        .server_names(Provider::Codex)
        .filter(|n| configured.servers.iter().any(|c| c == n))
        .filter(|n| segment(n))
    {
        out.insert(format!("mcp_servers.{name}.enabled"), json!(false));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_thread_config_is_stage_zeros_shape() {
        let off = ExtrasOff::parse(&json!({
            "skills": ["notes-kit", "plans"],
            "plugins": [{"name": "stripe", "ids": [
                {"provider": "claude", "id": "stripe@claude-plugins-official"},
                {"provider": "codex", "id": "stripe@openai-curated"}
            ]}],
            "servers": [
                {"id": "own:notes-kit", "sources": [{"provider": "claude", "name": "notes-kit"}, {"provider": "codex", "name": "notes-kit"}]},
                {"id": "own:gone", "sources": [{"provider": "codex", "name": "gone"}]}
            ]
        }));
        let configured = CodexConfigured {
            servers: vec!["notes-kit".into(), "node_repl".into()],
            skills_config: vec![json!({"path": "/x/SKILL.md", "enabled": false})],
        };
        assert_eq!(
            Value::Object(extras_config(&off, &configured)),
            json!({
                "skills.config": [
                    {"name": "notes-kit", "enabled": false},
                    {"name": "plans", "enabled": false},
                    {"path": "/x/SKILL.md", "enabled": false}
                ],
                "plugins.stripe@openai-curated.enabled": false,
                "mcp_servers.notes-kit.enabled": false
            }),
            "`gone` is not in config.toml, so no stub is made for it"
        );
        assert!(extras_config(&ExtrasOff::default(), &configured).is_empty());
    }
}
