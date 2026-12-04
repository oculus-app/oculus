//! The listing end to end over scratch homes: folders, files, CLI answers,
//! the merge and the secrets rule. No test reads the real home or data
//! folder; the `#[ignore]`d live tests ask the real CLIs and print counts.

use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use super::claude::{ClaudeAnswer, ClaudePlugin, ClaudeSkill, Kind};
use super::codex::{CodexAnswer, CodexPlugin, CodexSkill};
use super::mcp::{McpEntry, Transport};
use super::seen::{Seen, SeenAgent, SeenServer};
use super::*;
use crate::test_support::Scratch;

const ALL: [bool; 4] = [true; 4];

/// A scratch library and home.
struct World {
    _root: Scratch,
    data: PathBuf,
    home: PathBuf,
}

impl World {
    fn new(name: &str) -> Self {
        let root = Scratch::new(name);
        let root_path = std::fs::canonicalize(&*root).unwrap();
        let data = root_path.join("data");
        let home = root_path.join("home");
        std::fs::create_dir_all(&home).unwrap();
        World {
            _root: root,
            data,
            home,
        }
    }

    fn ctx(&self) -> Ctx {
        Ctx::new(&self.data, Homes::at(Some(&self.home)))
    }

    fn agents(&self) -> PathBuf {
        crate::agents::agents_dir(&self.data)
    }

    fn write(&self, rel: &str, text: &str) -> PathBuf {
        let path = self.home.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
        path
    }

    fn skill(&self, folder: &Path, name: &str, description: &str) -> PathBuf {
        let dir = folder.join(name);
        std::fs::create_dir_all(&dir).unwrap();
        let doc = dir.join("SKILL.md");
        std::fs::write(
            &doc,
            format!("---\nname: {name}\ndescription: {description}\n---\n# {name}\n"),
        )
        .unwrap();
        std::fs::canonicalize(doc).unwrap()
    }

    /// The library's skills folder, linked from both CLI folders.
    #[cfg(unix)]
    fn library_skill(&self, name: &str) -> PathBuf {
        let skills = self.agents().join("skills");
        let doc = self.skill(&skills, name, "Built in.");
        for cli in [".claude", ".agents"] {
            let dir = self.agents().join(cli);
            if !dir.join("skills").exists() {
                std::fs::create_dir_all(&dir).unwrap();
                std::os::unix::fs::symlink("../skills", dir.join("skills")).unwrap();
            }
        }
        doc
    }
}

fn inputs(installed: [bool; 4]) -> Inputs {
    Inputs {
        installed,
        claude: None,
        codex: None,
        seen: Seen::default(),
        off: ExtrasOff::default(),
    }
}

fn names(extras: &Extras) -> Vec<(&str, SkillGroup, Vec<Provider>)> {
    extras
        .skills
        .iter()
        .map(|s| (s.name.as_str(), s.group, s.agents.clone()))
        .collect()
}

use Provider::{Antigravity as A, Claude as C, Codex as X, Opencode as O};

