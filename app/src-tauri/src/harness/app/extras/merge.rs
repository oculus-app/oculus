//! One row per skill, plugin and server across the agents: skills merge by
//! resolved `SKILL.md` first, then by name; plugins by name; servers by
//! group, plugin and name. Each row names every agent that loads it, in
//! `PROVIDERS` order, and rows sort by name inside their group.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use super::icon;
use super::mcp::Transport;
use super::seen::{status_of, Seen};
use crate::agents::installed::lock::Lock;

use super::{
    AgentLists, ExtraPlugin, ExtraServer, ExtraSkill, InstalledFrom, Origin, PluginId, PluginSkill,
    ServerGroup, ServerSource, SkillGroup,
};
use crate::harness::discover::PROVIDERS;
use crate::harness::Provider;

fn rank(p: Provider) -> usize {
    PROVIDERS.iter().position(|q| *q == p).unwrap_or(usize::MAX)
}

fn add_agent(agents: &mut Vec<Provider>, p: Provider) {
    if !agents.contains(&p) {
        agents.push(p);
        agents.sort_by_key(|a| rank(*a));
    }
}

/// `pinned` names the skills Antigravity loads from a folder its switch
/// does not reach; `lock` says where each installed skill came from.
pub(super) fn merge(
    lists: &[AgentLists],
    installed: &[Provider],
    seen: &Seen,
    pinned: &[&str],
    lock: &Lock,
) -> (Vec<ExtraSkill>, Vec<ExtraPlugin>, Vec<ExtraServer>) {
    (
        skills(lists, installed, pinned, lock),
        plugins(lists),
        servers(lists, seen),
    )
}

/// What the brief does with a locked built-in skill, for its row.
const LOCKED: &str = "Every Oculus chat's instructions name this skill, so it stays on.";

fn skills(
    lists: &[AgentLists],
    installed: &[Provider],
    pinned: &[&str],
    lock: &Lock,
) -> Vec<ExtraSkill> {
    let mut rows: Vec<ExtraSkill> = Vec::new();
    let mut by_path: HashMap<PathBuf, usize> = HashMap::new();
    let mut by_name: HashMap<String, usize> = HashMap::new();
    for list in lists {
        for s in &list.skills {
            let found = s
                .path
                .as_ref()
                .and_then(|p| by_path.get(p))
                .or_else(|| by_name.get(&s.name))
                .copied();
            let i = match found {
                Some(i) => i,
                None => {
                    rows.push(ExtraSkill {
                        name: s.name.clone(),
                        description: s.description.clone(),
                        icon: None,
                        group: SkillGroup::Personal,
                        path: None,
                        agents: Vec::new(),
                        user_invocable: s.user_invocable,
                        origin: Origin::Folder,
                        locked: None,
                        used_by: None,
                        ignores_switch: Vec::new(),
                        installed: None,
                    });
                    by_name.insert(s.name.clone(), rows.len() - 1);
                    rows.len() - 1
                }
            };
            let row = &mut rows[i];
            add_agent(&mut row.agents, list.provider);
            if s.installed {
                row.group = SkillGroup::Installed;
            } else if s.oculus && row.group != SkillGroup::Installed {
                row.group = SkillGroup::Oculus;
            }
            if row.path.is_none() {
                if let Some(path) = &s.path {
                    row.path = Some(path.clone());
                    row.description = s.description.clone();
                    row.user_invocable = s.user_invocable;
                    by_path.insert(path.clone(), i);
                }
            }
            if row.description.is_empty() {
                row.description = s.description.clone();
            }
        }
    }
    for row in &mut rows {
        row.icon = row
            .path
            .as_deref()
            .and_then(Path::parent)
            .and_then(icon::skill);
        row.origin = match (&row.path, lists_say_account(lists, &row.name)) {
            (None, true) => Origin::Account,
            _ => Origin::Folder,
        };
        // Every agent loads the library's skills.
        if row.group == SkillGroup::Oculus {
            row.agents = installed.to_vec();
            let locked = crate::agents::locked_skills();
            row.locked = locked
                .contains(&row.name.as_str())
                .then(|| LOCKED.to_string());
            row.used_by = crate::agents::USED_BY
                .iter()
                .find(|(name, _)| *name == row.name)
                .map(|(_, why)| why.to_string());
        } else if row.group == SkillGroup::Installed {
            // Linked beside the built-ins, so every agent loads it too.
            row.agents = installed.to_vec();
            row.installed = lock.skills.get(&row.name).map(|e| InstalledFrom {
                source: match e.path.as_str() {
                    "" => e.source.clone(),
                    path => format!("{}/{path}", e.source),
                },
                commit: e.commit.clone(),
                installed_at: e.installed_at.clone(),
                updated_at: (e.updated_at != e.installed_at).then(|| e.updated_at.clone()),
            });
        } else if row.agents.contains(&Provider::Antigravity) && pinned.contains(&row.name.as_str())
        {
            row.ignores_switch = vec![Provider::Antigravity];
        }
    }
    rows.sort_by(|a, b| a.group.cmp(&b.group).then_with(|| a.name.cmp(&b.name)));
    rows
}

