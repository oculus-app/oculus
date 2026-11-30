//! Locating ffmpeg and finishing a download: the audio compressed, the video
//! copied as it came.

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

/// Write the finished lecture: the video stream copied as it came and the
/// audio re-encoded to 64 kbps mono AAC (Echo360 sends ~230 kbps stereo
/// speech, most of a slide capture's bytes). `cut` seconds are dropped from
/// the start; see [`sibling_cut`].
pub fn compress_download(ffmpeg: &Path, raw: &Path, out: &Path, cut: f64) -> bool {
    crate::runtime::platform::command(ffmpeg)
        .args(compress_args(raw, out, cut))
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// The ffmpeg arguments for [`compress_download`]. `-ss` before `-i` with
/// the video copied cuts on the keyframe at or before `cut`.
pub(super) fn compress_args(raw: &Path, out: &Path, cut: f64) -> Vec<OsString> {
    let mut args: Vec<OsString> = vec!["-y".into()];
    if cut > 0.0 {
        args.extend(["-ss".into(), format!("{cut:.3}").into()]);
    }
    args.extend(["-i".into(), raw.into()]);
    for arg in ["-c:v", "copy", "-c:a", "aac", "-b:a", "64k", "-ac", "1"] {
        args.push(arg.into());
    }
    args.push(out.into());
    args
}

/// Shorter than this, two sources of one capture are the same length.
const SAME_LENGTH_SECS: f64 = 2.0;

/// Seconds to drop from a new download so it runs on one clock with the
/// lecture's other source, `sibling`. Downloads are whole, so that is 0
/// unless the sibling is shorter: an older download with the university's
/// copyright lead-in cut off. The player keeps both on one `currentTime`.
pub fn sibling_cut(ffmpeg: &Path, raw: &Path, sibling: &Path) -> f64 {
    if !sibling.exists() {
        return 0.0;
    }
    match (duration_of(ffmpeg, raw), duration_of(ffmpeg, sibling)) {
        (Some(new), Some(old)) => sibling_gap(new, old),
        _ => 0.0,
    }
}

pub(super) fn sibling_gap(new: f64, old: f64) -> f64 {
    if new - old > SAME_LENGTH_SECS {
        new - old
    } else {
        0.0
    }
}

pub(super) fn duration_of(ffmpeg: &Path, file: &Path) -> Option<f64> {
    let out = crate::runtime::platform::command(ffmpeg)
        .args(["-hide_banner", "-nostdin", "-i"])
        .arg(file)
        .output()
        .ok()?;
    crate::transcribe::audio::duration(&String::from_utf8_lossy(&out.stderr))
}
