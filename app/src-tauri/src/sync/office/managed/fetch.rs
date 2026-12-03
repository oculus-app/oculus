//! The release's disk image over HTTP, checked against its pinned size and
//! SHA-256 before anything opens it.

use std::io::{Read, Write};
use std::path::Path;
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};

use super::Release;
use crate::runtime::stream::CANCELLED;

/// No bytes for this long is a stalled connection, not a slow one; the whole
/// download has no deadline.
const STALL: Duration = Duration::from_secs(60);

/// Download `release` to `dest`, reporting bytes received.
pub(super) fn fetch(
    release: &Release<'_>,
    dest: &Path,
    progress: &dyn Fn(u64),
    cancelled: &dyn Fn() -> bool,
) -> Result<(), String> {
    let agent = ureq::AgentBuilder::new().timeout_read(STALL).build();
    let response = agent.get(release.url).call().map_err(|e| match e {
        ureq::Error::Status(status, _) => {
            format!("the LibreOffice server answered {status}")
        }
        e => format!("could not reach the LibreOffice server: {e}"),
    })?;
    let length = response
        .header("content-length")
        .and_then(|s| s.parse::<u64>().ok());
    if let Some(length) = length.filter(|&l| l != release.bytes) {
        return Err(format!(
            "the LibreOffice download is {length} bytes, not the expected {}",
            release.bytes
        ));
    }
    write_verified(
        &mut response.into_reader(),
        dest,
        release,
        progress,
        cancelled,
    )
}

/// Stream `reader` to `dest`, hashing as it goes; an error when the size or
/// the SHA-256 differs from `release`'s, or on a cancel. The caller removes
/// what is left on failure.
pub fn write_verified(
    reader: &mut dyn Read,
    dest: &Path,
    release: &Release<'_>,
    progress: &dyn Fn(u64),
    cancelled: &dyn Fn() -> bool,
) -> Result<(), String> {
    let mut out = std::fs::File::create(dest).map_err(|e| format!("{}: {e}", dest.display()))?;
    let mut hash = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    let mut received = 0u64;
    let mut last = Instant::now();
    progress(0);
    loop {
        if cancelled() {
            return Err(CANCELLED.to_string());
        }
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("the download broke off after {received} bytes: {e}"))?;
        if n == 0 {
            break;
        }
        received += n as u64;
        if received > release.bytes {
            return Err(format!(
                "the LibreOffice download ran past its {} bytes",
                release.bytes
            ));
        }
        hash.update(&buf[..n]);
        out.write_all(&buf[..n])
            .map_err(|e| format!("{}: {e}", dest.display()))?;
        if last.elapsed() >= Duration::from_millis(150) {
            last = Instant::now();
            progress(received);
        }
    }
    if received != release.bytes {
        return Err(format!(
            "the LibreOffice download stopped at {received} of {} bytes",
            release.bytes
        ));
    }
    let digest = format!("{:x}", hash.finalize());
    if digest != release.sha256 {
        return Err(format!(
            "the LibreOffice download failed its checksum (sha256 {digest}, expected {}); it was deleted",
            release.sha256
        ));
    }
    out.sync_all()
        .map_err(|e| format!("{}: {e}", dest.display()))?;
    progress(received);
    Ok(())
}
