//! Codex's skills, plugins and servers. Asked only of the app-server a chat
//! already started (`skills/list`, `plugin/installed`, `config/read`, all
//! global and free); this command never starts one. Without it, or for a
//! list it did not answer, `config.toml` and the skill folders stand in. A
//! skill, plugin or server the student switched off in their own config is
//! not loaded, so it is not listed.

use std::path::{Path, PathBuf};

use serde_json::Value;

use super::mcp::{self, McpEntry};
use super::plugin_dir::{self, unprefixed};
use super::{AgentLists, AgentPlugin, AgentSkill, Ctx, Via};
use crate::harness::codex::{CodexServer, ListCall};
use crate::harness::Provider;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CodexSkill {
    pub name: String,
    pub description: String,
    pub path: PathBuf,
    pub plugin_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CodexPlugin {
    /// `<name>@<marketplace>`.
    pub id: String,
    pub name: String,
    pub label: Option<String>,
    pub source: Option<PathBuf>,
}

/// What a running app-server answered; a list it did not answer is `None`.
#[derive(Clone, Debug, Default)]
pub struct CodexAnswer {
    pub skills: Option<Vec<CodexSkill>>,
    pub plugins: Option<Vec<CodexPlugin>>,
    pub servers: Option<Vec<(String, McpEntry)>>,
}

/// The three lists from `server`, each cut down as it arrives. A failure
/// is logged by method only: `config/read`'s errors may quote the config.
pub fn ask(server: &CodexServer, cwd: &Path) -> CodexAnswer {
    let call = |c: ListCall| match server.list(c, cwd) {
        Ok(v) => Some(v),
        Err(_) => {
            elog!("[oculus] extras: codex {c:?} list failed");
            None
        }
    };
    let config = call(ListCall::Config);
    CodexAnswer {
        skills: call(ListCall::Skills).map(|v| listed_skills(&v)),
        plugins: call(ListCall::InstalledPlugins).map(|v| installed_plugins(&v)),
        servers: config.map(|c| mcp::entries(c.pointer("/config/mcp_servers"))),
    }
}

/// `skills/list`'s rows that are on.
fn listed_skills(v: &Value) -> Vec<CodexSkill> {
    let groups = v.get("data").and_then(Value::as_array);
    groups
        .into_iter()
        .flatten()
        .flat_map(|g| {
            g.get("skills")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
        })
        .filter(|s| s.get("enabled").and_then(Value::as_bool) != Some(false))
        .filter_map(|s| {
            Some(CodexSkill {
                name: s.get("name")?.as_str()?.to_string(),
                description: s
                    .get("description")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                path: PathBuf::from(s.get("path")?.as_str()?),
                plugin_id: s
                    .get("pluginId")
                    .and_then(Value::as_str)
                    .map(str::to_string),
            })
        })
        .collect()
}

/// `plugin/installed`'s plugins that are installed and on.
fn installed_plugins(v: &Value) -> Vec<CodexPlugin> {
    let markets = v.get("marketplaces").and_then(Value::as_array);
    markets
        .into_iter()
        .flatten()
        .flat_map(|m| {
            m.get("plugins")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
        })
        .filter(|p| {
            p.get("installed").and_then(Value::as_bool) == Some(true)
                && p.get("enabled").and_then(Value::as_bool) != Some(false)
        })
        .filter_map(|p| {
            let id = p.get("id")?.as_str()?.to_string();
            Some(CodexPlugin {
                name: p.get("name").and_then(Value::as_str).map_or_else(
                    || id.split('@').next().unwrap_or(&id).to_string(),
                    str::to_string,
                ),
                label: p
                    .pointer("/interface/displayName")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                source: p
                    .pointer("/source/path")
                    .and_then(Value::as_str)
                    .map(PathBuf::from),
                id,
            })
        })
        .collect()
}

/// `plugins.<id>.enabled` from a config.
fn plugin_switches(plugins: Option<&Value>) -> Vec<(String, bool)> {
    plugins
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .map(|(id, p)| {
            let on = p.get("enabled").and_then(Value::as_bool).unwrap_or(true);
            (id.clone(), on)
        })
        .collect()
}

/// `config.toml` as JSON. A missing, empty or malformed file is `None`,
/// named in the log but never quoted.
fn config_toml(ctx: &Ctx) -> Option<Value> {
    let path = ctx.homes.codex.as_ref()?.join("config.toml");
    let text = std::fs::read_to_string(&path).ok()?;
    match text.parse::<toml::Table>() {
        Ok(table) => serde_json::to_value(table).ok(),
        Err(_) => {
            elog!("[oculus] extras: {} is not valid TOML", path.display());
            None
        }
    }
}

/// What the student's `config.toml` holds that a thread's switches must
/// respect ([`crate::harness::codex::extras_config`]): its server names and
/// its own `skills.config` entries that switch a skill off.
pub fn configured(homes: &super::Homes) -> crate::harness::codex::CodexConfigured {
    let parsed = homes
        .codex
        .as_ref()
        .and_then(|c| std::fs::read_to_string(c.join("config.toml")).ok())
        .and_then(|text| text.parse::<toml::Table>().ok())
        .and_then(|t| serde_json::to_value(t).ok());
    let Some(config) = parsed else {
        return Default::default();
    };
    crate::harness::codex::CodexConfigured {
        servers: config
            .get("mcp_servers")
            .and_then(Value::as_object)
            .map(|m| m.keys().cloned().collect())
            .unwrap_or_default(),
        skills_config: config
            .pointer("/skills/config")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|e| e.get("enabled").and_then(Value::as_bool) == Some(false))
            .filter_map(|e| {
                let key = ["path", "name"]
                    .into_iter()
                    .find_map(|k| e.get(k).and_then(Value::as_str).map(|v| (k, v)))?;
                Some(serde_json::json!({ key.0: key.1, "enabled": false }))
            })
            .collect(),
    }
}

