use super::{default_app_in, target, DefaultApp};
use crate::agents::{agents_dir, agents_rel, MEMORIES_DIR, OUTPUTS_DIR};
use crate::test_support::{write_creating, Scratch};

/// A data dir with a subject file, an agent's output, the vault and a memory.
fn data(name: &str) -> Scratch {
    let dir = Scratch::new(&format!("open-outside-{name}"));
    write_creating(dir.join("courses/X/Notes/deck.key"), "key");
    write_creating(
        dir.join(format!("{}/{OUTPUTS_DIR}/a.zip", agents_rel())),
        "zip",
    );
    write_creating(
        dir.join(crate::library::paths::state_rel("vault.bin")),
        "secret",
    );
    write_creating(agents_dir(&dir).join(MEMORIES_DIR).join("m.md"), "memory");
    dir
}

#[test]
fn both_commands_take_only_what_file_view_takes() {
    let dir = data("guard");
    let output = format!("{}/{OUTPUTS_DIR}/a.zip", agents_rel());
    for rel in ["courses/X/Notes/deck.key", output.as_str()] {
        assert!(target(&dir, rel).is_ok(), "{rel}");
        assert!(default_app_in(&dir, rel).is_ok(), "{rel}");
    }
    let memory = format!("{}/{MEMORIES_DIR}/m.md", agents_rel());
    let refused = [
        ".oculus/vault.bin",
        memory.as_str(),
        "../deck.key",
        "courses/../../deck.key",
        "/etc/hosts",
    ];
    for rel in refused {
        assert_eq!(
            target(&dir, rel),
            Err("outside-library".to_string()),
            "{rel}"
        );
        assert_eq!(
            default_app_in(&dir, rel),
            Err("outside-library".to_string()),
            "{rel}"
        );
    }
    for rel in ["courses/X/Notes/gone.key", "courses/X/Notes"] {
        assert_eq!(target(&dir, rel), Err("not-found".to_string()), "{rel}");
        assert_eq!(
            default_app_in(&dir, rel),
            Err("not-found".to_string()),
            "{rel}"
        );
    }
}

/// What the viewers wrote into the view cache opens in the app, never in
/// another one.
#[test]
fn a_view_cache_file_never_leaves_the_app() {
    let dir = data("cache");
    let rel = format!(
        "{}/archives/k/main.py",
        crate::library::paths::view_cache_rel()
    );
    write_creating(dir.join(&rel), "print()");
    assert!(crate::library::files::view::resolve(&dir, &rel).is_ok());
    assert_eq!(target(&dir, &rel), Err("outside-library".to_string()));
    assert_eq!(
        default_app_in(&dir, &rel),
        Err("outside-library".to_string())
    );
}

#[test]
#[cfg(unix)]
fn a_link_out_of_the_outputs_is_refused() {
    let dir = data("links");
    let outputs = agents_dir(&dir).join(OUTPUTS_DIR);
    std::os::unix::fs::symlink(dir.join(".oculus/vault.bin"), outputs.join("v.zip")).unwrap();
    let rel = format!("{}/{OUTPUTS_DIR}/v.zip", agents_rel());
    assert_eq!(target(&dir, &rel), Err("outside-library".to_string()));
}

#[test]
fn the_app_serialises_as_the_frontend_reads_it() {
    let app = DefaultApp {
        name: "Keynote".into(),
    };
    assert_eq!(
        serde_json::to_value(Some(app)).unwrap(),
        serde_json::json!({ "name": "Keynote" })
    );
    assert_eq!(
        serde_json::to_value(None::<DefaultApp>).unwrap(),
        serde_json::Value::Null
    );
}

/// Every Mac opens a `.txt` in something (TextEdit unless the user chose
/// another); which app depends on the machine, so only its presence is checked.
#[test]
#[cfg(target_os = "macos")]
fn a_text_file_has_an_app_on_macos() {
    let dir = Scratch::new("open-outside-txt");
    write_creating(dir.join("notes.txt"), "hello");
    let app = default_app_in(&dir, "notes.txt").unwrap();
    assert!(app.is_some_and(|a| !a.name.is_empty()));
}

/// Prints what this Mac answers for a few kinds; run by hand with
/// `--ignored --nocapture`, since the answers are the machine's.
#[test]
#[ignore]
#[cfg(target_os = "macos")]
fn print_this_machines_apps() {
    let dir = Scratch::new("open-outside-print");
    for name in ["a.txt", "a.key", "a.zip", "a.psd", "a.qqqzz"] {
        write_creating(dir.join(name), "x");
        println!("{name}: {:?}", default_app_in(&dir, name).unwrap());
    }
}
