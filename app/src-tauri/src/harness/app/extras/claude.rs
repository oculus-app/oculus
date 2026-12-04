//! Claude Code's skills, plugins and servers. Skills and plugins come from
//! one inert probe (`claude::control_probe`: `--strict-mcp-config`, so no
//! server starts, and `disableAllHooks`) answering `initialize`,
//! `get_skills_dialog` and `reload_plugins`, cached a minute per binary.
//! `get_skills_dialog` is internal to the CLI, so `initialize.commands`
//! stands in when it fails; plugins come from the files when
//! `reload_plugins` misses the deadline. Servers always come from the files:
//! `.claude.json` and each plugin's folder.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

use serde_json::Value;

use super::mcp::{self, read_json};
use super::plugin_dir::{self, unprefixed};
use super::{AgentLists, AgentPlugin, AgentSkill, Ctx, Via};
use crate::harness::claude::{answer_of, control_probe};
use crate::harness::Provider;

/// `reload_plugins` once took 19 s in stage 0's measurements.
const PROBE_DEADLINE: Duration = Duration::from_secs(30);
/// How long an answer is reused before the probe runs again.
const CACHE_FOR: Duration = Duration::from_secs(60);

const INITIALIZE: &str = "oculus-extras-init";
const DIALOG: &str = "oculus-extras-skills";
const PLUGINS: &str = "oculus-extras-plugins";

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Kind {
    User,
    Project,
    Account,
    Plugin(String),
    Other,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ClaudeSkill {
    pub name: String,
    pub description: String,
    pub kind: Kind,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ClaudePlugin {
    pub name: String,
    /// The `enabledPlugins` key (`vercel@claude-plugins-official`).
    pub id: String,
    pub path: PathBuf,
}

/// What the probe learnt, cut down to what the page shows.
#[derive(Clone, Debug, Default)]
pub struct ClaudeAnswer {
    /// `None` when the CLI did not answer `initialize`.
    pub skills: Option<Vec<ClaudeSkill>>,
    /// `None` when `reload_plugins` was not answered.
    pub plugins: Option<Vec<ClaudePlugin>>,
}

struct Cached {
    bin: PathBuf,
    modified: Option<SystemTime>,
    at: Instant,
    answer: ClaudeAnswer,
}

/// [`probe`], reused for a minute unless `refresh`, and only for the same
/// binary. The lock is held across the probe, so two callers start one CLI;
/// an answer without skills is not kept.
pub fn cached_probe(bin: &Path, cwd: &Path, refresh: bool) -> ClaudeAnswer {
    static CACHE: Mutex<Option<Cached>> = Mutex::new(None);
    let resolved = std::fs::canonicalize(bin).unwrap_or_else(|_| bin.to_path_buf());
    let modified = std::fs::metadata(&resolved).and_then(|m| m.modified()).ok();
    let mut slot = CACHE.lock().unwrap();
    if let Some(c) = slot.as_ref().filter(|c| {
        !refresh && c.bin == resolved && c.modified == modified && c.at.elapsed() < CACHE_FOR
    }) {
        return c.answer.clone();
    }
    if let Err(e) = std::fs::create_dir_all(cwd) {
        elog!("[oculus] extras: cannot create {}: {e}", cwd.display());
        return ClaudeAnswer::default();
    }
    let answer = probe(bin, cwd, &crate::harness::discover::child_env());
    *slot = answer.skills.is_some().then(|| Cached {
        bin: resolved,
        modified,
        at: Instant::now(),
        answer: answer.clone(),
    });
    answer
}

/// One inert process, three control requests, one deadline, then killed.
pub fn probe(bin: &Path, cwd: &Path, env: &[(String, String)]) -> ClaudeAnswer {
    let probe = control_probe(
        bin,
        cwd,
        env,
        &[
            (INITIALIZE, "initialize"),
            (DIALOG, "get_skills_dialog"),
            (PLUGINS, "reload_plugins"),
        ],
        PROBE_DEADLINE,
        "list its skills",
    );
    if let Some(why) = &probe.short {
        elog!("[oculus] extras: claude probe stopped short: {why}");
    }
    let answer = |id: &str| probe.answers.get(id).map(answer_of);
    from_answers(answer(INITIALIZE), answer(DIALOG), answer(PLUGINS))
}

/// The probe's three answers, each missing or refused or there.
fn from_answers(
    initialize: Option<Result<&Value, String>>,
    dialog: Option<Result<&Value, String>>,
    plugins: Option<Result<&Value, String>>,
) -> ClaudeAnswer {
    let skills = match (initialize, dialog) {
        (Some(Ok(_)), Some(Ok(dialog))) if dialog.get("skills").is_some() => {
            Some(dialog_skills(dialog))
        }
        (Some(Ok(init)), _) => Some(command_skills(init)),
        _ => None,
    };
    let plugins = match plugins {
        Some(Ok(answer)) => answer.get("plugins").map(reloaded_plugins),
        _ => None,
    };
    ClaudeAnswer { skills, plugins }
}

/// `get_skills_dialog`'s rows: skills only, each with its source. One the
/// student turned off is not loaded, so not listed; built-ins are the CLI's.
fn dialog_skills(answer: &Value) -> Vec<ClaudeSkill> {
    let rows = answer.get("skills").and_then(Value::as_array);
    rows.into_iter()
        .flatten()
        .filter(|s| s.get("state").and_then(Value::as_str) != Some("off"))
        .filter_map(|s| {
            let name = s.get("name")?.as_str()?.to_string();
            let kind = match s.get("source").and_then(Value::as_str) {
                Some("user") => Kind::User,
                Some("project") => Kind::Project,
                Some("claude.ai sync") => Kind::Account,
                Some("plugin") => Kind::Plugin(name.split_once(':')?.0.to_string()),
                Some("built-in") => return None,
                _ => Kind::Other,
            };
            Some(ClaudeSkill {
                description: str_at(s, "description"),
                name,
                kind,
            })
        })
        .collect()
}

/// `initialize.commands`, for when the dialog is unavailable: a plugin's
/// entry is `<plugin>:<name>` described `(<plugin>) …`; the student's end
/// ` (user)`, the project's ` (project)`, a synced one's ` (claude.ai sync)`.
/// Built-in commands are not skills.
fn command_skills(init: &Value) -> Vec<ClaudeSkill> {
    let rows = init.get("commands").and_then(Value::as_array);
    rows.into_iter()
        .flatten()
        .filter(|c| c.get("builtin").and_then(Value::as_bool) != Some(true))
        .filter_map(|c| {
            let name = c.get("name")?.as_str()?.to_string();
            let description = str_at(c, "description");
            if let Some((plugin, _)) = name.split_once(':') {
                if let Some(rest) = description.strip_prefix(&format!("({plugin}) ")) {
                    return Some(ClaudeSkill {
                        kind: Kind::Plugin(plugin.to_string()),
                        description: rest.to_string(),
                        name,
                    });
                }
            }
            let tagged = [
                (" (user)", Kind::User),
                (" (project)", Kind::Project),
                (" (claude.ai sync)", Kind::Account),
            ];
            tagged.into_iter().find_map(|(tag, kind)| {
                description.strip_suffix(tag).map(|d| ClaudeSkill {
                    name: name.clone(),
                    description: d.to_string(),
                    kind,
                })
            })
        })
        .collect()
}

/// `reload_plugins.plugins`, without the CLI's own (`@builtin`).
fn reloaded_plugins(rows: &Value) -> Vec<ClaudePlugin> {
    rows.as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| {
            let id = p.get("source")?.as_str()?.to_string();
            let path = p.get("path")?.as_str()?;
            if id.ends_with("@builtin") || path == "builtin" {
                return None;
            }
            Some(ClaudePlugin {
                name: str_at(p, "name"),
                id,
                path: PathBuf::from(path),
            })
        })
        .filter(|p| !p.name.is_empty())
        .collect()
}

fn str_at(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or("").to_string()
}

/// The plugins the files say are on: `installed_plugins.json` entries whose
/// `enabledPlugins` key is true, and the claude.ai-synced plugins (under
/// `plugins/synced/`, absent from both) unless switched off there.
fn file_plugins(ctx: &Ctx) -> Vec<ClaudePlugin> {
    let Some(config) = ctx.homes.claude.as_ref() else {
        return Vec::new();
    };
    let enabled = read_json(&config.join("settings.json"))
        .and_then(|s| s.get("enabledPlugins").cloned())
        .unwrap_or(Value::Null);
    let plugins_dir = config.join("plugins");
    let mut out = Vec::new();
    let installed = read_json(&plugins_dir.join("installed_plugins.json"));
    let installed = installed
        .as_ref()
        .and_then(|i| i.get("plugins")?.as_object());
    for (id, installs) in installed.into_iter().flatten() {
        if enabled.get(id).and_then(Value::as_bool) != Some(true) {
            continue;
        }
        let path = installs
            .as_array()
            .into_iter()
            .flatten()
            .find(|i| {
                i.get("scope")
                    .and_then(Value::as_str)
                    .is_none_or(|s| s == "user")
            })
            .and_then(|i| i.get("installPath")?.as_str());
        if let Some(path) = path {
            out.push(ClaudePlugin {
                name: id.split('@').next().unwrap_or(id).to_string(),
                id: id.clone(),
                path: PathBuf::from(path),
            });
        }
    }
    out.extend(synced_plugins(&plugins_dir.join("synced"), &enabled));
    out
}

/// Each bucket's `manifest.json` names its plugins; a plugin's folder is
/// `<pluginId>~g<generation>` beside it.
fn synced_plugins(synced: &Path, enabled: &Value) -> Vec<ClaudePlugin> {
    let Ok(buckets) = std::fs::read_dir(synced) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for bucket in buckets.flatten().map(|e| e.path()) {
        let Some(manifest) = read_json(&bucket.join("manifest.json")) else {
            continue;
        };
        for p in manifest
            .get("plugins")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let (Some(name), Some(plugin_id)) = (
                p.get("name").and_then(Value::as_str),
                p.get("pluginId").and_then(Value::as_str),
            ) else {
                continue;
            };
            let id = format!("{name}@synced");
            if enabled.get(&id).and_then(Value::as_bool) == Some(false) {
                continue;
            }
            let generation = p.get("generation").and_then(Value::as_i64).unwrap_or(0);
            out.push(ClaudePlugin {
                name: name.to_string(),
                id,
                path: bucket.join(format!("{plugin_id}~g{generation}")),
            });
        }
    }
    out
}

