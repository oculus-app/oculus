//! opencode's skills and servers, from its files alone: opencode is never
//! started, run or asked here (its list endpoints are unmeasured, and
//! Settings starts it only on its own page). Servers are `mcp` in the
//! global `opencode.json` (or `.jsonc`) and in the library's own
//! `agents/opencode.json`, in both documented forms: `mcp.<name>` and
//! `mcp.servers.<name>`.

use serde_json::Value;

use super::mcp::{self, McpEntry};
use super::{AgentLists, AgentSkill, Ctx, Via};
use crate::harness::Provider;

/// One config's servers, the current form after the older one.
fn servers_in(config: &Value) -> Vec<(String, McpEntry)> {
    let Some(mcp_section) = config.get("mcp").and_then(Value::as_object) else {
        return Vec::new();
    };
    let mut out: Vec<(String, McpEntry)> = mcp_section
        .iter()
        .filter(|(name, _)| name.as_str() != "servers")
        .filter_map(|(name, v)| mcp::entry(v).map(|e| (name.clone(), e)))
        .collect();
    for (name, entry) in mcp::entries(mcp_section.get("servers")) {
        out.retain(|(n, _)| *n != name);
        out.push((name, entry));
    }
    out
}

/// The global config's server names, on or off, in both forms: the only
/// names a switch may stub (`opencode::extras_rules`).
pub fn configured_servers(homes: &super::Homes) -> Vec<String> {
    let Some(config) = homes.opencode().and_then(|dir| {
        mcp::read_json(&dir.join("opencode.json"))
            .or_else(|| mcp::read_json(&dir.join("opencode.jsonc")))
    }) else {
        return Vec::new();
    };
    let Some(section) = config.get("mcp").and_then(Value::as_object) else {
        return Vec::new();
    };
    let mut names: Vec<String> = section
        .keys()
        .filter(|k| *k != "servers")
        .cloned()
        .collect();
    if let Some(servers) = section.get("servers").and_then(Value::as_object) {
        names.extend(servers.keys().cloned());
    }
    names.sort();
    names.dedup();
    names
}

pub(super) fn lists(ctx: &Ctx) -> AgentLists {
    let mut list = AgentLists::new(
        Provider::Opencode,
        Via::Files,
        Some("Read from opencode's files; opencode is not started to list them."),
    );
    list.skills.extend(
        ctx.skills_for(Provider::Opencode)
            .map(AgentSkill::from_scan),
    );
    let global = ctx.homes.opencode().and_then(|dir| {
        mcp::read_json(&dir.join("opencode.json"))
            .or_else(|| mcp::read_json(&dir.join("opencode.jsonc")))
    });
    let project = mcp::read_json(&ctx.agents_dir.join("opencode.json"));
    let mut servers = Vec::new();
    // The project's entry replaces the global one of the same name.
    for config in [global, project].iter().flatten() {
        for (name, entry) in servers_in(config) {
            servers.retain(|(n, _): &(String, McpEntry)| *n != name);
            servers.push((name, entry));
        }
    }
    list.add_own_servers(servers);
    list
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn both_mcp_forms_are_read_and_switched_off_ones_are_not() {
        let config = json!({
            "$schema": "https://opencode.ai/config.json",
            "mcp": {
                "old-local": { "type": "local", "command": ["uvx", "planted-arg"], "environment": {"K": "planted-env"} },
                "old-off": { "type": "local", "command": ["uvx"], "enabled": false },
                "servers": {
                    "new-remote": { "type": "remote", "url": "https://mcp.example.com/planted-path", "headers": {"A": "planted-header"} },
                    "new-off": { "type": "remote", "url": "https://x.example.com", "disabled": true }
                }
            }
        });
        let found = servers_in(&config);
        assert!(!format!("{found:?}").contains("planted"));
        let names: Vec<_> = found
            .iter()
            .map(|(n, e)| (n.as_str(), e.runs.as_deref()))
            .collect();
        assert_eq!(
            names,
            vec![
                ("old-local", Some("uvx")),
                ("new-remote", Some("mcp.example.com"))
            ]
        );
        assert!(servers_in(&json!({ "mcp": {} })).is_empty());
        assert!(servers_in(&json!({})).is_empty());
    }
}
