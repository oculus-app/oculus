//! What the student switched off in Settings → Skills and MCP: one
//! `settings` row (`agent_extras`) holding skill names, plugins with each
//! agent's id for them, and servers with each agent's name for them, so a
//! bridge turns it into its own payload at spawn without asking a CLI.
//! Absent or unreadable means everything is on. The row is read once per
//! process and kept, with a stamp each live session is compared against
//! (`manager/session.rs`); `harness_extras_set` replaces both.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::harness::Provider;

pub use crate::agents::EXTRAS_KEY as KEY;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct OffPlugin {
    pub name: String,
    pub ids: Vec<OffId>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub struct OffId {
    pub provider: Provider,
    pub id: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct OffServer {
    pub id: String,
    pub sources: Vec<OffSource>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub struct OffSource {
    pub provider: Provider,
    pub name: String,
}

/// The stored row, normalised: sorted, without duplicates or blanks.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct ExtrasOff {
    pub skills: Vec<String>,
    pub plugins: Vec<OffPlugin>,
    pub servers: Vec<OffServer>,
}

impl ExtrasOff {
    /// A row as stored or as the page sent it. An entry of the wrong shape
    /// is dropped alone; a provider this build does not know is dropped.
    pub fn parse(v: &Value) -> Self {
        let strings = |v: Option<&Value>| -> Vec<String> {
            v.and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .collect()
        };
        let pairs = |v: Option<&Value>, key: &str| -> Vec<(Provider, String)> {
            v.and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|e| {
                    let provider = Provider::parse(e.get("provider")?.as_str()?)?;
                    let k = e.get(key)?.as_str()?.trim();
                    (!k.is_empty()).then(|| (provider, k.to_string()))
                })
                .collect()
        };
        let list = |v: &Value, key: &str| v.get(key).and_then(Value::as_array).cloned();
        let mut off = ExtrasOff {
            skills: strings(v.get("skills")),
            plugins: list(v, "plugins")
                .into_iter()
                .flatten()
                .filter_map(|p| {
                    let name = p.get("name")?.as_str()?.trim().to_string();
                    let ids = pairs(p.get("ids"), "id")
                        .into_iter()
                        .map(|(provider, id)| OffId { provider, id })
                        .collect();
                    (!name.is_empty()).then_some(OffPlugin { name, ids })
                })
                .collect(),
            servers: list(v, "servers")
                .into_iter()
                .flatten()
                .filter_map(|s| {
                    let id = s.get("id")?.as_str()?.trim().to_string();
                    let sources = pairs(s.get("sources"), "name")
                        .into_iter()
                        .map(|(provider, name)| OffSource { provider, name })
                        .collect();
                    (!id.is_empty()).then_some(OffServer { id, sources })
                })
                .collect(),
        };
        off.normalise();
        off
    }

    /// The row as stored, or everything on.
    pub fn parse_row(raw: Option<&str>) -> Self {
        raw.and_then(|r| serde_json::from_str::<Value>(r).ok())
            .map(|v| Self::parse(&v))
            .unwrap_or_default()
    }

    fn normalise(&mut self) {
        self.skills.sort();
        self.skills.dedup();
        for p in &mut self.plugins {
            p.ids.sort();
            p.ids.dedup();
        }
        self.plugins.sort_by(|a, b| a.name.cmp(&b.name));
        self.plugins.dedup_by(|a, b| a.name == b.name);
        for s in &mut self.servers {
            s.sources.sort();
            s.sources.dedup();
        }
        self.servers.sort_by(|a, b| a.id.cmp(&b.id));
        self.servers.dedup_by(|a, b| a.id == b.id);
    }

    /// What may be stored: a locked built-in skill stays on, and a plugin's
    /// server follows its plugin, so neither is kept.
    pub fn validated(mut self) -> Self {
        let locked = crate::agents::locked_skills();
        self.skills.retain(|s| {
            let keep = !locked.contains(&s.as_str());
            if !keep {
                elog!("[oculus] extras: {s} stays on: the brief names it in every chat");
            }
            keep
        });
        self.servers.retain(|s| !s.id.starts_with("plugin:"));
        self
    }

    /// Equal for equal rows; what a live session is stamped with.
    pub fn stamp(&self) -> u64 {
        let mut h = DefaultHasher::new();
        self.hash(&mut h);
        h.finish()
    }

    pub fn is_empty(&self) -> bool {
        self.skills.is_empty() && self.plugins.is_empty() && self.servers.is_empty()
    }

    /// `provider`'s ids of the plugins that are off.
    pub fn plugin_ids(&self, provider: Provider) -> impl Iterator<Item = &str> {
        self.plugins
            .iter()
            .flat_map(|p| &p.ids)
            .filter(move |i| i.provider == provider)
            .map(|i| i.id.as_str())
    }

    /// `provider`'s names of the servers that are off.
    pub fn server_names(&self, provider: Provider) -> impl Iterator<Item = &str> {
        self.servers
            .iter()
            .flat_map(|s| &s.sources)
            .filter(move |s| s.provider == provider)
            .map(|s| s.name.as_str())
    }
}

/// The row this process holds, for one library.
struct Held {
    data_dir: PathBuf,
    off: Arc<ExtrasOff>,
}

fn held() -> &'static Mutex<Option<Held>> {
    static HELD: Mutex<Option<Held>> = Mutex::new(None);
    &HELD
}

