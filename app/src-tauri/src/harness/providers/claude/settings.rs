//! The inline `--settings` document that contains a Claude thread.

use std::path::{Path, PathBuf};

use crate::harness::app::extras::ExtrasOff;
use crate::harness::protected::{
    library_dirs, state_file_globs, subject_dir_globs, subject_dirs, subjects_dir,
    workspace_dir_rels,
};
use crate::harness::Provider;
use crate::library::layout;

/// What the sandbox is built from, kept by a live thread to grant a new
/// top-level entry (`grants.rs`). `hosts` (`host:port`) are the network
/// destinations a sandboxed command may reach: the TTS server's, or none.
/// `unsandboxed` lets a command ask to run outside the sandbox
/// (`session::unsandboxed_commands`).
#[derive(Clone)]
pub(super) struct SandboxOpts {
    pub library: PathBuf,
    pub cwd: PathBuf,
    pub hosts: Vec<String>,
    pub unsandboxed: bool,
}

/// The inline `--settings` document; docs/harness.md explains each part.
/// `//` prefixes an absolute path in the CLI's rule syntax. The state
/// folder's files are denied by one-segment pattern and its folders by name,
/// never the folder whole: that would also deny `agents/`, `studio/` and the
/// database inside it.
/// The subjects' folder is writable but for each subject's `Course/` and
/// `.oculus/`: denied by glob (`*` is one segment, so a subject synced
/// mid-thread is covered), and by name for each subject on disk now, which
/// makes the sandbox refuse moving that subject's folder too. The library is
/// read through a `Read` allow, not `--add-dir`, which would open its writes.
/// `top` is the launch's one read of the student's own entries at the top
/// (`grants::top_level`), shared with `--add-dir` and the live grants. `off`
/// is what Settings switched off ([`extras_settings`]), for a chat only.
#[allow(clippy::too_many_arguments)]
pub(super) fn settings_document(
    library: &Path,
    cwd: &Path,
    oculus: Option<&Path>,
    hosts: &[String],
    unsandboxed: bool,
    thinking_summaries: bool,
    top: &[PathBuf],
    off: Option<&ExtrasOff>,
) -> String {
    let root = library.display().to_string();
    let abs = root.trim_start_matches('/');
    // Never `oculus.db*`: the CLI merges `Edit(...)` denies into the
    // sandbox's `denyWrite`, which would cancel `allowWrite` below.
    let named = layout::subjects_on_disk(library)
        .into_iter()
        .flat_map(|code| {
            subject_dirs()
                .into_iter()
                .map(move |d| layout::in_course(&code, d))
        });
    let mut deny: Vec<String> = library_dirs()
        .iter()
        .map(|d| format!("{d}/**"))
        .chain(
            subject_dir_globs()
                .into_iter()
                .flat_map(|g| [g.clone(), format!("{g}/**")]),
        )
        .chain(named)
        .chain(state_file_globs())
        .chain(workspace_dir_rels().into_iter().map(|d| format!("{d}/**")))
        .map(|p| format!("Edit(//{abs}/{p})"))
        .collect();
    // The database is OS-writable, so the CLI must stay the only door to it.
    deny.push("Bash(sqlite3:*)".to_string());

    // `autoAllowBashIfSandboxed` misses commands its analyser cannot vouch
    // for (multi-line, loops), and the resulting denial sticks for the session.
    let mut allow = vec!["Bash(oculus:*)".to_string()];
    // The rule matches the command name, so the full path needs its own.
    if let Some(cli) = oculus {
        allow.push(format!("Bash({}:*)", cli.display()));
    }
    allow.push(format!("Read(//{abs}/**)"));

    let opts = SandboxOpts {
        library: library.to_path_buf(),
        cwd: cwd.to_path_buf(),
        hosts: hosts.to_vec(),
        unsandboxed,
    };
    let mut settings = serde_json::json!({
        "permissions": { "allow": allow, "deny": deny },
        "sandbox": sandbox_json(&opts, top),
        "autoMemoryEnabled": false,
    });
    if thinking_summaries {
        settings["showThinkingSummaries"] = true.into();
    }
    if let (Some(off), Some(doc)) = (off, settings.as_object_mut()) {
        doc.extend(extras_settings(off));
    }
    settings.to_string()
}

