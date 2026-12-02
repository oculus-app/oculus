//! Which LibreOffice a conversion runs: the copy Oculus manages, then
//! `OCULUS_SOFFICE`, then the places installers put it, then `PATH`. Its
//! version comes from `soffice --version`, run once per binary and cached.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

use serde::Serialize;

use crate::library::paths;
use crate::runtime::platform::find::is_executable;

/// The LibreOffice a conversion would run now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibreOffice {
    pub found: bool,
    /// The `soffice` executable.
    pub path: Option<String>,
    /// `26.8.3.2`, from `soffice --version`; `None` when it printed none.
    pub version: Option<String>,
    /// The copy Oculus downloaded, which Settings can remove.
    pub managed: bool,
}

/// Every place `soffice` may be, in the order they are tried.
pub(super) struct Candidates {
    pub managed: Option<PathBuf>,
    pub env: Option<PathBuf>,
    pub known: Vec<PathBuf>,
    pub path_dirs: Vec<PathBuf>,
}

impl Candidates {
    /// This machine's, for the data dir `data_dir`.
    pub fn here(data_dir: &Path) -> Self {
        Self {
            managed: super::managed::soffice(data_dir),
            env: std::env::var_os("OCULUS_SOFFICE").map(PathBuf::from),
            known: known_paths(),
            path_dirs: std::env::var_os("PATH")
                .map(|p| std::env::split_paths(&p).collect())
                .unwrap_or_default(),
        }
    }

    /// The first that is an executable, and whether it is the managed copy.
    pub fn first(&self) -> Option<(PathBuf, bool)> {
        if let Some(managed) = self.managed.as_ref().filter(|p| is_executable(p)) {
            return Some((managed.clone(), true));
        }
        let on_path = self
            .path_dirs
            .iter()
            .flat_map(|dir| PATH_NAMES.iter().map(move |name| dir.join(name)));
        self.env
            .iter()
            .cloned()
            .chain(self.known.iter().cloned())
            .chain(on_path)
            .find(|p| is_executable(p))
            .map(|p| (p, false))
    }
}

/// The `soffice` a conversion runs, if any.
pub(super) fn soffice() -> Option<PathBuf> {
    Candidates::here(&paths::data_dir())
        .first()
        .map(|(path, _)| path)
}

/// What [`soffice`] finds, with its version.
pub(super) fn libreoffice(data_dir: &Path) -> LibreOffice {
    describe(Candidates::here(data_dir).first())
}

pub(super) fn describe(found: Option<(PathBuf, bool)>) -> LibreOffice {
    match found {
        Some((path, managed)) => LibreOffice {
            found: true,
            version: version(&path),
            path: Some(path.to_string_lossy().into_owned()),
            managed,
        },
        None => LibreOffice {
            found: false,
            path: None,
            version: None,
            managed: false,
        },
    }
}

/// The names `PATH` is searched for.
#[cfg(windows)]
const PATH_NAMES: &[&str] = &["soffice.exe"];
#[cfg(not(windows))]
const PATH_NAMES: &[&str] = &["soffice", "libreoffice"];

#[cfg(windows)]
fn known_paths() -> Vec<PathBuf> {
    ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"]
        .iter()
        .filter_map(std::env::var_os)
        .map(|root| PathBuf::from(root).join("LibreOffice/program/soffice.exe"))
        .collect()
}

#[cfg(target_os = "macos")]
fn known_paths() -> Vec<PathBuf> {
    const APP: &str = "LibreOffice.app/Contents/MacOS/soffice";
    let mut known = vec![PathBuf::from("/Applications").join(APP)];
    if let Some(home) = dirs::home_dir() {
        known.push(home.join("Applications").join(APP));
    }
    known.push("/opt/homebrew/bin/soffice".into());
    known.push("/usr/local/bin/soffice".into());
    known
}

#[cfg(not(any(windows, target_os = "macos")))]
fn known_paths() -> Vec<PathBuf> {
    [
        "/usr/bin/soffice",
        "/usr/lib/libreoffice/program/soffice",
        "/opt/libreoffice/program/soffice",
        "/usr/local/bin/soffice",
        "/snap/bin/libreoffice",
    ]
    .iter()
    .map(PathBuf::from)
    .collect()
}

/// Versions by binary and its modified time, so a replaced copy is asked again.
type Versions = HashMap<(PathBuf, Option<SystemTime>), Option<String>>;

static VERSIONS: Mutex<Option<Versions>> = Mutex::new(None);

/// `soffice --version`'s number, asked once per binary. A local run, never a
/// network call; `--version` exits before LibreOffice makes a profile.
pub(super) fn version(soffice: &Path) -> Option<String> {
    let stamp = std::fs::metadata(soffice).and_then(|m| m.modified()).ok();
    let key = (soffice.to_path_buf(), stamp);
    if let Some(hit) = VERSIONS
        .lock()
        .unwrap()
        .as_ref()
        .and_then(|cache| cache.get(&key))
    {
        return hit.clone();
    }
    let asked = crate::runtime::platform::command(soffice)
        .arg("--version")
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output()
        .ok()
        .filter(|out| out.status.success())
        .and_then(|out| version_in(&String::from_utf8_lossy(&out.stdout)));
    VERSIONS
        .lock()
        .unwrap()
        .get_or_insert_with(HashMap::new)
        .insert(key, asked.clone());
    asked
}

/// The number in `LibreOffice 26.8.3.2 <build hash>`: the first word that
/// starts with a digit.
pub(super) fn version_in(output: &str) -> Option<String> {
    output
        .lines()
        .find(|l| !l.trim().is_empty())?
        .split_whitespace()
        .find(|word| word.starts_with(|c: char| c.is_ascii_digit()))
        .map(str::to_string)
}
