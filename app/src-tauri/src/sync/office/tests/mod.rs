mod batch_live;
mod find;
#[cfg(target_os = "macos")]
mod live;
mod managed;
#[cfg(unix)]
mod queue;
mod types;

use std::path::Path;

/// An executable shell script at `path` running `body`.
#[cfg(unix)]
fn script(path: &Path, body: &str) {
    use std::os::unix::fs::PermissionsExt;
    crate::test_support::write_creating(path, format!("#!/bin/sh\n{body}\n"));
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// A stand-in `soffice` that answers `--version` with `version`.
#[cfg(unix)]
fn fake_soffice(path: &Path, version: &str) {
    script(path, &format!("echo 'LibreOffice {version} 0123abcd'"));
}