/// What Settings switched off, as the `--settings` keys stage 0 measured on
/// CLI 2.1.332: `skillOverrides` hides a personal, project or synced skill
/// (not a plugin's: the plugin is the switch), `enabledPlugins` drops a
/// plugin with its skills, hooks and server, and `deniedMcpServers` keeps a
/// server from starting. The student's own settings files are untouched.
pub(super) fn extras_settings(off: &ExtrasOff) -> serde_json::Map<String, serde_json::Value> {
    use serde_json::{json, Map};
    let mut out = Map::new();
    if !off.skills.is_empty() {
        let overrides: Map<_, _> = off
            .skills
            .iter()
            .map(|s| (s.clone(), json!("off")))
            .collect();
        out.insert("skillOverrides".into(), overrides.into());
    }
    let plugins: Map<_, _> = off
        .plugin_ids(Provider::Claude)
        .map(|id| (id.to_string(), json!(false)))
        .collect();
    if !plugins.is_empty() {
        out.insert("enabledPlugins".into(), plugins.into());
    }
    let denied: Vec<_> = off
        .server_names(Provider::Claude)
        .map(|name| json!({ "serverName": name }))
        .collect();
    if !denied.is_empty() {
        out.insert("deniedMcpServers".into(), denied.into());
    }
    out
}

/// The `sandbox` settings, with `top` (the student's own entries at the
/// data dir's top) writable. The cwd (the agents' workspace), the
/// database's three files (`paths::db_write_paths`), `studio/`
/// (`paths::agent_write_dirs`) and the subjects' folder are writable too;
/// the data dir itself never is, since it holds `.oculus/`.
pub(super) fn sandbox_json(opts: &SandboxOpts, top: &[PathBuf]) -> serde_json::Value {
    let library = opts.library.as_path();
    let write: Vec<String> = std::iter::once(opts.cwd.clone())
        .chain(crate::library::paths::db_write_paths(library))
        .chain(crate::library::paths::agent_write_dirs(library))
        .chain([subjects_dir(library)])
        .chain(top.iter().cloned())
        .map(|p| p.display().to_string())
        .collect();
    // `oculus` reaches its keys only through keyd's socket; without this the
    // sandbox refuses the connect (EPERM).
    let keyd = crate::library::paths::keyd_socket_path(library)
        .display()
        .to_string();
    let mut network = serde_json::json!({ "allowLocalBinding": true, "allowUnixSockets": [keyd] });
    if !opts.hosts.is_empty() {
        network["allowedDomains"] = serde_json::json!(opts.hosts);
    }
    serde_json::json!({
        "enabled": true,
        "failIfUnavailable": false,
        "autoAllowBashIfSandboxed": true,
        "allowUnsandboxedCommands": opts.unsandboxed,
        "network": network,
        "filesystem": { "allowWrite": write },
    })
}

