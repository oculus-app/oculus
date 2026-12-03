//! Where a fetched repository waits for its review:
//! `<state>/tmp/skill-review/<id>/`. A review folder goes on install, on
//! discard, and once it is older than a day, swept when the app starts and
//! when a new fetch begins.

use std::path::{Path, PathBuf};
use std::time::Duration;

/// How long an abandoned review folder is kept.
pub const KEEP: Duration = Duration::from_secs(24 * 60 * 60);

pub fn reviews_dir(data_dir: &Path) -> PathBuf {
    crate::library::paths::scratch_dir(data_dir).join("skill-review")
}

/// A review's folder; `id` is one [`new_id`] made.
pub fn review_dir(data_dir: &Path, id: &str) -> PathBuf {
    reviews_dir(data_dir).join(id)
}

/// 32 hex characters from the system's random source.
pub fn new_id() -> Result<String, String> {
    use ring::rand::SecureRandom;
    let mut bytes = [0u8; 16];
    ring::rand::SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| "no random source".to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// Whether `id` is shaped like one [`new_id`] makes.
pub fn is_id(id: &str) -> bool {
    id.len() == 32 && id.chars().all(|c| c.is_ascii_hexdigit())
}

/// Remove one review's folder.
pub fn discard(data_dir: &Path, id: &str) {
    if !is_id(id) {
        return;
    }
    let dir = review_dir(data_dir, id);
    if let Err(e) = std::fs::remove_dir_all(&dir) {
        if e.kind() != std::io::ErrorKind::NotFound {
            elog!("[oculus] cannot remove {}: {e}", dir.display());
        }
    }
}

/// Remove every review folder older than `keep`.
pub fn sweep(data_dir: &Path, keep: Duration) {
    let Ok(entries) = std::fs::read_dir(reviews_dir(data_dir)) else {
        return;
    };
    for e in entries.flatten() {
        let old = e
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age > keep);
        if old {
            if let Err(err) = std::fs::remove_dir_all(e.path()) {
                elog!("[oculus] cannot remove {}: {err}", e.path().display());
            }
        }
    }
}