#[cfg(unix)]
#[test]
fn every_folder_lists_its_skills_for_the_agents_that_scan_it() {
    let w = World::new("extras-folders");
    w.library_skill("oculus-plan");
    let shared = w.skill(&w.home.join(".agents/skills"), "shared", "In ~/.agents.");
    // ~/.claude/skills/shared links into ~/.agents/skills, as `npx skills` does.
    std::fs::create_dir_all(w.home.join(".claude/skills")).unwrap();
    std::os::unix::fs::symlink(
        shared.parent().unwrap(),
        w.home.join(".claude/skills/shared"),
    )
    .unwrap();
    w.skill(&w.home.join(".codex/skills"), "codex-own", "Codex only.");
    w.skill(
        &w.home.join(".codex/skills/.system"),
        "imagegen",
        "Bundled.",
    );
    w.skill(
        &w.home.join(".config/opencode/skills"),
        "oc-own",
        "opencode only.",
    );
    w.skill(
        &w.home.join(".gemini/config/skills"),
        "agy-own",
        "agy only.",
    );
    // The same name in two folders is one row.
    w.skill(&w.home.join(".gemini/skills"), "codex-own", "A copy.");

    let extras = collect(&w.ctx(), inputs([true, true, true, false]));
    assert_eq!(
        names(&extras),
        vec![
            ("oculus-plan", SkillGroup::Oculus, vec![C, X, O]),
            ("codex-own", SkillGroup::Personal, vec![X]),
            ("imagegen", SkillGroup::Personal, vec![X]),
            ("oc-own", SkillGroup::Personal, vec![O]),
            ("shared", SkillGroup::Personal, vec![C, X, O]),
        ],
        "Antigravity is not installed, so its folders list nothing"
    );
    assert_eq!(extras.skills[4].path.as_deref(), Some(shared.as_path()));
    assert_eq!(extras.agents.len(), 4);
    assert_eq!(extras.agents[3].via, Via::None);
    assert_eq!(extras.agents[2].via, Via::Files);
    assert_eq!(
        extras.agents[1].via,
        Via::Files,
        "no Codex server was running"
    );

    let all = collect(&w.ctx(), inputs(ALL));
    let row = all.skills.iter().find(|s| s.name == "codex-own").unwrap();
    assert_eq!(row.agents, vec![X, A]);
}

#[cfg(unix)]
#[test]
fn the_menu_scans_every_agents_folder_but_codex_bundled_ones() {
    use crate::harness::app::skills::{roots, scan};
    let w = World::new("extras-menu");
    w.library_skill("oculus-plan");
    w.skill(&w.home.join(".codex/skills"), "codex-own", "Codex.");
    w.skill(
        &w.home.join(".codex/skills/.system"),
        "imagegen",
        "Bundled.",
    );
    w.skill(
        &w.home.join(".config/opencode/skills"),
        "oc-own",
        "opencode.",
    );
    for folder in [
        ".gemini/skills",
        ".gemini/antigravity-cli/skills",
        ".gemini/config/skills",
    ] {
        let name = folder.replace(['.', '/'], "-");
        w.skill(&w.home.join(folder), name.trim_matches('-'), "agy.");
    }
    let menu: Vec<_> = scan(&roots(&w.data, Some(&w.home)))
        .into_iter()
        .map(|s| s.name)
        .collect();
    assert_eq!(
        menu,
        vec![
            "oculus-plan",
            "codex-own",
            "oc-own",
            "gemini-skills",
            "gemini-antigravity-cli-skills",
            "gemini-config-skills",
        ]
    );
}

#[cfg(unix)]
#[test]
fn the_file_guard_reads_every_listed_folder_and_nothing_else() {
    use crate::harness::app::skill_files::{list, read};
    let w = World::new("extras-guard");
    let bundled = w.skill(
        &w.home.join(".codex/skills/.system"),
        "imagegen",
        "Bundled.",
    );
    let agy = w.skill(&w.home.join(".gemini/config/skills"), "agy-own", "agy.");
    let secret = w.write(".gemini/settings.json", "not a skill's");
    std::os::unix::fs::symlink(&secret, agy.parent().unwrap().join("leak.json")).unwrap();

    let ctx = w.ctx();
    let readable: Vec<_> = ctx.scan.iter().map(|(_, s)| s.clone()).collect();
    let extras = collect(&ctx, inputs(ALL));
    // Every row with a path opens.
    for row in extras.skills.iter().filter(|s| s.path.is_some()) {
        assert!(
            list(row.path.as_ref().unwrap(), &readable).is_ok(),
            "{}",
            row.name
        );
    }
    assert!(read(&bundled, &readable).is_ok());
    assert!(read(&agy, &readable).is_ok());
    assert!(
        read(&secret, &readable).is_err(),
        "outside every skill folder"
    );
    let files = list(&agy, &readable).unwrap();
    assert!(files.iter().all(|f| f.rel != "leak.json"));
    assert!(read(&agy.parent().unwrap().join("leak.json"), &readable).is_err());
}