/// `settings_document` over the top level as the disk holds it.
#[cfg(test)]
pub(super) fn settings_json(
    library: &Path,
    cwd: &Path,
    oculus: Option<&Path>,
    hosts: &[String],
    unsandboxed: bool,
    thinking_summaries: bool,
) -> String {
    let top = super::grants::top_level(library);
    settings_document(
        library,
        cwd,
        oculus,
        hosts,
        unsandboxed,
        thinking_summaries,
        &top,
        None,
    )
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn tool_less_settings_do_not_request_thinking_summaries() {
        let library = Path::new("/scratch/library");
        let settings: serde_json::Value = serde_json::from_str(&settings_json(
            library,
            &crate::agents::agents_dir(library),
            None,
            &[],
            false,
            false,
        ))
        .unwrap();
        assert!(settings.get("showThinkingSummaries").is_none());
    }

    #[test]
    fn the_settings_document_opens_the_database_studio_and_the_own_zone_and_nothing_else() {
        let library = Path::new("/Users/x/Library/Application Support/com.tchan.oculus");
        let cwd = crate::agents::agents_dir(library);
        let v: serde_json::Value =
            serde_json::from_str(&settings_json(library, &cwd, None, &[], false, true))
                .expect("valid settings JSON");

        let write = v.pointer("/sandbox/filesystem/allowWrite").unwrap();
        assert_eq!(
            write,
            &serde_json::json!([
                "/Users/x/Library/Application Support/com.tchan.oculus/.oculus/agents",
                "/Users/x/Library/Application Support/com.tchan.oculus/.oculus/oculus.db",
                "/Users/x/Library/Application Support/com.tchan.oculus/.oculus/oculus.db-wal",
                "/Users/x/Library/Application Support/com.tchan.oculus/.oculus/oculus.db-shm",
                "/Users/x/Library/Application Support/com.tchan.oculus/.oculus/studio",
                "/Users/x/Library/Application Support/com.tchan.oculus/courses",
            ]),
            "the cwd, the database's three files, studio/ and the subjects (less Course/ and \
             .oculus/) — nothing else in the library"
        );
        assert!(
            v.pointer("/sandbox/network/allowedDomains").is_none(),
            "no TTS server, no network host"
        );
        assert_eq!(v["sandbox"]["enabled"], true);
        assert_eq!(v["autoMemoryEnabled"], false);
        assert_eq!(v["showThinkingSummaries"], true);
        assert_eq!(
            v.pointer("/sandbox/network/allowUnixSockets").unwrap(),
            &serde_json::json!([
                "/Users/x/Library/Application Support/com.tchan.oculus/.oculus/keyd.sock"
            ]),
            "keyd's socket, and no other"
        );
        assert_eq!(
            v.pointer("/sandbox/network/allowUnixSockets/0").unwrap(),
            keyd_core::paths::socket(library).to_str().unwrap(),
            "the path keyd's endpoint is bound at, not a copy of it"
        );
        assert!(
            v.pointer("/sandbox/network/allowAllUnixSockets").is_none(),
            "one socket is granted, not all of them"
        );

        let deny: Vec<&str> = v
            .pointer("/permissions/deny")
            .and_then(|d| d.as_array())
            .unwrap()
            .iter()
            .filter_map(|r| r.as_str())
            .collect();
        for rule in [
            "Edit(//Users/x/Library/Application Support/com.tchan.oculus/courses/*/Course)",
            "Edit(//Users/x/Library/Application Support/com.tchan.oculus/courses/*/Course/**)",
            "Edit(//Users/x/Library/Application Support/com.tchan.oculus/courses/*/.oculus)",
            "Edit(//Users/x/Library/Application Support/com.tchan.oculus/courses/*/.oculus/**)",
            "Edit(//Users/x/Library/Application Support/com.tchan.oculus/.oculus/agents/skills/**)",
            "Edit(//Users/x/Library/Application Support/com.tchan.oculus/.oculus/agents/.claude/**)",
            "Edit(//Users/x/Library/Application Support/com.tchan.oculus/.oculus/*.cookie)",
            "Edit(//Users/x/Library/Application Support/com.tchan.oculus/.oculus/canvas-session/**)",
            "Edit(//Users/x/Library/Application Support/com.tchan.oculus/.oculus/bin/**)",
            "Edit(//Users/x/Library/Application Support/com.tchan.oculus/.oculus/derived/**)",
            "Edit(//Users/x/Library/Application Support/com.tchan.oculus/.library-move/**)",
            "Edit(//Users/x/Library/Application Support/com.tchan.oculus/.oculus/vault.bin*)",
            "Edit(//Users/x/Library/Application Support/com.tchan.oculus/.oculus/.vault.bin.*)",
            "Bash(sqlite3:*)",
        ] {
            assert!(deny.contains(&rule), "missing {rule} in {deny:?}");
        }
        let writable = v
            .pointer("/sandbox/filesystem/allowWrite")
            .unwrap()
            .to_string();
        assert!(
            !writable.contains("vault"),
            "the vault is never writable: {writable}"
        );

        // An `Edit(...)` deny merges into `denyWrite` and cancels `allowWrite`.
        assert!(
            !deny.iter().any(|r| r.contains("oculus.db")),
            "oculus.db must stay out of deny — it cancels allowWrite: {deny:?}"
        );
        // So the state folder is never denied whole, and no pattern in it
        // crosses a segment: either would cover the database, the cwd and
        // studio/, which sit inside it.
        let state = "Edit(//Users/x/Library/Application Support/com.tchan.oculus/.oculus";
        for rule in deny.iter().filter(|r| r.starts_with(state)) {
            let inside = &rule[state.len()..rule.len() - 1];
            assert!(
                inside.starts_with("/canvas-session/")
                    || inside.starts_with("/bin/")
                    || inside.starts_with("/derived/")
                    || inside.starts_with("/agents/")
                    || (inside.starts_with('/') && !inside[1..].contains(['/'])),
                "{rule} reaches too far into the state folder"
            );
            for written in write.as_array().unwrap() {
                let written = written.as_str().unwrap();
                assert!(
                    !crate::harness::protected::glob_covers(
                        &rule["Edit(/".len()..rule.len() - 1],
                        written
                    ),
                    "{rule} cancels the grant on {written}"
                );
            }
        }
        assert!(deny.iter().any(|r| r.starts_with(state)));

        let allow: Vec<&str> = v
            .pointer("/permissions/allow")
            .and_then(|a| a.as_array())
            .unwrap()
            .iter()
            .filter_map(|r| r.as_str())
            .collect();
        assert_eq!(
            allow,
            [
                "Bash(oculus:*)",
                "Read(//Users/x/Library/Application Support/com.tchan.oculus/**)"
            ],
            "the board's door by name, and reads of the library"
        );

        let v2: serde_json::Value = serde_json::from_str(&settings_json(
            library,
            &cwd,
            Some(Path::new("/opt/oculus/bin/oculus")),
            &[],
            false,
            true,
        ))
        .expect("valid settings JSON");
        let allow2: Vec<&str> = v2
            .pointer("/permissions/allow")
            .and_then(|a| a.as_array())
            .unwrap()
            .iter()
            .filter_map(|r| r.as_str())
            .collect();
        assert_eq!(
            allow2,
            [
                "Bash(oculus:*)",
                "Bash(/opt/oculus/bin/oculus:*)",
                "Read(//Users/x/Library/Application Support/com.tchan.oculus/**)"
            ]
        );
    }

    /// Every `agent_write_dirs` folder is writable, and no `Edit` deny (which
    /// the CLI merges into `denyWrite`) covers a file a video is made of.
    #[test]
    fn studio_is_writable_and_no_deny_covers_it() {
        let library = Path::new("/Users/x/Library/Application Support/com.tchan.oculus");
        let v: serde_json::Value = serde_json::from_str(&settings_json(
            library,
            &crate::agents::agents_dir(library),
            None,
            &[],
            false,
            true,
        ))
        .unwrap();
        let write = v.pointer("/sandbox/filesystem/allowWrite").unwrap();
        for dir in crate::library::paths::agent_write_dirs(library) {
            let dir = dir.to_str().unwrap();
            assert!(
                write.as_array().unwrap().iter().any(|w| w == dir),
                "{dir} in {write}"
            );
            for file in [
                "videos/a/video.json",
                "videos/a/script.md",
                "library/components/Steps.tsx",
                "subjects/S/themes/warm.json",
                "library/.history/Steps.1.tsx",
            ] {
                let path = format!("{dir}/{file}");
                for rule in v
                    .pointer("/permissions/deny")
                    .and_then(|d| d.as_array())
                    .unwrap()
                    .iter()
                    .filter_map(|r| r.as_str())
                    .filter_map(|r| r.strip_prefix("Edit(/").and_then(|r| r.strip_suffix(')')))
                {
                    assert!(
                        !crate::harness::protected::glob_covers(rule, &path),
                        "Edit deny {rule} covers {path}"
                    );
                }
            }
        }
    }

    /// Every subject's own files are writable and no deny covers one; its
    /// `Course/` and `.oculus/` are denied by glob, and by name for each
    /// subject on disk.
    #[test]
    fn the_own_zone_is_writable_and_course_and_oculus_are_denied_in_every_subject() {
        let library = crate::test_support::Scratch::new("claude-own-zone");
        for code in ["MAST10006_2026_SM1", "COMP30026_2026_SM2"] {
            std::fs::create_dir_all(library.join("courses").join(code).join("Course")).unwrap();
        }
        for dir in ["Receipts", ".oculus/agents", ".library-move"] {
            std::fs::create_dir_all(library.join(dir)).unwrap();
        }
        std::fs::write(library.join("timetable.png"), "png").unwrap();
        let v: serde_json::Value = serde_json::from_str(&settings_json(
            &library,
            &crate::agents::agents_dir(&library),
            None,
            &[],
            false,
            true,
        ))
        .unwrap();
        let root = library.display().to_string();
        let write = v.pointer("/sandbox/filesystem/allowWrite").unwrap();
        let granted = |path: String| write.as_array().unwrap().iter().any(|w| *w == path);
        // The student's own entries at the top, one by one; never the data
        // dir itself, `courses/`'s top or a dot-name there.
        for path in ["courses", "Receipts", "timetable.png"] {
            assert!(granted(format!("{root}/{path}")), "{path} in {write}");
        }
        for path in [
            "",
            "/.library-move",
            "/.oculus",
            "/courses/MAST10006_2026_SM1",
        ] {
            assert!(!granted(format!("{root}{path}")), "{path} in {write}");
        }
        let deny: Vec<&str> = v
            .pointer("/permissions/deny")
            .and_then(|d| d.as_array())
            .unwrap()
            .iter()
            .filter_map(|r| r.as_str())
            .filter_map(|r| r.strip_prefix("Edit(/").and_then(|r| r.strip_suffix(')')))
            .collect();
        for code in ["MAST10006_2026_SM1", "COMP30026_2026_SM2"] {
            for name in ["Course", ".oculus"] {
                let named = format!("{root}/courses/{code}/{name}");
                assert!(deny.contains(&named.as_str()), "{named} in {deny:?}");
            }
        }
        let covered = |path: &str| {
            deny.iter()
                .any(|rule| crate::harness::protected::glob_covers(rule, path))
        };
        for inner in [
            "Course/Files/a.pdf",
            "Course/Recordings/2026-09-08-l1/transcript.vtt",
            "Course",
            ".oculus/agents/INSTRUCTIONS.md",
        ] {
            let path = format!("{root}/courses/NEW_SUBJECT/{inner}");
            assert!(covered(&path), "{path} is denied, even in a new subject");
        }
        for inner in [
            "notes.md",
            "Exam prep/summary.md",
            "data.json",
            "Exam prep/Course notes.md",
        ] {
            let path = format!("{root}/courses/MAST10006_2026_SM1/{inner}");
            assert!(!covered(&path), "{path} is writable");
        }
        for top in [
            "Receipts/march.pdf",
            "timetable.png",
            "notes.json",
            "New/a.md",
        ] {
            let path = format!("{root}/{top}");
            assert!(!covered(&path), "{path} is writable");
        }
        for app in [
            ".library-move/done",
            ".library-move/journal.json",
            ".oculus/bin/x",
        ] {
            let path = format!("{root}/{app}");
            assert!(covered(&path), "{path} is denied");
        }
    }

    /// Only a chat in Ask lets a command ask to leave the sandbox; Auto, Don't
    /// ask and a one-off turn keep every command inside it.
    #[test]
    fn only_ask_lets_a_command_ask_to_leave_the_sandbox() {
        use super::super::session::unsandboxed_commands;
        use crate::harness::requests::PermissionMode;
        let library = Path::new("/l");
        let unsandboxed = |one_off, mode| {
            let flag = unsandboxed_commands(one_off, mode);
            let v: serde_json::Value = serde_json::from_str(&settings_json(
                library,
                &crate::agents::agents_dir(library),
                None,
                &[],
                flag,
                !one_off,
            ))
            .unwrap();
            v["sandbox"]["allowUnsandboxedCommands"].as_bool().unwrap()
        };
        assert!(unsandboxed(false, PermissionMode::Ask));
        assert!(!unsandboxed(false, PermissionMode::Auto));
        assert!(!unsandboxed(false, PermissionMode::Quiet));
        for mode in [
            PermissionMode::Ask,
            PermissionMode::Auto,
            PermissionMode::Quiet,
        ] {
            assert!(!unsandboxed(true, mode), "a one-off turn under {mode:?}");
        }
    }

    /// The TTS host goes in as `allowedDomains`, exactly as given.
    #[test]
    fn the_tts_host_is_the_only_network_domain() {
        let library = Path::new("/l");
        let v: serde_json::Value = serde_json::from_str(&settings_json(
            library,
            &crate::agents::agents_dir(library),
            None,
            &["127.0.0.1:8880".to_owned()],
            false,
            true,
        ))
        .unwrap();
        assert_eq!(
            v.pointer("/sandbox/network/allowedDomains").unwrap(),
            &serde_json::json!(["127.0.0.1:8880"])
        );
    }

    /// The sandbox grant follows the library the thread runs over, and no
    /// `Edit` deny (merged into `denyWrite`) covers the socket it grants.
    #[test]
    fn the_socket_grant_follows_the_library_and_no_deny_covers_it() {
        for lib in [
            "/Users/x/Library/Application Support/com.tchan.oculus",
            "/d",
        ] {
            let library = Path::new(lib);
            let v: serde_json::Value = serde_json::from_str(&settings_json(
                library,
                &crate::agents::agents_dir(library),
                None,
                &[],
                false,
                true,
            ))
            .unwrap();
            let socket = keyd_core::paths::socket(library);
            assert_eq!(
                v.pointer("/sandbox/network/allowUnixSockets").unwrap(),
                &serde_json::json!([socket.to_str().unwrap()])
            );
            for rule in v
                .pointer("/permissions/deny")
                .and_then(|d| d.as_array())
                .unwrap()
                .iter()
                .filter_map(|r| r.as_str())
                .filter_map(|r| r.strip_prefix("Edit(/").and_then(|r| r.strip_suffix(')')))
            {
                assert!(
                    !crate::harness::protected::glob_covers(rule, socket.to_str().unwrap()),
                    "Edit deny {rule} covers {socket:?}"
                );
            }
        }
    }

    /// What Settings switched off rides the chat's `--settings` in the keys
    /// stage 0 measured on CLI 2.1.332, beside the containment.
    #[test]
    fn switched_off_extras_ride_the_settings_document() {
        let off = ExtrasOff::parse(&serde_json::json!({
            "skills": ["notes-kit", "anthropic-skills:deep-research"],
            "plugins": [{"name": "vercel", "ids": [
                {"provider": "claude", "id": "vercel@claude-plugins-official"},
                {"provider": "codex", "id": "vercel@openai-curated"}
            ]}],
            "servers": [
                {"id": "own:notes-kit", "sources": [{"provider": "claude", "name": "notes-kit"}, {"provider": "codex", "name": "notes-kit"}]},
                {"id": "account:Notion", "sources": [{"provider": "claude", "name": "claude.ai Notion"}]}
            ]
        }));
        let doc = |off: Option<&ExtrasOff>| -> serde_json::Value {
            let lib = Path::new("/lib");
            serde_json::from_str(&settings_document(
                lib,
                &lib.join(".oculus/agents"),
                None,
                &[],
                false,
                true,
                &[],
                off,
            ))
            .unwrap()
        };
        let with = doc(Some(&off));
        assert_eq!(
            with["skillOverrides"],
            serde_json::json!({"anthropic-skills:deep-research": "off", "notes-kit": "off"})
        );
        assert_eq!(
            with["enabledPlugins"],
            serde_json::json!({"vercel@claude-plugins-official": false})
        );
        assert_eq!(
            with["deniedMcpServers"],
            serde_json::json!([{"serverName": "claude.ai Notion"}, {"serverName": "notes-kit"}])
        );
        assert!(with["sandbox"].is_object(), "the containment is kept");
        let without = doc(None);
        for key in ["skillOverrides", "enabledPlugins", "deniedMcpServers"] {
            assert!(without.get(key).is_none(), "{key}");
            assert!(doc(Some(&ExtrasOff::default())).get(key).is_none(), "{key}");
        }
    }
}
