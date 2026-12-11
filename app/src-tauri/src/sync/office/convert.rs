//! Office → PDF with headless LibreOffice, one run at a time: one document,
//! or several in a single run, which costs one LibreOffice start-up.

use std::path::{Path, PathBuf};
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

/// Office files on disk → PDFs in one LibreOffice run, a result per input in
/// order. An input left without a PDF is an error here; the caller converts
/// it again alone, so a bad file never fails the others.
pub(crate) fn office_files_to_pdf(inputs: &[(&Path, &str)]) -> Vec<Result<Vec<u8>, String>> {
    in_turn(|| match super::find::soffice() {
        Some(soffice) => convert_files(&soffice, inputs),
        None => inputs.iter().map(|_| Err(NOT_INSTALLED.into())).collect(),
    })
}

/// One conversion with `soffice`, outside the queue: the caller holds its turn.
pub(super) fn convert(soffice: &Path, bytes: &[u8], ext: &str) -> Result<Vec<u8>, String> {
    in_scratch(|dir| {
        let input = dir.join(format!("0.{ext}"));
        std::fs::write(&input, bytes).map_err(|e| format!("write temp: {e}"))?;
        run(soffice, dir, &[input])?;
        read_pdf(dir, 0)
    })
    .and_then(|r| r)
}

/// [`office_files_to_pdf`] with `soffice`, outside the queue. Each input is
/// copied in as `<index>.<ext>`: same-named files from two courses cannot
/// overwrite each other's PDF, and nothing is written beside the original.
pub(super) fn convert_files(
    soffice: &Path,
    inputs: &[(&Path, &str)],
) -> Vec<Result<Vec<u8>, String>> {
    let done = in_scratch(|dir| {
        let staged: Vec<Result<PathBuf, String>> = inputs
            .iter()
            .enumerate()
            .map(|(i, (path, ext))| {
                let copy = dir.join(format!("{i}.{ext}"));
                std::fs::copy(path, &copy)
                    .map(|_| copy)
                    .map_err(|e| format!("read original: {e}"))
            })
            .collect();
        let ready: Vec<PathBuf> = staged.iter().flatten().cloned().collect();
        let ran = if ready.is_empty() {
            Ok(())
        } else {
            run(soffice, dir, &ready)
        };
        staged
            .into_iter()
            .enumerate()
            .map(|(i, staged)| {
                staged?;
                ran.clone()?;
                read_pdf(dir, i)
            })
            .collect::<Vec<_>>()
    });
    match done {
        Ok(results) => results,
        Err(e) => inputs.iter().map(|_| Err(e.clone())).collect(),
    }
}

/// `f` in a fresh private directory, removed afterwards.
fn in_scratch<T>(f: impl FnOnce(&Path) -> T) -> Result<T, String> {
    let scratch = std::env::temp_dir().join(format!(
        "oculus-office-{}-{}",
        std::process::id(),
        crate::runtime::clock::now_nanos()
    ));
    std::fs::create_dir_all(&scratch).map_err(|e| format!("scratch dir: {e}"))?;
    let result = f(&scratch);
    let _ = std::fs::remove_dir_all(&scratch);
    Ok(result)
}

fn read_pdf(dir: &Path, index: usize) -> Result<Vec<u8>, String> {
    std::fs::read(dir.join(format!("{index}.pdf"))).map_err(|e| format!("no PDF produced: {e}"))
}

/// One `soffice` run over `inputs`, writing `<stem>.pdf` beside each in
/// `dir`. LibreOffice skips a file it cannot load and still exits 0, so a
/// missing PDF is that file's failure. Each input gets the same time allowance.
fn run(soffice: &Path, dir: &Path, inputs: &[PathBuf]) -> Result<(), String> {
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
        .args(inputs)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| format!("launch soffice: {e}"))?;

    // std has no wait-with-timeout, so poll.
    let allowance = OFFICE_CONVERT_TIMEOUT * u32::try_from(inputs.len()).unwrap_or(u32::MAX);
    let deadline = std::time::Instant::now() + allowance;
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
    Ok(())
}