/// The student's own servers: user scope in `.claude.json`, and the local
/// scope of the agents folder's project entry, less what that entry
/// switched off.
fn own_servers(ctx: &Ctx) -> Vec<(String, mcp::McpEntry)> {
    let Some(config) = ctx.homes.claude_json.as_ref().and_then(|p| read_json(p)) else {
        return Vec::new();
    };
    let mut out = mcp::entries(config.get("mcpServers"));
    let real = std::fs::canonicalize(&ctx.agents_dir).ok();
    let keys = [Some(ctx.agents_dir.clone()), real];
    let project = keys.iter().flatten().find_map(|k| {
        config
            .get("projects")?
            .get(k.to_string_lossy().as_ref())
            .filter(|p| p.is_object())
    });
    if let Some(project) = project {
        let off: Vec<&str> = project
            .get("disabledMcpServers")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        for (name, entry) in mcp::entries(project.get("mcpServers")) {
            if let Some(i) = out.iter().position(|(n, _)| *n == name) {
                out[i].1 = entry;
            } else {
                out.push((name, entry));
            }
        }
        out.retain(|(name, _)| !off.contains(&name.as_str()));
    }
    out
}

/// Claude Code's lists, from the probe's answer (or the files without one).
pub(super) fn lists(ctx: &Ctx, answer: Option<&ClaudeAnswer>) -> AgentLists {
    let skills = answer.and_then(|a| a.skills.as_ref());
    let plugins = answer.and_then(|a| a.plugins.clone());
    let note = match (skills, &plugins) {
        (None, _) => Some("Claude Code did not answer, so this was read from its files."),
        (Some(_), None) => {
            Some("Claude Code did not list its plugins in time; they were read from its files.")
        }
        _ => None,
    };
    let via = if skills.is_some() {
        Via::Cli
    } else {
        Via::Files
    };
    let mut list = AgentLists::new(Provider::Claude, via, note);

    // Each plugin skill the CLI named, by its plugin.
    let mut plugin_skills: HashMap<String, Vec<(String, String)>> = HashMap::new();
    match skills {
        Some(skills) => {
            for s in skills {
                if let Kind::Plugin(plugin) = &s.kind {
                    plugin_skills
                        .entry(plugin.clone())
                        .or_default()
                        .push((unprefixed(&s.name).to_string(), s.description.clone()));
                    continue;
                }
                list.skills.push(cli_skill(ctx, s));
            }
        }
        None => list
            .skills
            .extend(ctx.skills_for(Provider::Claude).map(AgentSkill::from_scan)),
    }

    for p in plugins.unwrap_or_else(|| file_plugins(ctx)) {
        let dir = plugin_dir::read(&p.path);
        let skills = plugin_skills
            .remove(&p.name)
            .filter(|s| !s.is_empty())
            .unwrap_or(dir.skills);
        let plugin = AgentPlugin {
            name: p.name.clone(),
            id: Some(p.id),
            label: dir.label,
            icon: dir.icon,
            site: dir.site,
            skills,
            servers: Vec::new(),
            hooks: dir.hooks,
        };
        let name = p.name;
        list.add_plugin(plugin, dir.servers, |server| {
            format!("plugin:{name}:{server}")
        });
    }
    // A plugin the CLI named skills for but did not list: known by name only.
    for (name, skills) in plugin_skills {
        list.plugins.push(AgentPlugin {
            name,
            skills,
            ..Default::default()
        });
    }
    list.add_own_servers(own_servers(ctx));
    list
}

