//! Transcript cues grouped into windows of about 30 s, the unit bm25 ranks.

use crate::lectures::chapters::TranscriptCue;

/// A window starts a new one once a cue starts this many seconds after the
/// window's first.
const SPAN: f64 = 30.0;

/// Consecutive cues of one recording, in lecture time.
#[derive(Debug, Clone, PartialEq)]
pub struct Window {
    /// The caller's index for the recording.
    pub lecture: usize,
    /// The first cue's start.
    pub start: f64,
    /// The last cue's end.
    pub end: f64,
    /// The cues' text, joined with spaces.
    pub text: String,
}

/// `cues` (one recording's, in order) as windows: each takes cues until one
/// starts [`SPAN`] or more after its first.
pub fn windows(lecture: usize, cues: &[TranscriptCue]) -> Vec<Window> {
    let mut out = Vec::new();
    let mut current: Vec<&TranscriptCue> = Vec::new();
    let flush = |current: &mut Vec<&TranscriptCue>, out: &mut Vec<Window>| {
        if let (Some(first), Some(last)) = (current.first(), current.last()) {
            out.push(Window {
                lecture,
                start: f64::from(first.start),
                end: f64::from(last.end),
                text: current
                    .iter()
                    .map(|c| c.text.as_str())
                    .collect::<Vec<_>>()
                    .join(" "),
            });
        }
        current.clear();
    };
    for cue in cues {
        if let Some(first) = current.first() {
            if f64::from(cue.start) - f64::from(first.start) >= SPAN {
                flush(&mut current, &mut out);
            }
        }
        current.push(cue);
    }
    flush(&mut current, &mut out);
    out
}