#[test]
fn nothing_installed_or_nothing_on_disk_gives_empty_lists() {
    let w = World::new("extras-empty");
    let none = collect(&w.ctx(), inputs([false; 4]));
    assert!(none.skills.is_empty() && none.plugins.is_empty() && none.servers.is_empty());
    assert!(none
        .agents
        .iter()
        .all(|a| !a.installed && a.via == Via::None));

    let bare = collect(&w.ctx(), inputs(ALL));
    assert!(bare.skills.is_empty() && bare.plugins.is_empty() && bare.servers.is_empty());

    // Empty, malformed and wrongly shaped config files are no error.
    w.write(".gemini/config/mcp_config.json", "");
    w.write(".claude.json", "{ not json");
    w.write(".codex/config.toml", "this is = = not toml");
    w.write(".config/opencode/opencode.json", r#"{"mcp": []}"#);
    w.write(
        ".claude/plugins/installed_plugins.json",
        r#"{"plugins": 3}"#,
    );
    w.write(".claude/settings.json", "[]");
    let broken = collect(&w.ctx(), inputs(ALL));
    assert!(broken.servers.is_empty() && broken.plugins.is_empty());
    let home = Homes::at(None);
    let homeless = collect(&Ctx::new(&w.data, home), inputs(ALL));
    assert!(homeless.servers.is_empty());
}

/// Planted in every config; none may reach the serialised result.
const SECRETS: [&str; 5] = [
    "planted-env",
    "planted-arg",
    "planted-header",
    "planted-path",
    "planted-query",
];

fn assert_no_secrets(extras: &Extras) {
    let json = serde_json::to_string(extras).unwrap();
    for secret in SECRETS {
        assert!(!json.contains(secret), "{secret} leaked: {json}");
    }
}

/// Servers in each agent's own config, a plugin in each CLI, and what the
/// last chat said.
fn configured(w: &World) {
    w.write(
        ".claude.json",
        &json!({
            "mcpServers": {
                "notes": { "type": "stdio", "command": "/usr/local/bin/notes-mcp", "args": ["--key", "planted-arg"], "env": { "TOKEN": "planted-env" } },
                "dropped": { "type": "stdio", "command": "x" }
            },
            "projects": {
                w.agents().display().to_string(): {
                    "mcpServers": { "local-one": { "type": "http", "url": "https://local.example.com/planted-path?k=planted-query", "headers": { "A": "planted-header" } } },
                    "disabledMcpServers": ["dropped"]
                }
            }
        })
        .to_string(),
    );
    w.write(
        ".codex/config.toml",
        r#"
[mcp_servers.notes]
command = "notes-mcp"
args = ["planted-arg"]
env = { TOKEN = "planted-env" }

[mcp_servers.off-in-codex]
command = "uvx"
enabled = false

[mcp_servers.web]
url = "https://web.example.com/planted-path?token=planted-query"
http_headers = { Authorization = "planted-header" }

[plugins."example-plugin@example-market"]
enabled = true

[plugins."other-plugin@example-market"]
enabled = false
"#,
    );
    w.write(
        ".config/opencode/opencode.jsonc",
        r#"{
  // the student's own
  "mcp": { "notes": { "type": "local", "command": ["notes-mcp", "planted-arg"], "environment": { "T": "planted-env" } } },
}"#,
    );
    w.write(".gemini/config/mcp_config.json", "");
    // One plugin, installed in both CLIs' caches.
    for root in [
        ".claude/plugins/cache/example-market/example-plugin/1.2.0",
        ".codex/plugins/cache/example-market/example-plugin/1.2.0",
    ] {
        w.write(
            &format!("{root}/.claude-plugin/plugin.json"),
            r#"{"name":"example-plugin","displayName":"Example"}"#,
        );
        w.write(
            &format!("{root}/.mcp.json"),
            r#"{"mcpServers":{"example":{"type":"http","url":"https://mcp.example.com/planted-path?key=planted-query","headers":{"A":"planted-header"}}}}"#,
        );
        w.write(&format!("{root}/hooks/hooks.json"), "{}");
        w.skill(
            &w.home.join(root).join("skills"),
            "example-skill",
            "From the folder.",
        );
    }
    let codex = ".codex/plugins/cache/example-market/example-plugin/1.2.0";
    w.write(
        &format!("{codex}/.codex-plugin/plugin.json"),
        r#"{"displayName":"Example","interface":{"composerIcon":"./icon.svg","websiteURL":"https://codex.example/private?key=planted-query"}}"#,
    );
    w.write(&format!("{codex}/icon.svg"), "codex");
}

