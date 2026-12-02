//! The MCP servers the last chat reported, kept in one `settings` row so
//! the page can show servers only a live session reveals (claude.ai
//! connectors) and how each fared. A chat's Claude session saves the names
//! and statuses from its `system/init` line, off the reader's path, and a
//! failed save only logs. Nothing but names and statuses is kept.

use std::collections::BTreeMap;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{AgentLists, AgentServer, LastChat, ServerGroup};
use crate::harness::Provider;

/// The `settings` key: `{"<provider>": {"at": <unix ms>, "servers":
/// [{"name", "status"}]}}`.
pub const KEY: &str = "agent_extras_seen";

/// How Claude Code names a claude.ai connector.
const ACCOUNT_PREFIX: &str = "claude.ai ";

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct SeenServer {
    pub name: String,
    pub status: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct SeenAgent {
    pub at: i64,
    pub servers: Vec<SeenServer>,
}

/// The row, by provider id (`claude`).
pub type Seen = BTreeMap<String, SeenAgent>;

/// The row as stored; a missing or unreadable row is empty.
pub fn parse(raw: Option<&str>) -> Seen {
    raw.and_then(|r| serde_json::from_str(r).ok())
        .unwrap_or_default()
}

/// `seen` with `provider`'s entry replaced.
pub fn with_report(mut seen: Seen, provider: Provider, report: SeenAgent) -> Seen {
    seen.insert(provider.as_str().to_string(), report);
    seen
}

/// The `mcp_servers` of a Claude `system/init` line, names and statuses
/// only; `None` when the line carries none.
pub fn from_claude_init(line: &Value) -> Option<Vec<SeenServer>> {
    let servers = line.get("mcp_servers")?.as_array()?;
    Some(
        servers
            .iter()
            .filter_map(|s| {
                Some(SeenServer {
                    name: s.get("name")?.as_str()?.to_string(),
                    status: s.get("status").and_then(Value::as_str)?.to_string(),
                })
            })
            .collect(),
    )
}

/// A chat's Claude session reported its servers: save them on a thread of
/// their own, only when they differ from the last save of this process.
pub fn note_claude_init(line: &Value) {
    let Some(servers) = from_claude_init(line) else {
        return;
    };
    static LAST: Mutex<Option<Vec<SeenServer>>> = Mutex::new(None);
    {
        let mut last = LAST.lock().unwrap();
        if last.as_ref() == Some(&servers) {
            return;
        }
        *last = Some(servers.clone());
    }
    std::thread::spawn(move || {
        let report = SeenAgent {
            at: chrono::Utc::now().timestamp_millis(),
            servers,
        };
        let stored = parse(crate::db::store::setting_blocking(KEY).as_deref());
        let next = with_report(stored, Provider::Claude, report);
        let written = serde_json::to_string(&next)
            .map_err(|e| e.to_string())
            .and_then(|json| crate::db::store::set_setting_blocking(KEY, &json));
        if let Err(e) = written {
            elog!("[oculus] extras: saving the servers a chat reported: {e}");
        }
    });
}

/// The row, for the page.
pub async fn load() -> Seen {
    let raw = match crate::db::store::open_pool().await {
        Ok(pool) => crate::db::store::setting(&pool, KEY).await,
        Err(e) => Err(e),
    };
    match raw {
        Ok(raw) => parse(raw.as_deref()),
        Err(e) => {
            elog!("[oculus] extras: reading {KEY}: {e}");
            Seen::default()
        }
    }
}

/// What a status says for the page; `None` for one still pending.
pub fn last_chat(status: &str) -> Option<LastChat> {
    match status {
        "connected" => Some(LastChat::Connected),
        "needs-auth" => Some(LastChat::NeedsSignIn),
        "failed" => Some(LastChat::Failed),
        "disabled" => Some(LastChat::Off),
        _ => None,
    }
}

/// What `provider`'s last chat said about the server it calls `name`.
pub fn status_of(seen: &Seen, provider: Provider, name: &str) -> Option<LastChat> {
    seen.get(provider.as_str())?
        .servers
        .iter()
        .find(|s| s.name == name)
        .and_then(|s| last_chat(&s.status))
}

/// The claude.ai connectors the last Claude chat reported, as account rows:
/// no config file names them.
pub(super) fn add_account_servers(list: &mut AgentLists, seen: &Seen) {
    let Some(agent) = seen.get(list.provider.as_str()) else {
        return;
    };
    for s in &agent.servers {
        let Some(label) = s.name.strip_prefix(ACCOUNT_PREFIX) else {
            continue;
        };
        list.servers.push(AgentServer {
            group: ServerGroup::Account,
            plugin: None,
            name: label.to_string(),
            agent_name: s.name.clone(),
            entry: None,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_init_line_keeps_only_names_and_statuses() {
        let line: Value = serde_json::from_str(
            r#"{"type":"system","subtype":"init","mcp_servers":[
                {"name":"my-server","status":"connected","config":{"env":{"KEY":"planted-secret"}}},
                {"name":"claude.ai Example Drive","status":"needs-auth"},
                {"status":"failed"}
            ]}"#,
        )
        .unwrap();
        let servers = from_claude_init(&line).unwrap();
        assert_eq!(servers.len(), 2);
        let report = SeenAgent { at: 1, servers };
        let stored =
            serde_json::to_string(&with_report(Seen::default(), Provider::Claude, report)).unwrap();
        assert!(!stored.contains("planted-secret"));
        assert!(from_claude_init(&serde_json::json!({"type":"system"})).is_none());

        // The round trip: what is saved reads back, and another provider's
        // entry survives a new report.
        let mut seen = parse(Some(&stored));
        seen.insert("codex".into(), SeenAgent::default());
        let again = with_report(
            seen,
            Provider::Claude,
            SeenAgent {
                at: 2,
                servers: vec![SeenServer {
                    name: "my-server".into(),
                    status: "failed".into(),
                }],
            },
        );
        let back = parse(Some(&serde_json::to_string(&again).unwrap()));
        assert!(back.contains_key("codex"));
        assert_eq!(back["claude"].at, 2);
        assert_eq!(
            status_of(&back, Provider::Claude, "my-server"),
            Some(LastChat::Failed)
        );
        assert_eq!(status_of(&back, Provider::Codex, "my-server"), None);
        assert!(parse(Some("not json")).is_empty());
        assert!(parse(None).is_empty());
    }

    #[test]
    fn statuses_map_to_what_the_page_shows() {
        assert_eq!(last_chat("connected"), Some(LastChat::Connected));
        assert_eq!(last_chat("needs-auth"), Some(LastChat::NeedsSignIn));
        assert_eq!(last_chat("failed"), Some(LastChat::Failed));
        assert_eq!(last_chat("disabled"), Some(LastChat::Off));
        assert_eq!(last_chat("pending"), None);
    }
}
