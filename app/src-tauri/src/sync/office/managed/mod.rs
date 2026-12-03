//! The LibreOffice Oculus downloads when the student asks for it: the pinned
//! release (`release`) fetched and checked (`fetch`) into
//! `<state>/bin/libreoffice/.partial/`, unpacked there (`unpack`, macOS),
//! started once with `--version`, and only then moved to
//! `<state>/bin/libreoffice/LibreOffice.app`, so a conversion never finds a
//! half-made copy. A failure or a cancel removes `.partial/`. One download at
//! a time; a second start joins it (`job`). Nothing here runs unasked.

mod fetch;
mod job;
mod release;
#[cfg(target_os = "macos")]
mod unpack;

use std::path::{Path, PathBuf};

#[cfg(test)]
pub(super) use fetch::write_verified;
#[cfg(test)]
pub(super) use job::run_or_join;
pub(super) use job::{cancel, progress, Phase, Progress};
pub use release::{Release, RELEASE};

use crate::runtime::stream::CANCELLED;

/// The bundle's name, in the image and once unpacked.
const APP: &str = "LibreOffice.app";

/// Where a download is made before it is moved into place.
const PARTIAL: &str = ".partial";

/// `<state>/bin/libreoffice`, the managed copy's folder.
pub(super) fn dir(data_dir: &Path) -> PathBuf {
    keyd_core::paths::bin_dir(data_dir).join("libreoffice")
}

/// The managed `soffice`, where Oculus downloads one; it may not exist.
pub(super) fn soffice(data_dir: &Path) -> Option<PathBuf> {
    RELEASE.map(|_| app_soffice(&dir(data_dir)))
}

fn app_soffice(dir: &Path) -> PathBuf {
    dir.join(APP).join("Contents/MacOS/soffice")
}

/// Write the checked archive to the path, reporting bytes received.
pub(super) type Fetch<'a> =
    dyn Fn(&Path, &dyn Fn(u64), &dyn Fn() -> bool) -> Result<(), String> + 'a;

/// Leave `<dir>/LibreOffice.app`, unpacked from the archive at the first path.
pub(super) type Unpack<'a> = dyn Fn(&Path, &Path, &dyn Fn() -> bool) -> Result<(), String> + 'a;

/// The steps of an install, apart so tests run them on local files.
pub(super) struct Steps<'a> {
    pub fetch: &'a Fetch<'a>,
    pub unpack: &'a Unpack<'a>,
}

/// Download, check and unpack `release` into `data_dir`'s managed folder,
/// or join the download already running; `on_progress` and `on_end` hear
/// only the download this call runs. `Err(CANCELLED)` on a cancel.
pub(super) fn download(
    data_dir: &Path,
    release: &Release<'_>,
    on_progress: &dyn Fn(Progress),
    on_end: &dyn Fn(&Result<(), String>),
) -> Result<(), String> {
    let fetch = |dest: &Path, progress: &dyn Fn(u64), cancelled: &dyn Fn() -> bool| {
        fetch::fetch(release, dest, progress, cancelled)
    };
    let steps = Steps {
        fetch: &fetch,
        unpack: &unpack,
    };
    job::run_or_join(|job| {
        let started = std::time::Instant::now();
        let report = |progress: Progress| {
            job.set_progress(progress);
            on_progress(progress);
        };
        let result = install(&dir(data_dir), release.bytes, &steps, &report, &|| {
            job.cancelled()
        });
        match &result {
            Ok(()) => elog!(
                "[oculus] LibreOffice {} installed in {:.0?}",
                release.version,
                started.elapsed()
            ),
            Err(e) if e == CANCELLED => elog!("[oculus] LibreOffice download cancelled"),
            Err(e) => elog!("[oculus] LibreOffice download failed: {e}"),
        }
        on_end(&result);
        result
    })
}

#[cfg(target_os = "macos")]
use unpack::unpack;

#[cfg(not(target_os = "macos"))]
fn unpack(_: &Path, _: &Path, _: &dyn Fn() -> bool) -> Result<(), String> {
    Err("Oculus downloads LibreOffice on macOS only".into())
}

/// The install itself, into `dir`: nothing is in place until it has started
/// once, and `.partial/` is gone however it ends. Already installed is done.
pub(super) fn install(
    dir: &Path,
    total: u64,
    steps: &Steps<'_>,
    report: &dyn Fn(Progress),
    cancelled: &dyn Fn() -> bool,
) -> Result<(), String> {
    if app_soffice(dir).is_file() {
        return Ok(());
    }
    let partial = dir.join(PARTIAL);
    let stop = || {
        if cancelled() {
            Err(CANCELLED.to_string())
        } else {
            Ok(())
        }
    };
    let result = (|| {
        if partial.exists() {
            std::fs::remove_dir_all(&partial).map_err(|e| format!("{}: {e}", partial.display()))?;
        }
        std::fs::create_dir_all(&partial).map_err(|e| format!("{}: {e}", partial.display()))?;
        let archive = partial.join("LibreOffice.dmg");
        report(Progress::new(Phase::Downloading, 0, total));
        let downloading = |received| report(Progress::new(Phase::Downloading, received, total));
        (steps.fetch)(&archive, &downloading, cancelled)?;
        stop()?;
        report(Progress::new(Phase::Installing, total, total));
        (steps.unpack)(&archive, &partial, cancelled)?;
        std::fs::remove_file(&archive).ok();
        stop()?;
        starts(&app_soffice(&partial))?;
        stop()?;
        std::fs::rename(partial.join(APP), dir.join(APP))
            .map_err(|e| format!("{}: {e}", dir.display()))
    })();
    if partial.exists() {
        if let Err(e) = std::fs::remove_dir_all(&partial) {
            elog!(
                "[oculus] LibreOffice: could not remove {}: {e}",
                partial.display()
            );
        }
    }
    result
}

/// The unpacked `soffice` runs and says its version.
fn starts(soffice: &Path) -> Result<(), String> {
    let out = crate::runtime::platform::command(soffice)
        .arg("--version")
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|e| format!("the downloaded LibreOffice did not start: {e}"))?;
    let said = String::from_utf8_lossy(&out.stdout);
    match super::find::version_in(&said) {
        Some(_) if out.status.success() => Ok(()),
        _ => Err(format!(
            "the downloaded LibreOffice did not start ({}): {}",
            out.status,
            String::from_utf8_lossy(&out.stderr).trim()
        )),
    }
}

/// Delete the managed copy, stopping a download first and waiting for a
/// conversion that may be running it. Any other LibreOffice stays.
pub(super) fn remove(data_dir: &Path) -> Result<(), String> {
    job::cancel_and_wait();
    let dir = dir(data_dir);
    super::convert::in_turn(|| match std::fs::remove_dir_all(&dir) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("{}: {e}", dir.display())),
    })
}