fn claude_answer(w: &World) -> ClaudeAnswer {
    let skill = |name: &str, description: &str, kind| ClaudeSkill {
        name: name.into(),
        description: description.into(),
        kind,
    };
    ClaudeAnswer {
        skills: Some(vec![
            skill("my-skill", "Tracks notes.", Kind::User),
            skill("oculus-plan", "Built in.", Kind::Project),
            skill(
                "example-plugin:example-skill",
                "Shows example data.",
                Kind::Plugin("example-plugin".into()),
            ),
            skill("synced-skills:research", "Researches.", Kind::Account),
        ]),
        plugins: Some(vec![ClaudePlugin {
            name: "example-plugin".into(),
            id: "example-plugin@example-market".into(),
            path: w
                .home
                .join(".claude/plugins/cache/example-market/example-plugin/1.2.0"),
        }]),
    }
}

#[cfg(unix)]
#[test]
fn cli_answers_and_files_merge_into_one_row_each() {
    let w = World::new("extras-merge");
    configured(&w);
    let oculus = w.library_skill("oculus-plan");
    let mine = w.skill(&w.home.join(".claude/skills"), "my-skill", "Tracks notes.");
    let codex_copy = w.skill(&w.home.join(".agents/skills"), "my-skill", "A copy.");
    let seen: Seen = [(
        "claude".to_string(),
        SeenAgent {
            at: 1,
            servers: vec![
                SeenServer {
                    name: "notes".into(),
                    status: "connected".into(),
                },
                SeenServer {
                    name: "plugin:example-plugin:example".into(),
                    status: "needs-auth".into(),
                },
                SeenServer {
                    name: "claude.ai Example Drive".into(),
                    status: "failed".into(),
                },
                SeenServer {
                    name: "claude.ai Example Mail".into(),
                    status: "pending".into(),
                },
            ],
        },
    )]
    .into();
    let codex = CodexAnswer {
        skills: Some(vec![
            CodexSkill {
                name: "my-skill".into(),
                description: "A copy.".into(),
                path: codex_copy.clone(),
                plugin_id: None,
            },
            CodexSkill {
                name: "example-plugin:example-skill".into(),
                description: "Shows example data.".into(),
                path: w.home.join("elsewhere/SKILL.md"),
                plugin_id: Some("example-plugin@example-market".into()),
            },
            CodexSkill {
                name: "admin-only".into(),
                description: "Outside every folder.".into(),
                path: PathBuf::from("/etc/codex/skills/admin-only/SKILL.md"),
                plugin_id: None,
            },
        ]),
        plugins: Some(vec![CodexPlugin {
            id: "example-plugin@example-market".into(),
            name: "example-plugin".into(),
            label: None,
            source: None,
        }]),
        servers: Some(vec![(
            "notes".into(),
            McpEntry {
                transport: Transport::Command,
                runs: Some("notes-mcp".into()),
            },
        )]),
    };
    let extras = collect(
        &w.ctx(),
        Inputs {
            installed: [true, true, false, false],
            claude: Some(claude_answer(&w)),
            codex: Some(codex),
            seen,
            off: ExtrasOff::default(),
        },
    );
    assert_no_secrets(&extras);
    assert_eq!(extras.agents[0].via, Via::Cli);
    assert_eq!(extras.agents[1].via, Via::Cli);

    let skills: Vec<_> = extras
        .skills
        .iter()
        .map(|s| {
            (
                s.name.as_str(),
                s.group,
                s.agents.clone(),
                s.path.clone(),
                s.origin,
            )
        })
        .collect();
    assert_eq!(
        skills,
        vec![
            (
                "oculus-plan",
                SkillGroup::Oculus,
                vec![C, X],
                Some(oculus),
                Origin::Folder
            ),
            (
                "admin-only",
                SkillGroup::Personal,
                vec![X],
                None,
                Origin::Folder
            ),
            (
                "my-skill",
                SkillGroup::Personal,
                vec![C, X],
                Some(mine),
                Origin::Folder
            ),
            (
                "synced-skills:research",
                SkillGroup::Personal,
                vec![C],
                None,
                Origin::Account
            ),
        ],
        "a plugin's skill is never a skill row; one name in two folders is one row"
    );

    assert_eq!(extras.plugins.len(), 1);
    let plugin = &extras.plugins[0];
    assert_eq!(plugin.name, "example-plugin");
    assert_eq!(plugin.label, "Example");
    assert_eq!(plugin.agents, vec![C, X]);
    assert_eq!(
        plugin.ids,
        vec![
            PluginId {
                provider: C,
                id: "example-plugin@example-market".into()
            },
            PluginId {
                provider: X,
                id: "example-plugin@example-market".into()
            },
        ]
    );
    assert_eq!(
        plugin.skills,
        vec![PluginSkill {
            name: "example-skill".into(),
            description: "Shows example data.".into()
        }]
    );
    assert_eq!(
        plugin.servers,
        vec!["plugin:example-plugin:example".to_string()]
    );
    assert!(plugin.hooks);

    let servers: Vec<_> = extras
        .servers
        .iter()
        .map(|s| {
            (
                s.id.as_str(),
                s.label.as_str(),
                s.agents.clone(),
                s.transport,
                s.runs.as_deref(),
                s.last_chat,
            )
        })
        .collect();
    assert_eq!(
        servers,
        vec![
            (
                "own:local-one",
                "local-one",
                vec![C],
                Transport::Remote,
                Some("local.example.com"),
                None
            ),
            (
                "own:notes",
                "notes",
                vec![C, X],
                Transport::Command,
                Some("notes-mcp"),
                Some(LastChat::Connected)
            ),
            (
                "plugin:example-plugin:example",
                "example",
                vec![C, X],
                Transport::Remote,
                Some("mcp.example.com"),
                Some(LastChat::NeedsSignIn)
            ),
            (
                "account:Example Drive",
                "Example Drive",
                vec![C],
                Transport::Remote,
                None,
                Some(LastChat::Failed)
            ),
            (
                "account:Example Mail",
                "Example Mail",
                vec![C],
                Transport::Remote,
                None,
                None
            ),
        ],
        "`dropped` is off in the agents folder's project entry"
    );
    let plugin_server = &extras.servers[2];
    assert_eq!(
        plugin_server.sources,
        vec![
            ServerSource {
                provider: C,
                name: "plugin:example-plugin:example".into()
            },
            ServerSource {
                provider: X,
                name: "example".into()
            },
        ]
    );
    assert_eq!(plugin_server.plugin.as_deref(), Some("example-plugin"));
    assert_eq!(extras.servers[3].sources[0].name, "claude.ai Example Drive");

    // The wire shape the page reads (`app/src/lib/harness/extras.ts`).
    let wire = serde_json::to_value(&extras).unwrap();
    assert_eq!(
        wire["agents"][0],
        json!({"provider": "claude", "installed": true, "via": "cli", "note": null})
    );
    assert_eq!(wire["agents"][2]["via"], "none");
    let research = &wire["skills"][3];
    assert_eq!(research["origin"], "account");
    assert_eq!(research["group"], "personal");
    assert_eq!(research["path"], Value::Null);
    assert_eq!(research.get("icon"), Some(&Value::Null));
    assert_eq!(research["userInvocable"], true);
    assert_eq!(wire["skills"][0]["group"], "oculus");
    assert_eq!(
        wire["plugins"][0]["icon"],
        "data:image/svg+xml;base64,Y29kZXg="
    );
    assert_eq!(wire["plugins"][0]["site"], "codex.example");
    assert_eq!(
        wire["plugins"][0]["ids"][1],
        json!({"provider": "codex", "id": "example-plugin@example-market"})
    );
    assert_eq!(wire["servers"][1]["transport"], "command");
    assert_eq!(wire["servers"][1]["lastChat"], "connected");
    assert_eq!(wire["servers"][2]["lastChat"], "needs-sign-in");
    assert_eq!(wire["servers"][2]["group"], "plugin");
    assert_eq!(wire["servers"][3]["group"], "account");
    assert_eq!(wire["servers"][4]["lastChat"], Value::Null);
}