/// What is off in `data_dir`'s library, read from its database once and
/// kept until [`replace`]. A library with no database has everything on.
pub fn current(data_dir: &Path) -> Arc<ExtrasOff> {
    let mut slot = held().lock().unwrap();
    if let Some(h) = slot.as_ref().filter(|h| h.data_dir == data_dir) {
        return h.off.clone();
    }
    let database = crate::library::paths::db_path(data_dir);
    let raw = crate::db::store::setting_blocking_at(&database, KEY);
    let off = Arc::new(ExtrasOff::parse_row(raw.as_deref()));
    *slot = Some(Held {
        data_dir: data_dir.to_path_buf(),
        off: off.clone(),
    });
    off
}

/// The row just stored for `data_dir`, from now on.
pub fn replace(data_dir: &Path, off: ExtrasOff) {
    *held().lock().unwrap() = Some(Held {
        data_dir: data_dir.to_path_buf(),
        off: Arc::new(off),
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_row_parses_leniently_and_normalises() {
        let v = json!({
            "skills": ["notes-kit", "", "notes-kit", 3, "oculus-studio"],
            "plugins": [
                {"name": "vercel", "ids": [
                    {"provider": "codex", "id": "vercel@openai-curated"},
                    {"provider": "claude", "id": "vercel@claude-plugins-official"},
                    {"provider": "nobody", "id": "x"}
                ]},
                {"ids": []},
                "junk"
            ],
            "servers": [{"id": "own:notes-kit", "sources": [{"provider": "claude", "name": "notes-kit"}]}],
            "unknown": true
        });
        let off = ExtrasOff::parse(&v);
        assert_eq!(off.skills, vec!["notes-kit", "oculus-studio"]);
        assert_eq!(off.plugins.len(), 1);
        assert_eq!(
            off.plugin_ids(Provider::Claude).collect::<Vec<_>>(),
            vec!["vercel@claude-plugins-official"]
        );
        assert_eq!(
            off.server_names(Provider::Claude).collect::<Vec<_>>(),
            vec!["notes-kit"]
        );
        assert_eq!(off.server_names(Provider::Codex).count(), 0);
        // The stored form reads back as itself, with the same stamp.
        let stored = serde_json::to_string(&off).unwrap();
        let back = ExtrasOff::parse_row(Some(&stored));
        assert_eq!(back, off);
        assert_eq!(back.stamp(), off.stamp());
        assert_ne!(ExtrasOff::default().stamp(), off.stamp());
        assert!(ExtrasOff::parse_row(Some("not json")).is_empty());
        assert!(ExtrasOff::parse_row(None).is_empty());
    }

    #[test]
    fn a_locked_skill_and_a_plugins_server_are_never_stored() {
        let off = ExtrasOff::parse(&json!({
            "skills": ["oculus-plan", "oculus-studio", "notes-kit"],
            "servers": [
                {"id": "plugin:vercel:vercel", "sources": [{"provider": "claude", "name": "plugin:vercel:vercel"}]},
                {"id": "own:notes-kit", "sources": [{"provider": "codex", "name": "notes-kit"}]}
            ]
        }))
        .validated();
        assert_eq!(off.skills, vec!["notes-kit", "oculus-studio"]);
        assert_eq!(off.servers.len(), 1);
        assert_eq!(off.servers[0].id, "own:notes-kit");
    }
}
