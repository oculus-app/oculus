//! Office → PDF with headless LibreOffice, one conversion at a time.

use std::path::Path;
use std::sync::{Mutex, PoisonError};

use crate::sync::OFFICE_CONVERT_TIMEOUT;

/// What `office_to_pdf` answers when there is no LibreOffice to run, which
/// callers tell apart from a conversion that ran and failed.
pub(crate) const NOT_INSTALLED: &str =
    "LibreOffice is not installed: download it in Settings → Parsing, or install it";

/// Every `soffice` run takes its turn here: each holds several hundred MB,
/// and two documents opened together convert one after the other. The
/// timeout covers a conversion, not its wait.
static TURN: Mutex<()> = Mutex::new(());

/// Run `f` in the conversion queue.
pub(super) fn in_turn<T>(f: impl FnOnce() -> T) -> T {
    let _turn = TURN.lock().unwrap_or_else(PoisonError::into_inner);
    f()
}

/// Office → PDF via headless LibreOffice, in a private scratch directory that
/// is removed whatever the outcome. LibreOffice is looked for once this
/// call's turn comes, so a copy that arrived while it waited is used.
pub(crate) fn office_to_pdf(bytes: &[u8], ext: &str) -> Result<Vec<u8>, String> {
    in_turn(|| {
        let soffice = super::find::soffice().ok_or_else(|| NOT_INSTALLED.to_string())?;
        convert(&soffice, bytes, ext)
    })
}

/// One conversion with `soffice`, outside the queue: the caller holds its turn.
pub(super) fn convert(soffice: &Path, bytes: &[u8], ext: &str) -> Result<Vec<u8>, String> {
    let scratch = std::env::temp_dir().join(format!(
        "oculus-office-{}-{}",
        std::process::id(),
        crate::runtime::clock::now_nanos()
    ));
    std::fs::create_dir_all(&scratch).map_err(|e| format!("scratch dir: {e}"))?;
    let result = convert_in(soffice, &scratch, bytes, ext);
    let _ = std::fs::remove_dir_all(&scratch);
    result
}

fn convert_in(soffice: &Path, dir: &Path, bytes: &[u8], ext: &str) -> Result<Vec<u8>, String> {
    let input = dir.join(format!("input.{ext}"));
    std::fs::write(&input, bytes).map_err(|e| format!("write temp: {e}"))?;

    // A private UserInstallation lets this run while the LibreOffice GUI is
    // open (soffice otherwise refuses a second instance), and keeps any
    // copy, the managed one included, from writing a profile into the home.
    let profile = url::Url::from_file_path(dir.join("profile"))
        .map_err(|_| "profile path not absolute".to_string())?;
    let mut child = crate::runtime::platform::command(soffice)
        .arg(format!("-env:UserInstallation={profile}"))
        .args(["--headless", "--norestore", "--convert-to", "pdf"])
        .arg("--outdir")
        .arg(dir)
        .arg(&input)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| format!("launch soffice: {e}"))?;

    // std has no wait-with-timeout, so poll.
    let deadline = std::time::Instant::now() + OFFICE_CONVERT_TIMEOUT;
    let status = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(s) => break s,
            None if std::time::Instant::now() > deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("conversion timed out".to_string());
            }
            None => std::thread::sleep(std::time::Duration::from_millis(200)),
        }
    };
    if !status.success() {
        return Err(format!("soffice exited with {status}"));
    }
    std::fs::read(dir.join("input.pdf")).map_err(|e| format!("no PDF produced: {e}"))
}
