//! Where a lecture's spans start: at slide changes, or at pauses.

use super::{MIN_PAUSE_SPAN_SECS, MIN_SLIDE_SECS};
use crate::lectures::chapters::{COLLAPSE_SECS, DIFF_THRESHOLD, PAUSE_SECS};

/// One stretch of a recording, in whole seconds on the file's timeline.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Span {
    pub start: u32,
    pub end: u32,
}

/// Starts at slide changes, from the decode's per-second frame diffs: a loud
/// second more than [`COLLAPSE_SECS`] after the last start begins a slide,
/// and a slide shown under [`MIN_SLIDE_SECS`] is merged into the one before.
/// Always begins at 0.
pub fn slide_starts(diffs: &[(u32, f32)], duration: u32) -> Vec<u32> {
    let mut loud: Vec<u32> = vec![0];
    for &(second, diff) in diffs {
        if diff < DIFF_THRESHOLD || second == 0 || second >= duration {
            continue;
        }
        if second - loud[loud.len() - 1] > COLLAPSE_SECS {
            loud.push(second);
        }
    }
    let mut kept: Vec<u32> = vec![0];
    for start in loud.into_iter().skip(1) {
        if start - kept[kept.len() - 1] >= MIN_SLIDE_SECS {
            kept.push(start);
        }
    }
    kept
}

/// Starts at transcript pauses, for a lecture with no slide changes: the
/// first pause of at least [`PAUSE_SECS`] that comes [`MIN_PAUSE_SPAN_SECS`]
/// or more after the last start. `gaps` is `cue_gaps`' (cue start, silence
/// before it). Always begins at 0.
pub fn pause_starts(gaps: &[(u32, f32)], duration: u32) -> Vec<u32> {
    let mut starts: Vec<u32> = vec![0];
    for &(second, silence) in gaps {
        if silence < PAUSE_SECS || second >= duration {
            continue;
        }
        if second >= starts[starts.len() - 1] + MIN_PAUSE_SPAN_SECS {
            starts.push(second);
        }
    }
    starts
}

/// Each start runs to the next, the last to `duration`.
pub fn spans(starts: &[u32], duration: u32) -> Vec<Span> {
    starts
        .iter()
        .enumerate()
        .map(|(i, &start)| Span {
            start,
            end: starts.get(i + 1).copied().unwrap_or(duration).max(start),
        })
        .collect()
}