/// A skill the CLI named, with its folder when one in a folder Claude loads
/// holds a skill of that name. A synced skill has none.
fn cli_skill(ctx: &Ctx, s: &ClaudeSkill) -> AgentSkill {
    let found = (s.kind != Kind::Account)
        .then(|| ctx.skills_for(Provider::Claude).find(|f| f.name == s.name))
        .flatten();
    match found {
        Some(skill) => AgentSkill::from_scan(skill),
        None => AgentSkill {
            name: s.name.clone(),
            description: s.description.clone(),
            path: None,
            oculus: false,
            installed: false,
            user_invocable: true,
            account: s.kind == Kind::Account,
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
    fn the_dialog_gives_skills_by_source_and_drops_those_turned_off() {
        let line = fixture(include_str!(
            "../../../../fixtures/harness/extras/claude-get_skills_dialog.response.json"
        ));
        let skills = dialog_skills(answer_of(&line).unwrap());
        let summary: Vec<_> = skills.iter().map(|s| (s.name.as_str(), &s.kind)).collect();
        assert_eq!(
            summary,
            vec![
                ("study-plan", &Kind::User),
                ("diagram", &Kind::User),
                (
                    "example-plugin:example-skill",
                    &Kind::Plugin("example-plugin".into())
                ),
            ],
            "the fixture's off rows (a project, a user and a synced skill) are not loaded"
        );
    }

    #[test]
    fn initialize_commands_stand_in_for_the_dialog() {
        let line = fixture(include_str!(
            "../../../../fixtures/harness/extras/claude-initialize.response.json"
        ));
        let init = answer_of(&line).unwrap();
        let skills = command_skills(init);
        let summary: Vec<_> = skills
            .iter()
            .map(|s| (s.name.as_str(), s.description.as_str(), &s.kind))
            .collect();
        assert_eq!(
            summary,
            vec![
                (
                    "my-skill",
                    "Tracks reading notes in a local notebook.",
                    &Kind::User
                ),
                (
                    "my-project-skill",
                    "A built-in skill linked into the agents folder.",
                    &Kind::Project
                ),
                (
                    "example-plugin:example-skill",
                    "Shows example data for testing.",
                    &Kind::Plugin("example-plugin".into())
                ),
                (
                    "synced-skills:research",
                    "Researches a question across several sources.",
                    &Kind::Account
                ),
            ]
        );
        // A refused dialog falls back to the commands; a refused initialize
        // leaves no CLI answer at all.
        let answer = from_answers(Some(Ok(init)), Some(Err("unknown subtype".into())), None);
        assert_eq!(answer.skills.unwrap().len(), 4);
        assert!(answer.plugins.is_none());
        let none = from_answers(Some(Err("not logged in".into())), None, None);
        assert!(none.skills.is_none());
    }

    #[test]
    fn reload_plugins_lists_plugins_without_the_builtin_ones() {
        let line = fixture(include_str!(
            "../../../../fixtures/harness/extras/claude-reload_plugins.response.json"
        ));
        let answer = answer_of(&line).unwrap();
        let plugins = reloaded_plugins(answer.get("plugins").unwrap());
        let ids: Vec<_> = plugins
            .iter()
            .map(|p| (p.name.as_str(), p.id.as_str()))
            .collect();
        assert_eq!(
            ids,
            vec![
                ("example-plugin", "example-plugin@example-market"),
                ("synced-plugin", "synced-plugin@synced"),
            ]
        );
    }
}
