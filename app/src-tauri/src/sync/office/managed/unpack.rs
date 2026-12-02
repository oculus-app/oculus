//! The disk image's `LibreOffice.app`, copied out without an installer: the
//! image is attached read-only where only this process looks (no Finder
//! window, no admin rights), copied with `ditto` (which keeps the bundle's
//! signature and resources, its LICENSE and NOTICE among them), and detached.

use std::path::Path;
use std::process::Command;
use std::time::Duration;

use super::APP;
use crate::runtime::stream::CANCELLED;

/// Leave `<into>/LibreOffice.app`, copied out of the image at `archive`.
pub(super) fn unpack(
    archive: &Path,
    into: &Path,
    cancelled: &dyn Fn() -> bool,
) -> Result<(), String> {
    let mount = into.join("image");
    std::fs::create_dir_all(&mount).map_err(|e| format!("{}: {e}", mount.display()))?;
    let mut attach = crate::runtime::platform::command("/usr/bin/hdiutil");
    attach
        .args([
            "attach",
            "-nobrowse",
            "-readonly",
            "-noautoopen",
            "-noverify",
        ])
        .arg("-mountpoint")
        .arg(&mount)
        .arg(archive);
    let attached = run(attach, "hdiutil attach", cancelled);
    let copied = attached.and_then(|()| {
        let mut ditto = crate::runtime::platform::command("/usr/bin/ditto");
        ditto.arg(mount.join(APP)).arg(into.join(APP));
        run(ditto, "ditto", cancelled)
    });
    // Detached whatever happened, or the cleanup could not remove its folder.
    detach(&mount);
    copied?;
    std::fs::remove_dir(&mount).ok();
    Ok(())
}

fn detach(mount: &Path) {
    for force in [false, true] {
        let mut detach = crate::runtime::platform::command("/usr/bin/hdiutil");
        detach.arg("detach").arg(mount);
        if force {
            detach.arg("-force");
        }
        if run(detach, "hdiutil detach", &|| false).is_ok() {
            return;
        }
    }
    elog!("[oculus] LibreOffice: could not detach {}", mount.display());
}

/// Run `command` to its end, or kill it on a cancel.
fn run(mut command: Command, what: &str, cancelled: &dyn Fn() -> bool) -> Result<(), String> {
    let mut child = command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("{what}: {e}"))?;
    // Drained as it comes, so a chatty tool never blocks on a full pipe.
    let stderr = child.stderr.take().map(|mut stderr| {
        std::thread::spawn(move || {
            let mut said = String::new();
            std::io::Read::read_to_string(&mut stderr, &mut said).ok();
            said
        })
    });
    let status = loop {
        if cancelled() {
            let _ = child.kill();
            let _ = child.wait();
            return Err(CANCELLED.to_string());
        }
        match child.try_wait().map_err(|e| format!("{what}: {e}"))? {
            Some(status) => break status,
            None => std::thread::sleep(Duration::from_millis(100)),
        }
    };
    if status.success() {
        return Ok(());
    }
    let said = stderr
        .and_then(|reader| reader.join().ok())
        .unwrap_or_default();
    Err(format!("{what} failed ({status}): {}", said.trim()))
}
