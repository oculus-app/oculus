//! The `agents/opencode.json` document: permissions and system prompts,
//! rendered from the template.

use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

use super::CONFIG_NAME;
use crate::harness::app::extras::ExtrasOff;
use crate::harness::Provider;

const CONFIG_TEMPLATE: &str = include_str!("../../../../templates/OPENCODE.template.json");

/// The hidden agents' prompts, one per [`super::NAMING_AGENT`] and
/// [`super::LECTURE_END_AGENT`].
pub struct OneOffPrompts<'a> {
    pub naming: &'a str,
    pub lecture_end: &'a str,
}

/// What Settings switched off, as opencode config: a `permission.skill`
/// rule that denies each skill by name (the documented, deprecated object
/// form the template already uses), and an `mcp.<name>: {"enabled": false}`
/// stub per server, the one server shape opencode's schema accepts without
/// the server's other fields. Only servers in `configured` (the student's
/// own opencode config) get one. Neither is measured on a live opencode.
pub fn extras_rules(off: &ExtrasOff, configured: &[String]) -> (Value, Value) {
    let skill = if off.skills.is_empty() {
        json!("allow")
    } else {
        let mut rule = Map::new();
        rule.insert("*".into(), json!("allow"));
        for name in &off.skills {
            rule.insert(name.clone(), json!("deny"));
        }
        Value::Object(rule)
    };
    let mcp: Map<String, Value> = off
        .server_names(Provider::Opencode)
        .filter(|n| configured.iter().any(|c| c == n))
        .map(|n| (n.to_string(), json!({ "enabled": false })))
        .collect();
    (skill, Value::Object(mcp))
}

/// Write the library's permissions and system prompts before every server
/// start, with what `extras` ([`extras_rules`]) switches off.
pub fn write_config(
    directory: &Path,
    library: &Path,
    prompt: &str,
    one_off: &OneOffPrompts,
    extras: &(Value, Value),
) -> Result<PathBuf, String> {
    std::fs::create_dir_all(directory)
        .map_err(|e| format!("cannot create {}: {e}", directory.display()))?;
    let path = directory.join(CONFIG_NAME);
    std::fs::write(&path, render_config(library, prompt, one_off, extras))
        .map_err(|e| format!("cannot write {}: {e}", path.display()))?;
    Ok(path)
}

/// Text substitution, never a parse/re-serialize: the ruleset is ordered
/// (last rule wins) and `serde_json`'s map sorts keys, which would silently
/// invert the containment. Values are JSON-escaped.
fn render_config(
    library: &Path,
    prompt: &str,
    one_off: &OneOffPrompts,
    (skill, mcp): &(Value, Value),
) -> String {
    CONFIG_TEMPLATE
        .replace("\"{{SKILL_RULE}}\"", &skill.to_string())
        .replace("\"{{MCP}}\"", &mcp.to_string())
        .replace(
            "{{LIBRARY}}",
            &json_fragment(&crate::library::paths::slash_path(library)),
        )
        .replace("\"{{PROMPT}}\"", &json_string(prompt))
        .replace(
            "\"{{REVISION_PROMPT}}\"",
            &json_string(crate::harness::app::revision::INSTRUCTIONS),
        )
        .replace("\"{{NAMING_PROMPT}}\"", &json_string(one_off.naming))
        .replace(
            "\"{{LECTURE_END_PROMPT}}\"",
            &json_string(one_off.lecture_end),
        )
        .replace(
            "\"{{WIDGET_PROMPT}}\"",
            &json_string(crate::widgets::ask::INSTRUCTIONS),
        )
        .replace(
            "\"{{TRANSLATE_PROMPT}}\"",
            &json_string(crate::translate::INSTRUCTIONS),
        )
        .replace(
            "\"{{SIDE_PROMPT}}\"",
            &json_string(crate::harness::tutor::side::prompt::INSTRUCTIONS),
        )
}

fn json_string(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into())
}

/// [`json_string`] without the quotes.
fn json_fragment(s: &str) -> String {
    let q = json_string(s);
    q[1..q.len() - 1].to_string()
}

#[cfg(test)]
mod tests {
    use super::super::{
        AGENT, LECTURE_END_AGENT, NAMING_AGENT, REVISION_AGENT, SIDE_AGENT, TRANSLATE_AGENT,
        WIDGET_AGENT,
    };
    use super::*;

    /// opencode has no OS sandbox, so `oculus` reaches keyd's socket with no
    /// grant: the config sets none, denies nothing that covers the socket,
    /// and lets the CLI run.
    #[test]
    fn the_opencode_config_adds_no_sandbox_and_denies_nothing_over_keyds_socket() {
        let lib = "/Users/x/Library/Application Support/com.tchan.oculus";
        let rendered = render_config(
            Path::new(lib),
            "p",
            &OneOffPrompts {
                naming: "n",
                lecture_end: "l",
            },
            &(json!("allow"), json!({})),
        );
        let v: Value = serde_json::from_str(&rendered).expect("the template renders valid JSON");
        assert!(v.get("sandbox").is_none());
        assert_eq!(
            v.pointer("/permission/bash/oculus *"),
            Some(&json!("allow"))
        );
        let socket = keyd_core::paths::socket(std::path::Path::new(lib));
        for (pattern, rule) in v
            .pointer("/permission/edit")
            .and_then(Value::as_object)
            .unwrap()
        {
            if rule == "deny" && pattern.starts_with('/') {
                assert!(
                    !crate::harness::protected::glob_covers(pattern, socket.to_str().unwrap()),
                    "{pattern} covers {socket:?}"
                );
            }
        }
    }

