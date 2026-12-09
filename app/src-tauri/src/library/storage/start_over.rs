//! Start over: clears the library so the app can be pointed at another
//! university. The running app only signs out and leaves a marker, then
//! restarts; the next launch deletes the files before any thread or database
//! handle exists, so nothing is still writing into what is being deleted.

use std::path::{Path, PathBuf};

/// Kept: each cloud's quota and spend guard belong to the student's API
/// accounts, not to the library; the downloaded speech and voice models
/// (`models/`, gigabytes) belong to no university; and oculus-keyd's vault
/// (the cloud keys), on Windows the DPAPI key that opens it and that key's
/// lock (`platform/windows/secret_store.rs` in keyd core), socket, installed
/// helper and the lock it takes around the sign-in attempt record are its
/// install. A running keyd may hold that
/// lock: a new file at its path would let a second process take it too.
/// Sign-out has already dropped the sessions and the Okta credentials from the
/// vault. The launch moves' record stays too: it says which layout the folder
/// is in, and is what a build from before the state folder refuses on.
fn kept(data_dir: &Path) -> Vec<PathBuf> {
    use crate::library::paths::{mineru_usage_path, models_dir, voyage_usage_path};
    use keyd_core::paths;

    let vault = paths::vault(data_dir);
    let state = crate::library::paths::state_dir(data_dir);
    vec![
        state.join("master-key.dpapi"),
        state.join("master-key.dpapi.lock"),
        mineru_usage_path(data_dir),
        voyage_usage_path(data_dir),
        models_dir(data_dir),
        paths::vault_lock(&vault),
        vault,
        paths::socket(data_dir),
        paths::bin_dir(data_dir),
        paths::sign_in_lock(data_dir),
        crate::library::migrate::record_dir(data_dir),
    ]
}

/// In the state folder: a file of this name at the top would be the
/// student's. One an earlier build left at the top is moved here by the
/// launch move, which runs first.
fn start_over_marker(data_dir: &Path) -> std::path::PathBuf {
    crate::library::paths::state_dir(data_dir).join("start-over")
}

/// Empty the data dir if Start over asked for it, keeping what [`kept`]
/// names. Right after the state move in the app and the CLI
/// (`library::at_launch`). The marker goes last, so an interrupted run
/// finishes on the next launch.
pub fn finish_start_over(data_dir: &Path) {
    let marker = start_over_marker(data_dir);
    if !marker.exists() {
        return;
    }
    let mut kept = kept(data_dir);
    kept.push(marker.clone());
    if clear(data_dir, &kept) {
        std::fs::remove_file(&marker).ok();
        elog!("[oculus] start over: library cleared");
    }
}

/// Removes everything in `dir` but `kept`, descending into a directory that
/// holds a kept path. False when something could not be removed.
fn clear(dir: &Path, kept: &[PathBuf]) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return false;
    };
    let mut cleared = true;
    for entry in entries.flatten() {
        let path = entry.path();
        if kept.contains(&path) {
            continue;
        }
        let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
        if is_dir && kept.iter().any(|k| k.starts_with(&path)) {
            cleared &= clear(&path, kept);
            continue;
        }
        let removed = if is_dir {
            std::fs::remove_dir_all(&path)
        } else {
            std::fs::remove_file(&path)
        };
        if let Err(e) = removed {
            elog!(
                "[oculus] start over: could not remove {}: {e}",
                path.display()
            );
            cleared = false;
        }
    }
    cleared
}

