//! Locating ffmpeg and finishing a download: the audio compressed, the video
//! copied as it came, the university's fixed lead-in dropped.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

fn is_runnable(path: &Path) -> bool {
    crate::runtime::platform::command(path)
        .arg("-version")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// The ffmpeg we ship, else a system install. The CLI passes `None`.
pub fn find_ffmpeg(resource_dir: Option<PathBuf>) -> Option<PathBuf> {
    // The shipped copy, or the one `bun run ffmpeg` writes in dev.
    let mut candidates = crate::runtime::bundled::candidates("ffmpeg", resource_dir);

    const SYSTEM: &[&str] = &[
        "ffmpeg",
        r"C:\ProgramData\scoop\shims\ffmpeg.exe",
        r"C:\ffmpeg\bin\ffmpeg.exe",
        r"C:\Program Files\ffmpeg\bin\ffmpeg.exe",
        "/opt/homebrew/bin/ffmpeg",
        "/usr/local/bin/ffmpeg",
        "/usr/bin/ffmpeg",
    ];
    candidates.extend(SYSTEM.iter().map(PathBuf::from));

    candidates.into_iter().find(|p| is_runnable(p))
}

/// Seconds of intro the university puts on every recording (the institution
/// profile's `echo360_lead_in_secs`); 0 for most.
pub fn lead_in_secs(data_dir: &Path) -> u32 {
    crate::sources::institution::load(data_dir)
        .map(|i| i.echo360_lead_in_secs)
        .unwrap_or(0)
}

/// Write the finished lecture: the video stream copied as it came and the
/// audio re-encoded to 64 kbps mono AAC (Echo360 sends ~230 kbps stereo
/// speech, most of a slide capture's bytes). `lead_in` seconds are dropped
/// with `-ss` before `-i`, which cuts on the keyframe at or before it.
pub fn compress_download(ffmpeg: &Path, raw: &Path, out: &Path, lead_in: u32) -> bool {
    crate::runtime::platform::command(ffmpeg)
        .args(compress_args(raw, out, lead_in))
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// The ffmpeg arguments for [`compress_download`].
pub(super) fn compress_args(raw: &Path, out: &Path, lead_in: u32) -> Vec<OsString> {
    let mut args: Vec<OsString> = vec!["-y".into()];
    if lead_in > 0 {
        args.extend(["-ss".into(), lead_in.to_string().into()]);
    }
    args.extend(["-i".into(), raw.into()]);
    for arg in ["-c:v", "copy", "-c:a", "aac", "-b:a", "64k", "-ac", "1"] {
        args.push(arg.into());
    }
    args.push(out.into());
    args
}