    /// Every `agent_write_dirs` folder is allowed by a rule after every
    /// library deny: opencode's `*` crosses `/` and the last matching rule
    /// wins, so `{{LIBRARY}}/*.json` alone would deny a video's video.json.
    #[test]
    fn studio_is_allowed_after_every_library_deny() {
        let lib = Path::new("/Users/x/Library/Application Support/com.tchan.oculus");
        let rendered = render_config(
            lib,
            "p",
            &OneOffPrompts {
                naming: "n",
                lecture_end: "l",
            },
            &(json!("allow"), json!({})),
        );
        let rules: Vec<(String, String)> = rendered
            .lines()
            .map(str::trim)
            .filter_map(|l| {
                let (k, v) = l.trim_end_matches(',').split_once("\": ")?;
                Some((
                    k.trim_start_matches('"').to_owned(),
                    v.trim_matches('"').to_owned(),
                ))
            })
            .filter(|(k, _)| k.starts_with(lib.to_str().unwrap()))
            .collect();
        let last_deny = rules.iter().rposition(|(_, v)| v == "deny").unwrap();
        for dir in crate::library::paths::agent_write_dirs(lib) {
            let key = format!("{}/**", crate::library::paths::slash_path(&dir));
            let at = rules
                .iter()
                .position(|(k, v)| *k == key && v == "allow")
                .unwrap_or_else(|| panic!("no allow for {key} in {rules:?}"));
            assert!(at > last_deny, "{key} must come after every deny");
        }
    }

    /// opencode's `edit` rules as its runner reads them: in file order, the
    /// last match deciding, `*` matching any run of characters, `/` included.
    fn edit_decision(rendered: &str, path: &str) -> String {
        let edit_block = &rendered[rendered.find("\"edit\": {").unwrap()..];
        let edit_block = &edit_block[..edit_block.find('}').unwrap()];
        let mut decision = String::from("unset");
        for line in edit_block.lines().skip(1) {
            let Some((k, v)) = line.trim().trim_end_matches(',').split_once("\": ") else {
                continue;
            };
            let pattern = k.trim_start_matches('"');
            let re = format!("^{}$", regex::escape(pattern).replace("\\*", ".*"));
            if regex::Regex::new(&re).unwrap().is_match(path) {
                decision = v.trim_matches('"').to_owned();
            }
        }
        decision
    }

    /// Every subject's own files and the student's own at the top are
    /// allowed, `*.json` among them, while a subject's `Course/` and
    /// `.oculus/`, the subjects' folder itself, anything in it outside a
    /// subject and the launch moves' records stay denied.
    #[test]
    fn the_own_zone_is_allowed_and_course_and_oculus_are_denied() {
        let lib = "/Users/x/Library/Application Support/com.tchan.oculus";
        let rendered = render_config(
            Path::new(lib),
            "p",
            &OneOffPrompts {
                naming: "n",
                lecture_end: "l",
            },
            &(json!("allow"), json!({})),
        );
        for inner in [
            "courses/A/notes.md",
            "courses/A/Exam prep/deep/summary.md",
            "courses/B/data.json",
            "courses/A/board.whiteboard",
            ".oculus/studio/videos/v/video.json",
            "Receipts/march.pdf",
            "timetable.png",
            "notes.json",
            "New folder/a.md",
        ] {
            let path = format!("{lib}/{inner}");
            assert_eq!(edit_decision(&rendered, &path), "allow", "{inner}");
        }
        // A file in the cwd is matched by its relative path, which no rule
        // naming the library reaches: the state folder's `*.json` deny does
        // not take the workspace's own files with it.
        for inside in ["notes.md", "outputs/data.json", "attachments/a.png"] {
            assert_eq!(edit_decision(&rendered, inside), "allow", "{inside}");
        }
        for inner in [
            "courses/A/Course/Files/a.pdf",
            "courses/A/Course",
            "courses/A/Course/Recordings/2026-09-08-l1/transcript.vtt",
            "courses/A/.oculus/agents/INSTRUCTIONS.md",
            "courses/A",
            "courses/loose.pdf",
            ".oculus/canvas-session/x",
            ".oculus/derived/Receipts/order/order.md",
            ".oculus/oculus.db",
            ".oculus/oculus.db-wal",
            ".oculus/settings.json",
            ".oculus/vault.bin",
            ".oculus/.vault.bin.42.tmp",
            ".oculus/okta-sign-in.log",
            ".oculus/bin/Oculus Helper.app/Contents/MacOS/oculus-keyd",
            ".library-move/done",
            ".library-move/journal.json",
        ] {
            let path = format!("{lib}/{inner}");
            assert_eq!(edit_decision(&rendered, &path), "deny", "{inner}");
        }
    }