#[cfg(unix)]
#[test]
fn without_answers_every_agent_reads_its_files() {
    let w = World::new("extras-files");
    configured(&w);
    w.write(
        ".claude/settings.json",
        r#"{"enabledPlugins":{"example-plugin@example-market":true}}"#,
    );
    w.write(
        ".claude/plugins/installed_plugins.json",
        &json!({"version": 2, "plugins": {"example-plugin@example-market": [{
            "scope": "user",
            "installPath": w.home.join(".claude/plugins/cache/example-market/example-plugin/1.2.0"),
        }]}})
        .to_string(),
    );
    let claude = ".claude/plugins/cache/example-market/example-plugin/1.2.0";
    w.write(
        &format!("{claude}/.claude-plugin/plugin.json"),
        r#"{"displayName":"Example","logo":"./icon.svg","homepage":"https://claude.example/about"}"#,
    );
    w.write(&format!("{claude}/icon.svg"), "claude");
    let extras = collect(&w.ctx(), inputs(ALL));
    assert_no_secrets(&extras);
    assert!(extras
        .agents
        .iter()
        .all(|a| a.via == Via::Files && a.note.is_some()));

    let plugin = &extras.plugins[0];
    assert_eq!(plugin.agents, vec![C, X]);
    assert_eq!(
        plugin.icon.as_deref(),
        Some("data:image/svg+xml;base64,Y2xhdWRl")
    );
    assert_eq!(plugin.site.as_deref(), Some("claude.example"));
    assert_eq!(plugin.skills[0].description, "From the folder.");
    let ids: Vec<_> = extras
        .servers
        .iter()
        .map(|s| (s.id.as_str(), s.agents.clone()))
        .collect();
    assert_eq!(
        ids,
        vec![
            ("own:local-one", vec![C]),
            ("own:notes", vec![C, X, O]),
            ("own:web", vec![X]),
            ("plugin:example-plugin:example", vec![C, X]),
        ],
        "Codex's switched-off server and plugin are not loaded, so not listed"
    );
}

