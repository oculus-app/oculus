//! Reading and writing `institution.json`, and the questions the rest of the
//! app asks of the current profile.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError, RwLock};
use std::time::SystemTime;

use super::{unimelb, Institution, NOT_CONFIGURED};

pub fn path(data_dir: &Path) -> PathBuf {
    crate::library::paths::state_dir(data_dir).join("institution.json")
}

/// Read the profile. A missing file beside sign-in or sync state means an
/// install from before the profile existed, which was UniMelb's, so that
/// profile is written and returned. A fresh install has neither and gets
/// `None` until the student enters their Canvas address.
pub fn load(data_dir: &Path) -> Option<Institution> {
    load_with(data_dir, save)
}

/// [`load`], writing a pre-profile install's profile with `save`.
fn load_with(
    data_dir: &Path,
    save: impl FnOnce(&Path, &Institution) -> Result<(), String>,
) -> Option<Institution> {
    match std::fs::read_to_string(path(data_dir)) {
        Ok(raw) => match serde_json::from_str(&raw) {
            Ok(inst) => Some(inst),
            Err(e) => {
                elog!("[oculus] institution.json is unreadable: {e}");
                None
            }
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && predates_profile(data_dir) => {
            let inst = unimelb();
            if let Err(e) = save(data_dir, &inst) {
                elog!("[oculus] could not write institution.json: {e}");
            }
            Some(inst)
        }
        Err(_) => None,
    }
}

/// Only a sign-in or a sync writes these, and neither runs without a profile,
/// so any of them means the data dir is older than the profile. The database
/// and `agents/` are no evidence: a fresh install creates them before anyone
/// signs in.
fn predates_profile(data_dir: &Path) -> bool {
    use keyd_core::paths;

    let courses = crate::library::layout::courses_dir(data_dir);
    paths::cookie(data_dir).exists()
        || paths::authenticated(data_dir).exists()
        || paths::signed_out(data_dir).exists()
        || paths::sign_in_record(data_dir).exists()
        || std::fs::read_dir(&courses).is_ok_and(|mut d| d.next().is_some())
}

pub fn save(data_dir: &Path, inst: &Institution) -> Result<(), String> {
    let _held = writing();
    save_held(data_dir, inst)
}

/// Held across every write of `institution.json` and each read-modify-write
/// ([`learn`]). Taken after keyd's site lock (`keyd::holding`), never before.
static WRITING: Mutex<()> = Mutex::new(());

fn writing() -> std::sync::MutexGuard<'static, ()> {
    WRITING.lock().unwrap_or_else(PoisonError::into_inner)
}

/// [`save`] for a caller holding `WRITING`.
fn save_held(data_dir: &Path, inst: &Institution) -> Result<(), String> {
    crate::library::paths::ensure_state_dir(data_dir).map_err(|e| e.to_string())?;
    crate::runtime::atomic_write::json(&path(data_dir), inst)?;
    if data_dir == crate::library::paths::data_dir() {
        CACHE.clear();
    }
    Ok(())
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct FileStamp {
    modified: SystemTime,
    len: u64,
    #[cfg(unix)]
    ino: u64,
}

fn file_stamp(path: &Path) -> Option<FileStamp> {
    let meta = std::fs::metadata(path).ok()?;
    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt;
    Some(FileStamp {
        modified: meta.modified().ok()?,
        len: meta.len(),
        #[cfg(unix)]
        ino: meta.ino(),
    })
}

pub(super) struct CachedProfile(RwLock<Option<(FileStamp, Option<Institution>)>>);

impl CachedProfile {
    pub(super) const fn new() -> Self {
        Self(RwLock::new(None))
    }

    pub(super) fn clear(&self) {
        *self.0.write().unwrap_or_else(|e| e.into_inner()) = None;
    }

    pub(super) fn get(&self, dir: &Path) -> Option<Institution> {
        let file = path(dir);
        if let Some(stamp) = file_stamp(&file) {
            let cache = self.0.read().unwrap_or_else(|e| e.into_inner());
            if let Some((_, inst)) = cache.as_ref().filter(|(cached, _)| *cached == stamp) {
                return inst.clone();
            }
        }
        let inst = load(dir);
        let entry = file_stamp(&file).map(|stamp| (stamp, inst.clone()));
        *self.0.write().unwrap_or_else(|e| e.into_inner()) = entry;
        inst
    }
}

/// Keyed on the file's mtime, length and inode, so a profile the CLI writes
/// reaches a running app (and the reverse) on the next read.
static CACHE: CachedProfile = CachedProfile::new();

/// The profile for the app's data dir.
pub fn current() -> Option<Institution> {
    CACHE.get(&crate::library::paths::data_dir())
}

/// `https://host` of the university's Canvas.
pub fn canvas_base() -> Result<String, String> {
    current()
        .map(|i| i.canvas)
        .ok_or_else(|| NOT_CONFIGURED.to_string())
}

pub fn canvas_host() -> Option<String> {
    current().and_then(|i| host_of(&i.canvas))
}

/// The SSO host, when sign-in leaves Canvas for one.
pub fn sso_host() -> Option<String> {
    current().and_then(|i| i.sso_host)
}

pub fn is_okta() -> bool {
    current().is_some_and(|i| i.is_okta())
}

pub fn host_of(base: &str) -> Option<String> {
    url::Url::parse(base)
        .ok()
        .and_then(|u| u.host_str().map(str::to_string))
}

/// Record a fact a launch discovered. oculus-keyd hears first when it moves
/// an origin keyd sends to, so the two never disagree. Whether the profile
/// now holds the fact: false with no profile, when keyd refused the move, or
/// when the file could not be written (each logged).
pub fn learn(data_dir: &Path, update: impl FnOnce(&mut Institution)) -> bool {
    // keyd's site lock, then `WRITING`, as `configure::apply` takes them, so
    // the read, the change and the write are one step.
    super::keyd::holding(|told| {
        let _held = writing();
        let Some(mut inst) = load_with(data_dir, save_held) else {
            return false;
        };
        let before = inst.clone();
        update(&mut inst);
        if inst == before {
            return true;
        }
        let saved = if inst.site() == before.site() {
            Ok(())
        } else {
            super::keyd::tell_held(told, data_dir, &inst)
                .map_err(|e| format!("oculus-keyd did not take the new site: {e}"))
        }
        .and_then(|()| {
            save_held(data_dir, &inst)
                .map_err(|e| format!("could not update institution.json: {e}"))
        });
        if let Err(e) = saved {
            elog!("[oculus] {e}");
            return false;
        }
        true
    })
}