    /// Pins the rule shapes that work: siblings of `agents/` denied one by one,
    /// the bash map ending on an allow, and in-directory paths relative.
    #[test]
    fn the_rendered_config_denies_the_right_things() {
        let rendered = render_config(
            Path::new("/Users/x/Library/Application Support/oculus"),
            "# Working inside Oculus\n\n\"quoted\" \\ backslash",
            &OneOffPrompts {
                naming: "You name conversations.",
                lecture_end: "You find where lectures end.",
            },
            &(json!("allow"), json!({})),
        );
        let v: Value = serde_json::from_str(&rendered).expect("the template renders valid JSON");

        let edit = v["permission"]["edit"].as_object().unwrap();
        assert_eq!(
            edit["*"], "allow",
            "the root stays allowed; the siblings are named"
        );
        for sib in [
            "courses/**",
            "courses/*/Course/*",
            "courses/*/.oculus/*",
            ".oculus/canvas-session/**",
            ".oculus/oculus.db*",
            ".oculus/vault.bin*",
            ".oculus/.vault.bin.*",
        ] {
            let key = format!("/Users/x/Library/Application Support/oculus/{sib}");
            assert_eq!(edit[&key], "deny", "{sib}");
        }
        for inside in ["opencode.json", "skills/**", ".opencode/**"] {
            assert_eq!(
                edit[inside], "deny",
                "{inside} is relative, being inside the cwd"
            );
        }
        assert_eq!(v["skills"]["paths"], json!(["skills", "skills-installed"]));

        let bash: Vec<(&String, &Value)> = v["permission"]["bash"]
            .as_object()
            .unwrap()
            .iter()
            .collect();
        assert_eq!(bash.first().unwrap().1, "deny", "the default is no");
        assert_eq!(
            bash.last().unwrap().1,
            "allow",
            "or bash is removed from the tool list"
        );

        // `deny` removes the tool, so nothing waits on an answerer.
        assert_eq!(v["permission"]["question"], "deny");
        // Subagents are on, one level deep: a subagent's own session is
        // denied `task` by opencode unless its agent allows it.
        assert_eq!(v["permission"]["task"], "allow");
        assert_eq!(v["subagent_depth"], 1);
        // Parity with Claude and Codex.
        for key in ["webfetch", "websearch"] {
            assert_eq!(v["permission"][key], "allow", "{key}");
        }
        assert_eq!(
            v["permission"]["read"], "allow",
            "the library stays readable"
        );

        assert!(v["agent"][AGENT]["prompt"]
            .as_str()
            .unwrap()
            .contains("\"quoted\" \\ backslash"));
        // The one-off agents are hidden, tool-less (a trailing `*` deny is the
        // last rule for every tool) and carry their own prompt.
        for (agent, prompt) in [
            (REVISION_AGENT, crate::harness::app::revision::INSTRUCTIONS),
            (NAMING_AGENT, "You name conversations."),
            (LECTURE_END_AGENT, "You find where lectures end."),
            (WIDGET_AGENT, crate::widgets::ask::INSTRUCTIONS),
            (TRANSLATE_AGENT, crate::translate::INSTRUCTIONS),
            (
                SIDE_AGENT,
                crate::harness::tutor::side::prompt::INSTRUCTIONS,
            ),
        ] {
            assert_eq!(v["agent"][agent]["hidden"], true, "{agent}");
            assert_eq!(v["agent"][agent]["permission"]["*"], "deny", "{agent}");
            assert_eq!(v["agent"][agent]["prompt"], prompt, "{agent}");
        }
    }

    /// Skills off are denied by name in `permission.skill`; a server off is
    /// an `{"enabled": false}` stub, the schema's toggle-only form, and only
    /// for a server the student's own config has.
    #[test]
    fn switched_off_extras_render_into_the_config() {
        let off = ExtrasOff::parse(&json!({
            "skills": ["notes-kit", "oculus-studio"],
            "servers": [
                {"id": "own:notes", "sources": [{"provider": "opencode", "name": "notes"}]},
                {"id": "own:gone", "sources": [{"provider": "opencode", "name": "gone"}]},
                {"id": "own:notes-kit", "sources": [{"provider": "claude", "name": "notes-kit"}]}
            ]
        }));
        let rules = extras_rules(&off, &["notes".to_string(), "notes-kit".to_string()]);
        let rendered = render_config(
            Path::new("/lib"),
            "p",
            &OneOffPrompts {
                naming: "n",
                lecture_end: "l",
            },
            &rules,
        );
        let v: Value = serde_json::from_str(&rendered).unwrap();
        assert_eq!(
            v["permission"]["skill"],
            json!({"*": "allow", "notes-kit": "deny", "oculus-studio": "deny"})
        );
        assert_eq!(v["mcp"], json!({"notes": {"enabled": false}}));
        assert_eq!(v["skills"]["paths"], json!(["skills", "skills-installed"]));
        let plain = extras_rules(&ExtrasOff::default(), &[]);
        assert_eq!(plain, (json!("allow"), json!({})));
    }
}