/// `skills.config` entries that switch a skill off, by path or by name.
fn skills_off(config: Option<&Value>) -> (Vec<PathBuf>, Vec<String>) {
    let mut paths = Vec::new();
    let mut names = Vec::new();
    let entries = config.and_then(|c| c.pointer("/skills/config")?.as_array());
    for e in entries.into_iter().flatten() {
        if e.get("enabled").and_then(Value::as_bool) != Some(false) {
            continue;
        }
        if let Some(p) = e.get("path").and_then(Value::as_str) {
            paths.push(std::fs::canonicalize(p).unwrap_or_else(|_| PathBuf::from(p)));
        } else if let Some(n) = e.get("name").and_then(Value::as_str) {
            names.push(n.to_string());
        }
    }
    (paths, names)
}

/// A plugin's folder: the installed copy in the plugin cache (its newest
/// version), else the marketplace source the server named.
fn plugin_folder(ctx: &Ctx, id: &str, source: Option<&Path>) -> Option<PathBuf> {
    let (name, market) = id.split_once('@')?;
    let cache = ctx
        .homes
        .codex
        .as_ref()?
        .join("plugins")
        .join("cache")
        .join(market)
        .join(name);
    let newest = std::fs::read_dir(&cache)
        .ok()
        .and_then(|e| e.flatten().map(|e| e.path()).filter(|p| p.is_dir()).max());
    newest.or_else(|| source.map(Path::to_path_buf))
}

