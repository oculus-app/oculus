//! Settings → Skills and MCP: every skill, plugin and MCP server each
//! installed agent loads in an Oculus chat, as rows (`harness_extras`).
//!
//! Each agent is asked the way that costs nothing and starts nothing:
//! Claude Code through an inert `claude -p` that answers control requests
//! (`claude.rs`), Codex only through the app-server a chat already started
//! (`codex.rs`), opencode and Antigravity only through their files. Skill
//! paths always come from the folder scan (`folders.rs`), the list the file
//! guard reads too. MCP config is cut down where it is parsed (`mcp.rs`).
//! Servers only a live session reveals come from the last chat's report
//! (`seen.rs`). One file per agent, then `merge.rs` makes one row per skill,
//! plugin and server. See docs/harness.md, "What `harness_extras` reads".

mod antigravity;
mod claude;
mod codex;
mod folders;
mod homes;
mod icon;
pub mod install;
mod mcp;
mod merge;
pub mod off;
mod opencode;
mod plugin_dir;
pub mod search;
pub(in crate::harness) mod seen;
pub mod site_icon;
pub mod switches;
#[cfg(test)]
mod tests;

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::State;

use crate::harness::app::skills::{Skill, SkillSource};
use crate::harness::discover::{self, PROVIDERS};
use crate::harness::Provider;

pub use folders::{scan_all, skill_folders, SkillFolder};
pub use homes::Homes;
pub use off::ExtrasOff;
pub use switches::{codex_payload, opencode_payload, write_antigravity_manifest};

/// The student's Codex config as a switch reads it, for a live test.
#[cfg(test)]
pub fn codex_configured_for_test() -> crate::harness::codex::CodexConfigured {
    codex::configured(&Homes::from_env())
}
use mcp::{McpEntry, Transport};

use super::HarnessState;

/// Everything the page lists.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Extras {
    /// Always four, in `PROVIDERS` order.
    pub agents: Vec<ExtraAgentState>,
    pub skills: Vec<ExtraSkill>,
    pub plugins: Vec<ExtraPlugin>,
    pub servers: Vec<ExtraServer>,
    /// What is switched off (`off.rs`).
    pub off: ExtrasOff,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Via {
    /// The CLI answered a free list call.
    Cli,
    /// Read from its config files and skill folders.
    Files,
    /// Not installed.
    None,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExtraAgentState {
    pub provider: Provider,
    pub installed: bool,
    pub via: Via,
    /// One short sentence when the CLI was not asked or did not answer.
    pub note: Option<String>,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "lowercase")]