#[test]
fn skill_rows_read_their_own_openai_interface_icons() {
    let w = World::new("extras-skill-icon");
    let folder = w.home.join(".codex/skills");
    w.skill(&folder, "with-icon", "One with an icon.");
    w.skill(&folder, "without-icon", "One without an icon.");
    let yaml = ".codex/skills/with-icon/agents/openai.yaml";
    w.write(
        yaml,
        "interface:\n  display_name: With Icon\n  icon_large: ./assets/large.png\n  icon_small: \"./assets/small.svg\" # Preferred\n",
    );
    w.write(".codex/skills/with-icon/assets/small.svg", "small");
    w.write(".codex/skills/with-icon/assets/large.png", "large");

    let extras = collect(&w.ctx(), inputs([false, true, false, false]));
    let wire = serde_json::to_value(&extras).unwrap();
    assert_eq!(wire["skills"][0]["name"], "with-icon");
    assert_eq!(
        wire["skills"][0]["icon"],
        "data:image/svg+xml;base64,c21hbGw="
    );
    assert_eq!(wire["skills"][1]["name"], "without-icon");
    assert_eq!(wire["skills"][1].get("icon"), Some(&Value::Null));

    w.write(
        yaml,
        "interface:\n  icon_small: ./missing.svg\n  icon_large: './assets/large.png'\n",
    );
    let extras = collect(&w.ctx(), inputs([false, true, false, false]));
    assert_eq!(
        extras.skills[0].icon.as_deref(),
        Some("data:image/png;base64,bGFyZ2U=")
    );
}

