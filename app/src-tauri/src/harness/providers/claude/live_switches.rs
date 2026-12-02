//! A live check of the switches' `--settings` keys, run by hand: an inert
//! `claude -p` with no `--strict-mcp-config` (so `deniedMcpServers` has
//! servers to deny, and the student's other servers start), answering
//! control requests only, then killed with everything it started. Prints
//! counts and whether each chosen name is present, never the names.
//! `cargo test -p oculus-harness --lib switches_hide_them_from_a_real_claude -- --ignored --nocapture`

use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::settings::extras_settings;
use crate::harness::app::extras::ExtrasOff;
use crate::harness::child::ChildProc;
use crate::harness::Provider;

struct Lists {
    skills: Vec<String>,
    user_skills: Vec<String>,
    plugins: Vec<String>,
    servers: Vec<(String, String)>,
}

/// Kill `root` and every process under it.
pub(in crate::harness) fn kill_tree(root: u32) {
    let out = std::process::Command::new("ps")
        .args(["-axo", "pid=,ppid="])
        .output()
        .unwrap();
    let rows: Vec<(u32, u32)> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| {
            let mut p = l.split_whitespace();
            Some((p.next()?.parse().ok()?, p.next()?.parse().ok()?))
        })
        .collect();
    let mut tree = vec![root];
    let mut i = 0;
    while i < tree.len() {
        let parent = tree[i];
        tree.extend(rows.iter().filter(|(_, pp)| *pp == parent).map(|(p, _)| *p));
        i += 1;
    }
    for pid in tree.iter().rev() {
        unsafe {
            libc::kill(*pid as i32, libc::SIGKILL);
        }
    }
}

/// The test's own children whose program ends with `program`, by pid.
pub(in crate::harness) fn own_children(program: &str) -> Vec<u32> {
    let out = std::process::Command::new("ps")
        .args(["-axo", "pid=,ppid=,comm="])
        .output()
        .unwrap();
    let me = std::process::id();
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| {
            let mut p = l.split_whitespace();
            let pid: u32 = p.next()?.parse().ok()?;
            let ppid: u32 = p.next()?.parse().ok()?;
            let comm = p.collect::<Vec<_>>().join(" ");
            (ppid == me && comm.ends_with(program)).then_some(pid)
        })
        .collect()
}

fn lists(settings: &Value, cwd: &std::path::Path) -> Lists {
    let bin = crate::harness::discover::binary(Provider::Claude).unwrap();
    let mut cmd = crate::runtime::platform::cli_command(&bin).unwrap();
    cmd.arg("-p")
        .args(["--input-format", "stream-json"])
        .args(["--output-format", "stream-json"])
        .arg("--verbose")
        .arg("--no-session-persistence")
        .args(["--settings", &settings.to_string()])
        .current_dir(cwd)
        .env_clear()
        .envs(crate::harness::discover::child_env())
        .env("CLAUDE_CODE_ENTRYPOINT", "cli");
    let (proc, stdout) = ChildProc::spawn("claude", &mut cmd, true).unwrap();
    let pids = own_children("claude");
    let (tx, rx) = mpsc::channel::<(String, Value)>();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if let Some(id) = v.pointer("/response/request_id").and_then(Value::as_str) {
                let _ = tx.send((id.to_string(), v.clone()));
            }
        }
    });
    let mut answers: HashMap<String, Value> = HashMap::new();
    let end = Instant::now() + Duration::from_secs(60);
    for (id, subtype) in [
        ("i", "initialize"),
        ("d", "get_skills_dialog"),
        ("p", "reload_plugins"),
        ("m", "mcp_status"),
    ] {
        proc.write_line(
            &json!({"type": "control_request", "request_id": id, "request": {"subtype": subtype}}),
        )
        .unwrap();
        while !answers.contains_key(id) {
            let left = end.saturating_duration_since(Instant::now());
            let (got, v) = rx.recv_timeout(left).expect("claude answered in time");
            answers.insert(got, v);
        }
    }
    for pid in pids {
        kill_tree(pid);
    }
    proc.kill();
    let at = |id: &str, path: &str| answers[id].pointer(path).cloned().unwrap_or(Value::Null);
    let rows = |v: Value| v.as_array().cloned().unwrap_or_default();
    let dialog = rows(at("d", "/response/response/skills"));
    let name = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    Lists {
        skills: dialog
            .iter()
            .filter(|s| name(s, "state") != "off")
            .map(|s| name(s, "name"))
            .collect(),
        user_skills: dialog
            .iter()
            .filter(|s| name(s, "source") == "user" && name(s, "state") != "off")
            .map(|s| name(s, "name"))
            .collect(),
        plugins: rows(at("p", "/response/response/plugins"))
            .iter()
            .map(|p| name(p, "source"))
            .filter(|s| !s.ends_with("@builtin"))
            .collect(),
        servers: rows(at("m", "/response/response/mcpServers"))
            .iter()
            .map(|s| (name(s, "name"), name(s, "scope")))
            .collect(),
    }
}

#[test]
#[ignore]
fn switches_hide_them_from_a_real_claude() {
    let cwd = crate::test_support::Scratch::new("claude-live-switches");
    let hooks_off = json!({ "disableAllHooks": true });
    let before = lists(&hooks_off, &cwd);
    let skill = before
        .user_skills
        .first()
        .expect("a personal skill")
        .clone();
    let plugin = before.plugins.first().expect("a plugin").clone();
    let server = before
        .servers
        .iter()
        .find(|(_, scope)| scope == "user")
        .map(|(n, _)| n.clone())
        .expect("a user-scope server");
    let off = ExtrasOff::parse(&json!({
        "skills": [skill],
        "plugins": [{"name": "p", "ids": [{"provider": "claude", "id": plugin}]}],
        "servers": [{"id": "own:s", "sources": [{"provider": "claude", "name": server}]}]
    }));
    let mut settings = hooks_off.as_object().unwrap().clone();
    settings.extend(extras_settings(&off));
    let after = lists(&Value::Object(settings), &cwd);
    let plugin_name = plugin.split('@').next().unwrap();
    let plugin_skills = |l: &Lists| {
        l.skills
            .iter()
            .filter(|s| s.starts_with(&format!("{plugin_name}:")))
            .count()
    };
    let has = |l: &Lists| {
        (
            l.skills.contains(&skill),
            l.plugins.contains(&plugin),
            l.servers.iter().any(|(n, _)| *n == server),
        )
    };
    elog!(
        "without the row: {} skills ({} of the plugin), {} plugins, {} servers; skill/plugin/server present {:?}",
        before.skills.len(),
        plugin_skills(&before),
        before.plugins.len(),
        before.servers.len(),
        has(&before)
    );
    elog!(
        "with the row:    {} skills ({} of the plugin), {} plugins, {} servers; skill/plugin/server present {:?}",
        after.skills.len(),
        plugin_skills(&after),
        after.plugins.len(),
        after.servers.len(),
        has(&after)
    );
    assert_eq!(has(&before), (true, true, true));
    assert_eq!(has(&after), (false, false, false));
    assert_eq!(plugin_skills(&after), 0);
}
