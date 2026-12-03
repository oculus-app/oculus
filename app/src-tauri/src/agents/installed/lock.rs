//! `agents/skills-installed/lock.json`: where each installed skill came
//! from. Field names follow the `skills` CLI's own lock where they fit
//! (`source`, `sourceType`, `sourceUrl`, `commit`, `installedAt`,
//! `updatedAt`), plus `ref`, `path` (its folder in the repository) and
//! `hash` (sha256 over the folder's sorted relative paths and bytes).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

pub const LOCK_NAME: &str = "lock.json";

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LockEntry {
    /// `owner/repo`.
    pub source: String,
    pub source_type: String,
    pub source_url: String,
    #[serde(rename = "ref")]
    pub git_ref: Option<String>,
    pub commit: String,
    /// The skill's folder in the repository; "" for the root.
    pub path: String,
    pub hash: String,
    pub installed_at: String,
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Lock {
    pub version: u32,
    pub skills: BTreeMap<String, LockEntry>,
}

impl Default for Lock {
    fn default() -> Self {
        Lock {
            version: 1,
            skills: BTreeMap::new(),
        }
    }
}

fn path(installed: &Path) -> PathBuf {
    installed.join(LOCK_NAME)
}

/// The lock in `installed` (the `skills-installed` folder); a missing or
/// unreadable one is empty.
pub fn read(installed: &Path) -> Lock {
    let Ok(text) = std::fs::read_to_string(path(installed)) else {
        return Lock::default();
    };
    serde_json::from_str(&text).unwrap_or_else(|e| {
        elog!("[oculus] skills-installed/lock.json is unreadable: {e}");
        Lock::default()
    })
}

/// Write the lock whole, through a temporary file renamed over it.
pub fn write(installed: &Path, lock: &Lock) -> Result<(), String> {
    std::fs::create_dir_all(installed).map_err(|e| e.to_string())?;
    let body = serde_json::to_string_pretty(lock).map_err(|e| e.to_string())?;
    let tmp = installed.join(format!(".{LOCK_NAME}.tmp"));
    std::fs::write(&tmp, body).map_err(|e| format!("cannot write the lock: {e}"))?;
    std::fs::rename(&tmp, path(installed)).map_err(|e| format!("cannot write the lock: {e}"))
}

/// sha256 over the folder's files: each relative path (`/`-separated) and
/// its bytes, in path order.
pub fn folder_hash(dir: &Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    let mut files = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).map_err(|e| e.to_string())?.flatten() {
            let p = e.path();
            let meta = std::fs::symlink_metadata(&p).map_err(|e| e.to_string())?;
            if meta.is_dir() {
                stack.push(p);
            } else if meta.is_file() {
                let rel = p
                    .strip_prefix(dir)
                    .map(|r| r.to_string_lossy().replace('\\', "/"))
                    .unwrap_or_default();
                files.push((rel, p));
            }
        }
    }
    files.sort();
    let mut hash = Sha256::new();
    for (rel, p) in files {
        hash.update(rel.as_bytes());
        hash.update([0]);
        hash.update(std::fs::read(&p).map_err(|e| e.to_string())?);
        hash.update([0]);
    }
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}