/// `claude::probe` against the installed CLI: counts only, no names. Free:
/// no turn is sent and `--strict-mcp-config` starts no server. A watcher
/// counts the probe process's children while it runs.
/// `cargo test -p oculus-harness --lib extras_from_the_real_claude -- --ignored --nocapture`
#[test]
#[ignore]
fn extras_from_the_real_claude() {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::{Duration, Instant};
    let bin = crate::harness::discover::binary(Provider::Claude).expect("claude on PATH");
    let cwd = Scratch::new("extras-live-claude");
    let done = Arc::new(AtomicBool::new(false));
    // Each live child's first and last sighting: an MCP server would live
    // until the kill, a helper the CLI runs exits at once.
    type Sightings = (usize, std::collections::HashMap<u32, (Instant, Instant)>);
    let seen = Arc::new(std::sync::Mutex::new(Sightings::default()));
    let watcher = {
        let (done, seen) = (done.clone(), seen.clone());
        std::thread::spawn(move || {
            while !done.load(Ordering::SeqCst) {
                let (probes, children) = probe_children();
                let now = Instant::now();
                let mut seen = seen.lock().unwrap();
                seen.0 = seen.0.max(probes);
                for pid in children {
                    seen.1.entry(pid).or_insert((now, now)).1 = now;
                }
                drop(seen);
                std::thread::sleep(Duration::from_millis(20));
            }
        })
    };
    let started = Instant::now();
    let answer = claude::probe(&bin, &cwd, &crate::harness::discover::child_env());
    done.store(true, Ordering::SeqCst);
    watcher.join().unwrap();
    let skills = answer.skills.as_ref().expect("claude answered initialize");
    let plugin_skills = skills
        .iter()
        .filter(|s| matches!(s.kind, Kind::Plugin(_)))
        .count();
    let account = skills.iter().filter(|s| s.kind == Kind::Account).count();
    let (probes, children) = seen.lock().unwrap().clone();
    let lasting = children
        .values()
        .filter(|(first, last)| last.duration_since(*first) >= Duration::from_millis(300))
        .count();
    elog!(
        "claude probe in {:?}: {} skills ({} plugin, {} synced), {:?} plugins; probe processes seen {probes}, children {} (lasting 300 ms: {lasting})",
        started.elapsed(),
        skills.len(),
        plugin_skills,
        account,
        answer.plugins.as_ref().map(Vec::len),
        children.len(),
    );
    assert!(probes > 0, "the watcher never saw the probe");
    assert_eq!(lasting, 0, "the probe kept a child running");
}

/// The probe processes this test started, and their live children's pids.
/// An exited child the CLI has not reaped yet (`<defunct>`) is not counted.
fn probe_children() -> (usize, Vec<u32>) {
    let Ok(out) = std::process::Command::new("ps")
        .args(["-axo", "pid=,ppid=,comm="])
        .output()
    else {
        return (0, Vec::new());
    };
    let text = String::from_utf8_lossy(&out.stdout);
    let rows: Vec<(u32, u32, String)> = text
        .lines()
        .filter_map(|l| {
            let mut parts = l.split_whitespace();
            let pid = parts.next()?.parse().ok()?;
            let ppid = parts.next()?.parse().ok()?;
            let comm = parts.collect::<Vec<_>>().join(" ");
            Some((pid, ppid, comm))
        })
        .collect();
    let me = std::process::id();
    let probes: Vec<u32> = rows
        .iter()
        .filter(|(_, ppid, comm)| *ppid == me && comm.ends_with("claude"))
        .map(|(pid, ..)| *pid)
        .collect();
    let children = rows
        .iter()
        .filter(|(_, ppid, comm)| probes.contains(ppid) && !comm.contains("defunct"))
        .map(|(pid, ..)| *pid)
        .collect();
    (probes.len(), children)
}