pub enum SkillGroup {
    Oculus,
    Installed,
    Personal,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Origin {
    Folder,
    Account,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExtraSkill {
    /// The name the CLIs know it by.
    pub name: String,
    pub description: String,
    /// The icon its folder ships, as a data URL (`icon.rs`).
    pub icon: Option<String>,
    pub group: SkillGroup,
    /// The resolved `SKILL.md`; null when only a CLI reports the skill.
    pub path: Option<PathBuf>,
    pub agents: Vec<Provider>,
    pub user_invocable: bool,
    pub origin: Origin,
    /// Why the switch is fixed on, or null when it can be switched.
    pub locked: Option<String>,
    /// A feature that needs this skill, or null.
    pub used_by: Option<String>,
    /// Agents that keep loading it when it is off.
    pub ignores_switch: Vec<Provider>,
    /// Where an installed skill came from; set on group "installed" rows.
    pub installed: Option<InstalledFrom>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstalledFrom {
    /// `owner/repo`, plus `/path` when not the root.
    pub source: String,
    pub commit: String,
    pub installed_at: String,
    /// When it was last updated, or null when never.
    pub updated_at: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginId {
    pub provider: Provider,
    pub id: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginSkill {
    pub name: String,
    pub description: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExtraPlugin {
    /// Without its marketplace (`vercel`).
    pub name: String,
    pub label: String,
    /// The icon its folder ships, as a data URL (`icon.rs`).
    pub icon: Option<String>,
    /// The host of the plugin's HTTPS website, for a site icon fallback.
    pub site: Option<String>,
    /// Each agent's own id for it (`vercel@claude-plugins-official`).
    pub ids: Vec<PluginId>,
    pub agents: Vec<Provider>,
    /// By the name after the `plugin:` prefix, sorted.
    pub skills: Vec<PluginSkill>,
    /// The `id`s of the `servers` rows it brings.
    pub servers: Vec<String>,
    pub hooks: bool,
    /// Agents that keep loading it when it is off.
    pub ignores_switch: Vec<Provider>,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[serde(rename_all = "lowercase")]
pub enum ServerGroup {
    Own,
    Plugin,
    Account,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServerSource {
    pub provider: Provider,
    /// That agent's own name for the server, which its switch takes.
    pub name: String,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum LastChat {
    Connected,
    NeedsSignIn,
    Failed,
    Off,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExtraServer {
    /// `own:<name>`, `plugin:<plugin>:<name>` or `account:<name>`.
    pub id: String,
    pub label: String,
    pub group: ServerGroup,
    pub sources: Vec<ServerSource>,
    pub agents: Vec<Provider>,
    pub plugin: Option<String>,
    pub transport: Transport,
    /// A command's file name or a remote host; never more.
    pub runs: Option<String>,
    pub last_chat: Option<LastChat>,
    /// Agents that keep loading it when it is off.
    pub ignores_switch: Vec<Provider>,
}

/// One agent's lists before the merge.
#[derive(Debug)]
pub(super) struct AgentLists {
    pub provider: Provider,
    pub via: Via,
    pub note: Option<String>,
    pub skills: Vec<AgentSkill>,
    pub plugins: Vec<AgentPlugin>,
    pub servers: Vec<AgentServer>,
}

impl AgentLists {
    fn new(provider: Provider, via: Via, note: Option<&str>) -> Self {
        AgentLists {
            provider,
            via,
            note: note.map(str::to_string),
            skills: Vec::new(),
            plugins: Vec::new(),
            servers: Vec::new(),
        }
    }

    /// A plugin and its servers, as read from its folder. `agent_name` is
    /// this agent's name for one of its servers.
    fn add_plugin(
        &mut self,
        mut plugin: AgentPlugin,
        servers: Vec<(String, McpEntry)>,
        agent_name: impl Fn(&str) -> String,
    ) {
        for (name, entry) in servers {
            plugin.servers.push(name.clone());
            self.servers.push(AgentServer {
                group: ServerGroup::Plugin,
                plugin: Some(plugin.name.clone()),
                agent_name: agent_name(&name),
                name,
                entry: Some(entry),
            });
        }
        self.plugins.push(plugin);
    }

    fn add_own_servers(&mut self, servers: Vec<(String, McpEntry)>) {
        for (name, entry) in servers {
            self.servers.push(AgentServer {
                group: ServerGroup::Own,
                plugin: None,
                agent_name: name.clone(),
                name,
                entry: Some(entry),
            });
        }
    }
}

#[derive(Clone, Debug)]
pub(super) struct AgentSkill {
    pub name: String,
    pub description: String,
    pub path: Option<PathBuf>,
    pub oculus: bool,
    /// In `agents/skills-installed/`.
    pub installed: bool,
    pub user_invocable: bool,
    /// Synced from the student's Claude account rather than a folder.
    pub account: bool,
}

impl AgentSkill {
    fn from_scan(skill: &Skill) -> Self {
        AgentSkill {
            name: skill.name.clone(),
            description: skill.description.clone(),
            path: Some(skill.path.clone()),
            oculus: skill.source == SkillSource::Oculus,
            installed: skill.source == SkillSource::Installed,
            user_invocable: skill.user_invocable,
            account: false,
        }
    }
}

#[derive(Clone, Debug, Default)]
pub(super) struct AgentPlugin {
    pub name: String,
    pub id: Option<String>,
    pub label: Option<String>,
    pub icon: Option<String>,
    /// The plugin's website host as found by this agent's reader.
    pub site: Option<String>,
    pub skills: Vec<(String, String)>,
    pub servers: Vec<String>,
    pub hooks: bool,
}

#[derive(Clone, Debug)]
pub(super) struct AgentServer {
    pub group: ServerGroup,
    pub plugin: Option<String>,
    /// The row's name: the server's own, or an account connector's label.
    pub name: String,
    pub agent_name: String,
    /// Unknown for a connector seen only by name.
    pub entry: Option<McpEntry>,
}

/// What every agent's reader shares: the library, the homes and one folder
/// scan.
pub(super) struct Ctx {
    pub agents_dir: PathBuf,
    pub installed_dir: PathBuf,
    pub homes: Homes,
    pub folders: Vec<SkillFolder>,
    pub scan: Vec<(usize, Skill)>,
}

impl Ctx {
    pub fn new(data_dir: &Path, homes: Homes) -> Self {
        let folders = skill_folders(data_dir, &homes);
        let scan = scan_all(&folders);
        Ctx {
            agents_dir: crate::agents::agents_dir(data_dir),
            installed_dir: crate::agents::installed::installed_dir(data_dir),
            homes,
            folders,
            scan,
        }
    }

    /// Every scanned skill in a folder `provider` loads.
    pub fn skills_for(&self, provider: Provider) -> impl Iterator<Item = &Skill> {
        self.scan
            .iter()
            .filter(move |(i, _)| self.folders[*i].loads(provider))
            .map(|(_, s)| s)
    }
}

/// Everything gathered for one listing, so the listing itself is pure.
pub(super) struct Inputs {
    /// Indexed like `PROVIDERS`.
    pub installed: [bool; 4],
    pub claude: Option<claude::ClaudeAnswer>,
    pub codex: Option<codex::CodexAnswer>,
    pub seen: seen::Seen,
    pub off: ExtrasOff,
}

/// The rows, from what was gathered.
pub(super) fn collect(ctx: &Ctx, inputs: Inputs) -> Extras {
    let mut lists = Vec::new();
    let mut agents = Vec::new();
    for (i, provider) in PROVIDERS.into_iter().enumerate() {
        if !inputs.installed[i] {
            agents.push(ExtraAgentState {
                provider,
                installed: false,
                via: Via::None,
                note: None,
            });
            continue;
        }
        let mut list = match provider {
            Provider::Claude => claude::lists(ctx, inputs.claude.as_ref()),
            Provider::Codex => codex::lists(ctx, inputs.codex.as_ref()),
            Provider::Opencode => opencode::lists(ctx),
            Provider::Antigravity => antigravity::lists(ctx),
        };
        seen::add_account_servers(&mut list, &inputs.seen);
        agents.push(ExtraAgentState {
            provider,
            installed: true,
            via: list.via,
            note: list.note.clone(),
        });
        lists.push(list);
    }
    let installed: Vec<Provider> = PROVIDERS
        .into_iter()
        .enumerate()
        .filter(|(i, _)| inputs.installed[*i])
        .map(|(_, p)| p)
        .collect();
    // A skill agy loads from a folder its exclude manifest does not reach.
    let pinned: Vec<&str> = ctx
        .scan
        .iter()
        .filter(|(i, _)| ctx.folders[*i].pinned)
        .map(|(_, s)| s.name.as_str())
        .collect();
    let lock = crate::agents::installed::lock::read(&ctx.installed_dir);
    let (skills, plugins, servers) = merge::merge(&lists, &installed, &inputs.seen, &pinned, &lock);
    Extras {
        agents,
        skills,
        plugins,
        servers,
        off: inputs.off,
    }
}

/// Ask each installed agent, the free way, and list the rows. Installed
/// means discovery found the binary (`discover::binary`, no `--version`).
pub(super) fn gather(state: &crate::harness::Harness, seen: seen::Seen, refresh: bool) -> Extras {
    let data = crate::library::paths::data_dir();
    let ctx = Ctx::new(&data, Homes::from_env());
    let installed = PROVIDERS.map(|p| discover::binary(p).is_ok());
    let claude = discover::binary(Provider::Claude)
        .ok()
        .map(|bin| claude::cached_probe(&bin, &ctx.agents_dir, refresh));
    let codex = installed[1]
        .then(|| state.codex_server_if_running())
        .flatten()
        .map(|server| codex::ask(&server, &ctx.agents_dir));
    collect(
        &ctx,
        Inputs {
            installed,
            claude,
            codex,
            seen,
            off: (*off::current(&data)).clone(),
        },
    )
}

/// Every skill, plugin and MCP server each installed agent loads in an
/// Oculus chat. Starts no MCP server, no opencode and no `agy`, and sends no
/// model request. Claude's answer is kept a minute; `refresh` asks again.
#[tauri::command]
pub async fn harness_extras(
    state: State<'_, HarnessState>,
    refresh: Option<bool>,
) -> Result<Extras, String> {
    let seen = seen::load().await;
    let h = state.harness.clone();
    crate::runtime::blocking::run(move || Ok(gather(&h, seen, refresh.unwrap_or(false)))).await
}
