//! The one LibreOffice release Oculus downloads, pinned by URL, size and
//! SHA-256. The URLs are The Document Foundation's archive, which keeps every
//! release at a fixed path (`stable/` drops a release once it is superseded).
//! Sizes and hashes are the ones download.documentfoundation.org publishes
//! for the same files, on each `.dmg.mirrorlist` page under
//! `libreoffice/stable/26.8.3/mac/`, read 2026-12-02.

/// A disk image to download, check and unpack.
pub struct Release<'a> {
    /// What Settings may name, e.g. `26.8.3`.
    pub version: &'a str,
    pub url: &'a str,
    pub bytes: u64,
    /// Lowercase hex.
    pub sha256: &'a str,
}

/// This Mac's release, or `None` where Oculus only looks for an installed
/// copy (Windows and Linux: docs/windows.md, docs/parsing.md).
pub const RELEASE: Option<&Release<'static>> = this_platform();

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
const fn this_platform() -> Option<&'static Release<'static>> {
    Some(&Release {
        version: "26.8.3",
        url: "https://downloadarchive.documentfoundation.org/libreoffice/old/26.8.3.1/mac/aarch64/LibreOffice_26.8.3.1_MacOS_aarch64.dmg",
        bytes: 299_927_705,
        sha256: "de943203795e5057785f65515063e2db5eb60b0bb6d8e2534fec59e5cc5fb988",
    })
}

#[cfg(all(target_os = "macos", target_arch = "x86_64"))]
const fn this_platform() -> Option<&'static Release<'static>> {
    Some(&Release {
        version: "26.8.3",
        url: "https://downloadarchive.documentfoundation.org/libreoffice/old/26.8.3.1/mac/x86_64/LibreOffice_26.8.3.1_MacOS_x86-64.dmg",
        bytes: 309_939_485,
        sha256: "bb3c35d628780510915ad9e759d7ed898094d7985d01b2181bd1d4ecd94fd159",
    })
}

#[cfg(not(all(
    target_os = "macos",
    any(target_arch = "aarch64", target_arch = "x86_64")
)))]
const fn this_platform() -> Option<&'static Release<'static>> {
    None
}