fn lists_say_account(lists: &[AgentLists], name: &str) -> bool {
    lists
        .iter()
        .flat_map(|l| &l.skills)
        .any(|s| s.account && s.name == name)
}

fn plugins(lists: &[AgentLists]) -> Vec<ExtraPlugin> {
    let mut rows: Vec<ExtraPlugin> = Vec::new();
    for list in lists {
        for p in &list.plugins {
            let i = match rows.iter().position(|r| r.name == p.name) {
                Some(i) => i,
                None => {
                    rows.push(ExtraPlugin {
                        name: p.name.clone(),
                        label: String::new(),
                        icon: None,
                        site: None,
                        ids: Vec::new(),
                        agents: Vec::new(),
                        skills: Vec::new(),
                        servers: Vec::new(),
                        hooks: false,
                        ignores_switch: Vec::new(),
                    });
                    rows.len() - 1
                }
            };
            let row = &mut rows[i];
            if row.label.is_empty() {
                row.label = p.label.clone().unwrap_or_default();
            }
            if row.icon.is_none() {
                row.icon.clone_from(&p.icon);
            }
            if row.site.is_none() {
                row.site.clone_from(&p.site);
            }
            if let Some(id) = &p.id {
                row.ids.push(PluginId {
                    provider: list.provider,
                    id: id.clone(),
                });
            }
            add_agent(&mut row.agents, list.provider);
            for (name, description) in &p.skills {
                if !row.skills.iter().any(|s| s.name == *name) {
                    row.skills.push(PluginSkill {
                        name: name.clone(),
                        description: description.clone(),
                    });
                }
            }
            for server in &p.servers {
                let id = server_id(ServerGroup::Plugin, Some(&p.name), server);
                if !row.servers.contains(&id) {
                    row.servers.push(id);
                }
            }
            row.hooks |= p.hooks;
        }
    }
    for row in &mut rows {
        if row.label.is_empty() {
            row.label = row.name.clone();
        }
        row.skills.sort_by(|a, b| a.name.cmp(&b.name));
        row.servers.sort();
        // Only Claude Code and Codex take a plugin switch per run.
        row.ignores_switch = row
            .agents
            .iter()
            .filter(|p| !matches!(p, Provider::Claude | Provider::Codex))
            .copied()
            .collect();
    }
    rows.sort_by(|a, b| a.name.cmp(&b.name));
    rows
}

fn server_id(group: ServerGroup, plugin: Option<&str>, name: &str) -> String {
    match (group, plugin) {
        (ServerGroup::Plugin, Some(plugin)) => format!("plugin:{plugin}:{name}"),
        (ServerGroup::Account, _) => format!("account:{name}"),
        _ => format!("own:{name}"),
    }
}

fn servers(lists: &[AgentLists], seen: &Seen) -> Vec<ExtraServer> {
    let mut rows: Vec<ExtraServer> = Vec::new();
    for list in lists {
        for s in &list.servers {
            let id = server_id(s.group, s.plugin.as_deref(), &s.name);
            let i = match rows.iter().position(|r| r.id == id) {
                Some(i) => i,
                None => {
                    rows.push(ExtraServer {
                        id,
                        label: s.name.clone(),
                        group: s.group,
                        sources: Vec::new(),
                        agents: Vec::new(),
                        plugin: s.plugin.clone(),
                        transport: s.entry.as_ref().map_or(Transport::Remote, |e| e.transport),
                        runs: None,
                        last_chat: None,
                        ignores_switch: Vec::new(),
                    });
                    rows.len() - 1
                }
            };
            let row = &mut rows[i];
            if !row
                .sources
                .iter()
                .any(|x| x.provider == list.provider && x.name == s.agent_name)
            {
                row.sources.push(ServerSource {
                    provider: list.provider,
                    name: s.agent_name.clone(),
                });
            }
            add_agent(&mut row.agents, list.provider);
            if row.runs.is_none() {
                if let Some(entry) = &s.entry {
                    row.transport = entry.transport;
                    row.runs = entry.runs.clone();
                }
            }
            if row.last_chat.is_none() {
                row.last_chat = status_of(seen, list.provider, &s.agent_name);
            }
            // agy takes no server switch; a plugin's server follows its plugin.
            if list.provider == Provider::Antigravity && s.group != ServerGroup::Plugin {
                add_agent(&mut row.ignores_switch, list.provider);
            }
        }
    }
    rows.sort_by(|a, b| {
        a.group
            .cmp(&b.group)
            .then_with(|| a.label.to_lowercase().cmp(&b.label.to_lowercase()))
            .then_with(|| a.id.cmp(&b.id))
    });
    rows
}
