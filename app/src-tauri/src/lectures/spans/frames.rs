//! A span's frame on disk.

use std::path::{Path, PathBuf};

use super::{FRAMES_DIR, SPAN_GRAB_WIDTH};
use crate::lectures::chapters::{grab_frame, sweep_orphans};

/// Grab one JPEG per span start into `<recording>/span-frames/<second>.jpg`
/// (`grab_frame` probes past the change and keeps the most detailed), after
/// deleting frames a previous cut left that this one does not rewrite.
/// `on_grab` gets the running count.
pub(super) fn grab(
    ffmpeg: &Path,
    video: &Path,
    recording: &Path,
    starts: &[u32],
    mut on_grab: impl FnMut(usize),
) -> Result<Vec<PathBuf>, String> {
    let dir = recording.join(FRAMES_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    sweep_orphans(&dir, starts);
    let mut written = Vec::with_capacity(starts.len());
    for &second in starts {
        let out = dir.join(format!("{second}.jpg"));
        grab_frame(ffmpeg, video, second, SPAN_GRAB_WIDTH, &out)?;
        written.push(out);
        on_grab(written.len());
    }
    Ok(written)
}