/// Sign out everywhere and forget the university's credentials (the Okta
/// ones exist only in an internal build), then restart into
/// [`finish_start_over`]. The marker is written last: a sign-out, or a
/// forgetting of the Okta credentials, that fails leaves the library as it
/// was, not queued for deletion. The frontend
/// clears its own library-scoped storage first.
#[tauri::command]
pub async fn storage_start_over(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;

    if let Some(cancel) = app.try_state::<crate::sync::scrape::ScrapeCancel>() {
        cancel.0.store(true, std::sync::atomic::Ordering::SeqCst);
    }
    (crate::runtime::upper::upper().stop_agents)(&app);
    crate::auth::commands::end_session(&app).await?;
    #[cfg(feature = "internal-okta")]
    crate::auth::okta::clear_credentials()
        .map_err(|e| format!("Could not forget the Okta sign-in details: {e}"))?;
    let dir = crate::library::paths::data_dir();
    std::fs::write(start_over_marker(&dir), b"1").map_err(|e| e.to_string())?;
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::paths::{db_path, ensure_state_dir, state_dir};
    use crate::test_support::Scratch;

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    /// A used library in this build's layout.
    fn library(name: &str) -> Scratch {
        let dir = Scratch::new(name);
        let state = ensure_state_dir(&dir).unwrap();
        std::fs::create_dir_all(dir.join("courses/COMP30026/Course/Files")).unwrap();
        std::fs::write(dir.join("courses/COMP30026/Course/Files/a.pdf"), b"%PDF").unwrap();
        std::fs::write(db_path(&dir), b"").unwrap();
        std::fs::write(state.join("institution.json"), b"{}").unwrap();
        std::fs::write(state.join("voyage-usage.json"), b"{}").unwrap();
        std::fs::write(state.join("mineru-usage.json"), b"{}").unwrap();
        std::fs::create_dir_all(state.join("agents/memories")).unwrap();
        std::fs::write(keyd_core::paths::vault(&dir), b"sealed").unwrap();
        std::fs::write(state.join("master-key.dpapi"), b"key").unwrap();
        std::fs::write(state.join("master-key.dpapi.lock"), b"").unwrap();
        std::fs::create_dir_all(keyd_core::paths::bin_dir(&dir)).unwrap();
        std::fs::create_dir_all(keyd_core::paths::session_dir(&dir)).unwrap();
        std::fs::write(keyd_core::paths::sign_in_record(&dir), b"{}").unwrap();
        std::fs::write(keyd_core::paths::signed_out(&dir), b"").unwrap();
        std::fs::write(keyd_core::paths::sign_in_lock(&dir), b"").unwrap();
        std::fs::create_dir_all(state.join("models/whisper")).unwrap();
        std::fs::write(state.join("models/whisper/ggml-base.bin"), b"model").unwrap();
        let record = crate::library::migrate::record_dir(&dir);
        std::fs::create_dir_all(&record).unwrap();
        std::fs::write(record.join("done"), b"state").unwrap();
        std::fs::write(record.join("journal.json"), b"{\"format\": 2}").unwrap();
        dir
    }

    #[test]
    fn start_over_empties_the_library_but_keeps_cloud_usage_models_keyd_and_the_layout_record() {
        let dir = library("start-over");
        finish_start_over(&dir);
        assert!(db_path(&dir).exists(), "nothing happens without the marker");

        std::fs::write(start_over_marker(&dir), b"1").unwrap();
        finish_start_over(&dir);
        assert_eq!(names(&dir), [".library-move", ".oculus"]);
        assert_eq!(
            names(&state_dir(&dir)),
            [
                "bin",
                "canvas-session",
                "master-key.dpapi",
                "master-key.dpapi.lock",
                "mineru-usage.json",
                "models",
                "vault.bin",
                "voyage-usage.json"
            ]
        );
        assert!(state_dir(&dir)
            .join("models/whisper/ggml-base.bin")
            .exists());
        assert_eq!(
            names(&keyd_core::paths::session_dir(&dir)),
            ["sign-in.json.lock"],
            "keyd's lock stays put"
        );
        // What a build from before the state folder refuses on is still there.
        assert_eq!(
            names(&crate::library::migrate::record_dir(&dir)),
            ["done", "journal.json"]
        );
        assert!(!start_over_marker(&dir).exists());
    }

    /// At the top the name is the student's: a file called `start-over`
    /// there never empties a library that has moved.
    #[test]
    fn a_file_named_like_the_marker_at_the_top_is_not_the_marker() {
        let dir = library("start-over-top");
        std::fs::write(dir.join("start-over"), b"my notes").unwrap();
        finish_start_over(&dir);
        assert!(db_path(&dir).exists());
        assert!(dir.join("courses/COMP30026/Course/Files/a.pdf").exists());
        assert_eq!(std::fs::read(dir.join("start-over")).unwrap(), b"my notes");
    }
}