/// Codex's three lists from an app-server of the test's own, killed after:
/// `initialize`, `skills/list`, `plugin/installed`, `config/read`, nothing
/// else. Counts only, no names.
/// `cargo test -p oculus-harness --lib extras_from_a_real_codex -- --ignored --nocapture`
#[test]
#[ignore]
fn extras_from_a_real_codex() {
    use crate::harness::codex::{CodexServer, CodexSpawn};
    let bin = crate::harness::discover::binary(Provider::Codex).expect("codex on PATH");
    let cwd = Scratch::new("extras-live-codex");
    let server = CodexServer::spawn(CodexSpawn {
        bin,
        env: crate::harness::discover::child_env(),
        raw_log: None,
        account_sink: None,
    })
    .unwrap();
    let started = std::time::Instant::now();
    let answer = codex::ask(&server, &cwd);
    server.kill();
    let skills = answer.skills.as_ref().expect("skills/list answered");
    elog!(
        "codex lists in {:?}: {} skills ({} from plugins), {:?} plugins, {:?} servers",
        started.elapsed(),
        skills.len(),
        skills.iter().filter(|s| s.plugin_id.is_some()).count(),
        answer.plugins.as_ref().map(Vec::len),
        answer.servers.as_ref().map(Vec::len),
    );
    assert!(answer.plugins.is_some() && answer.servers.is_some());
}

#[cfg(unix)]
#[test]
fn rows_say_what_their_switch_can_do() {
    let w = World::new("extras-switch-rows");
    // Linked per skill, as `agents::links` does; oculus-studio is off, so
    // it has no links but is still a row.
    let skills = w.agents().join("skills");
    w.skill(&skills, "oculus-plan", "Built in.");
    w.skill(&skills, "oculus-studio", "Built in.");
    for cli in [".claude", ".agents"] {
        let dir = w.agents().join(cli).join("skills");
        std::fs::create_dir_all(&dir).unwrap();
        std::os::unix::fs::symlink("../../skills/oculus-plan", dir.join("oculus-plan")).unwrap();
    }
    w.skill(
        &w.home.join(".gemini/skills"),
        "pinned-one",
        "agy's CLI folder.",
    );
    w.skill(
        &w.home.join(".gemini/config/skills"),
        "hidden-one",
        "agy config.",
    );
    w.write(
        ".gemini/config/mcp_config.json",
        r#"{"mcpServers":{"agy-server":{"command":"uvx"}}}"#,
    );
    let off = ExtrasOff::parse(&json!({"skills": ["oculus-studio", "hidden-one"]}));
    let extras = collect(
        &w.ctx(),
        Inputs {
            off: off.clone(),
            ..inputs(ALL)
        },
    );
    assert_eq!(extras.off, off);
    let row = |name: &str| extras.skills.iter().find(|s| s.name == name).unwrap();
    assert!(row("oculus-plan").locked.is_some());
    assert!(row("oculus-studio").locked.is_none());
    assert_eq!(
        row("oculus-studio").used_by.as_deref(),
        Some("Studio's New video uses this")
    );
    assert_eq!(row("oculus-studio").agents, vec![C, X, O, A]);
    assert!(row("oculus-studio").path.is_some(), "it still opens");
    assert_eq!(row("pinned-one").ignores_switch, vec![A]);
    assert!(row("hidden-one").ignores_switch.is_empty());
    let server = extras
        .servers
        .iter()
        .find(|s| s.id == "own:agy-server")
        .unwrap();
    assert_eq!(server.ignores_switch, vec![A]);
    let wire = serde_json::to_value(&extras).unwrap();
    assert_eq!(
        wire["off"]["skills"],
        json!(["hidden-one", "oculus-studio"])
    );
    assert!(wire["skills"][0].get("usedBy").is_some());
    assert!(wire["skills"][0].get("ignoresSwitch").is_some());
}
