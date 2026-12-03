//! A live check of the switches' thread config, run by hand: the test's own
//! `codex app-server`, two ephemeral threads (one plain, one with the
//! switches) and their `mcpServerStatus/list`, then `thread/unsubscribe`;
//! no turn. A thread start starts the student's servers, so everything the
//! server started is killed after. Prints counts and presence, not names.
//! `cargo test -p oculus-harness --lib switches_reach_a_real_codex_thread -- --ignored --nocapture`

use serde_json::{json, Value};

use super::{extras_config, CodexServer, CodexSpawn, CodexThreadOpts};
use crate::harness::app::extras::ExtrasOff;
use crate::harness::providers::claude::live_switches::{kill_tree, own_children};
use crate::harness::requests::PermissionMode;
use crate::harness::Provider;

fn thread(
    server: &CodexServer,
    cwd: &std::path::Path,
    extras: serde_json::Map<String, Value>,
) -> String {
    let opts = CodexThreadOpts {
        cwd: cwd.to_path_buf(),
        writes_library: false,
        model: None,
        reasoning_effort: None,
        instructions: String::new(),
        ephemeral: true,
        mode: PermissionMode::Quiet,
        library: cwd.to_path_buf(),
        extras,
    };
    let mut p = CodexServer::thread_params(&opts);
    p["ephemeral"] = json!(true);
    let r = server.request("thread/start", p).expect("thread/start");
    r.pointer("/thread/id")
        .and_then(Value::as_str)
        .unwrap()
        .to_string()
}

/// `(name, pluginId, runtimeStatus)` for each server the thread has.
fn statuses(server: &CodexServer, tid: &str) -> Vec<(String, Option<String>, String)> {
    let r = server
        .request("mcpServerStatus/list", json!({ "threadId": tid }))
        .expect("mcpServerStatus/list");
    r["data"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|s| {
            let text = |k: &str| s.get(k).and_then(Value::as_str).map(str::to_string);
            (
                text("name").unwrap_or_default(),
                text("pluginId"),
                text("runtimeStatus").unwrap_or_default(),
            )
        })
        .collect()
}

fn loaded(server: &CodexServer) -> Vec<String> {
    let r = server
        .request("thread/loaded/list", json!({}))
        .unwrap_or(Value::Null);
    r["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| {
            t.as_str()
                .map(str::to_string)
                .or_else(|| t.get("id")?.as_str().map(str::to_string))
        })
        .collect()
}

#[test]
#[ignore]
fn switches_reach_a_real_codex_thread() {
    let bin = crate::harness::discover::binary(Provider::Codex).expect("codex on PATH");
    let cwd = crate::test_support::Scratch::new("codex-live-switches");
    let server = CodexServer::spawn(CodexSpawn {
        bin,
        env: crate::harness::discover::child_env(),
        raw_log: None,
        account_sink: None,
    })
    .unwrap();
    let pids = own_children("codex");

    let configured = crate::harness::app::extras::codex_configured_for_test();
    let plain = thread(&server, &cwd, Default::default());
    let before = statuses(&server, &plain);
    let own = before
        .iter()
        .find(|(n, p, st)| p.is_none() && st != "disabled" && configured.servers.contains(n))
        .map(|(n, ..)| n.clone())
        .expect("an own server that is on");
    let plugin = before
        .iter()
        .find_map(|(_, p, _)| p.clone())
        .expect("a plugin that brings a server");
    let off = ExtrasOff::parse(&json!({
        "skills": ["any-skill-name"],
        "plugins": [{"name": "p", "ids": [{"provider": "codex", "id": plugin}]}],
        "servers": [{"id": "own:s", "sources": [{"provider": "codex", "name": own}]}]
    }));
    let switched = thread(&server, &cwd, extras_config(&off, &configured));
    let after = statuses(&server, &switched);
    let summary = |rows: &[(String, Option<String>, String)]| {
        let own_status = rows
            .iter()
            .find(|(n, ..)| *n == own)
            .map(|(.., st)| st.clone());
        let plugin_servers = rows
            .iter()
            .filter(|(_, p, _)| p.as_deref() == Some(plugin.as_str()))
            .count();
        (rows.len(), own_status, plugin_servers)
    };
    let loaded_before = loaded(&server).contains(&switched);
    let unsubscribed = server
        .request("thread/unsubscribe", json!({ "threadId": switched }))
        .map(|r| r["status"].clone());
    // How long the server keeps an unsubscribed thread loaded.
    let started = std::time::Instant::now();
    let mut loaded_after = true;
    while started.elapsed() < std::time::Duration::from_secs(150) {
        loaded_after = loaded(&server).contains(&switched);
        if !loaded_after {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
    let unloaded_in = started.elapsed();
    for pid in pids {
        kill_tree(pid);
    }
    server.kill();
    elog!(
        "plain thread: (servers, own server status, plugin's servers) {:?}",
        summary(&before)
    );
    elog!("switched thread: {:?}", summary(&after));
    elog!(
        "unsubscribe: {unsubscribed:?}; loaded before {loaded_before}, after {loaded_after} ({unloaded_in:?})"
    );
    assert_eq!(summary(&after).2, 0, "the plugin's server is gone");
    assert_ne!(summary(&after).1.as_deref(), Some("connected"));
}