/// Codex's lists: the server's answers where it gave them, the files for
/// the rest.
pub(super) fn lists(ctx: &Ctx, answer: Option<&CodexAnswer>) -> AgentLists {
    let empty = CodexAnswer::default();
    let answer = answer.unwrap_or(&empty);
    let all = answer.skills.is_some() && answer.plugins.is_some() && answer.servers.is_some();
    let (via, note) = match (
        answer.skills.is_some() || answer.plugins.is_some() || answer.servers.is_some(),
        all,
    ) {
        (_, true) => (Via::Cli, None),
        (true, false) => (
            Via::Cli,
            Some("Codex answered in part; the rest was read from its files."),
        ),
        (false, _) => (
            Via::Files,
            Some("Codex is not running, so this was read from its files."),
        ),
    };
    let mut list = AgentLists::new(Provider::Codex, via, note);
    let config = (!all).then(|| config_toml(ctx)).flatten();

    // Plugin skills by plugin id, from the server's skill list.
    let mut plugin_skills: Vec<(String, (String, String))> = Vec::new();
    match &answer.skills {
        Some(skills) => {
            for s in skills {
                if let Some(id) = &s.plugin_id {
                    plugin_skills.push((
                        id.clone(),
                        (unprefixed(&s.name).to_string(), s.description.clone()),
                    ));
                    continue;
                }
                list.skills.push(listed_skill(ctx, s));
            }
        }
        None => {
            let (paths, names) = skills_off(config.as_ref());
            list.skills.extend(
                ctx.skills_for(Provider::Codex)
                    .filter(|s| !paths.contains(&s.path) && !names.contains(&s.name))
                    .map(AgentSkill::from_scan),
            );
        }
    }

    let plugins: Vec<CodexPlugin> = match &answer.plugins {
        Some(plugins) => plugins.clone(),
        None => plugin_switches(config.as_ref().and_then(|c| c.get("plugins")))
            .into_iter()
            .filter(|(_, on)| *on)
            .map(|(id, _)| CodexPlugin {
                name: id.split('@').next().unwrap_or(&id).to_string(),
                label: None,
                source: None,
                id,
            })
            .collect(),
    };
    for p in plugins {
        let dir = plugin_folder(ctx, &p.id, p.source.as_deref())
            .map(|d| plugin_dir::read(&d))
            .unwrap_or_default();
        let listed: Vec<(String, String)> = plugin_skills
            .iter()
            .filter(|(id, _)| *id == p.id)
            .map(|(_, s)| s.clone())
            .collect();
        let plugin = AgentPlugin {
            name: p.name,
            id: Some(p.id),
            label: p.label.or(dir.label),
            icon: dir.icon,
            site: dir.site,
            skills: if listed.is_empty() {
                dir.skills
            } else {
                listed
            },
            servers: Vec::new(),
            hooks: dir.hooks,
        };
        list.add_plugin(plugin, dir.servers, str::to_string);
    }

    let servers = match &answer.servers {
        Some(servers) => servers.clone(),
        None => mcp::entries(config.as_ref().and_then(|c| c.get("mcp_servers"))),
    };
    list.add_own_servers(servers);
    list
}

/// A skill the server listed, with its path when the folder scan found the
/// same `SKILL.md`; one outside every scanned folder has none, so the page
/// never offers a file the guard would refuse.
fn listed_skill(ctx: &Ctx, s: &CodexSkill) -> AgentSkill {
    let real = std::fs::canonicalize(&s.path).unwrap_or_else(|_| s.path.clone());
    match ctx.scan.iter().find(|(_, f)| f.path == real) {
        Some((_, skill)) => AgentSkill::from_scan(skill),
        None => AgentSkill {
            name: s.name.clone(),
            description: s.description.clone(),
            path: None,
            oculus: false,
            installed: false,
            user_invocable: true,
            account: false,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(text: &str) -> Value {
        serde_json::from_str(text).unwrap()
    }

    #[test]
    fn skills_list_keeps_what_is_on_with_its_plugin() {
        let v = fixture(include_str!(
            "../../../../fixtures/harness/extras/codex-skills-list.response.json"
        ));
        let skills = listed_skills(&v["result"]);
        let summary: Vec<_> = skills
            .iter()
            .map(|s| (s.name.as_str(), s.plugin_id.as_deref()))
            .collect();
        assert_eq!(
            summary,
            vec![
                ("my-project-skill", None),
                ("my-skill", None),
                (
                    "example-plugin:example-skill",
                    Some("example-plugin@example-market")
                ),
                ("imagegen", None),
            ],
            "study-plan is switched off in the student's config"
        );
    }

    #[test]
    fn plugin_installed_keeps_plugins_that_are_on() {
        let v = fixture(include_str!(
            "../../../../fixtures/harness/extras/codex-plugin-installed.response.json"
        ));
        let plugins = installed_plugins(&v["result"]);
        assert_eq!(plugins.len(), 1);
        assert_eq!(plugins[0].id, "example-plugin@example-market");
        assert_eq!(plugins[0].name, "example-plugin");
        assert!(plugins[0].label.is_none());
    }
}
