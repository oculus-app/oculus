//! Saved lecture transcripts are in lecture time: a cue at t is spoken at
//! file time t + `intro_secs` (`intro.rs` has the two timelines).
//!
//! Echo360's VTTs and our own transcriptions come timed to other things, so
//! each is converted once when it is saved, or at the next lecture sync for
//! one already on disk, and marked so it never converts twice (`vtt`). Which
//! timeline an Echo360 VTT is on is judged from its opening words (`kind`).
//! A transcript that cannot be decided yet stays unmarked and reads as
//! lecture time. Readers that pair cues with the video go through
//! [`transcript_in_file_time`]. See docs/sync.md.

mod kind;
mod settle;
mod vtt;

#[cfg(test)]
mod tests;

pub use settle::{record_transcript, save_transcript, settle_transcripts};
pub use vtt::MARKER;

/// Seconds of intro before lecture time 0 in a lecture's file: its
/// `intro_secs`, with NULL read as 0.
pub fn intro(intro_secs: Option<f64>) -> f64 {
    intro_secs.filter(|s| s.is_finite()).unwrap_or(0.0).max(0.0)
}

/// Where lecture time `secs` is in the lecture's file.
pub fn file_time(secs: f64, intro_secs: Option<f64>) -> f64 {
    secs + intro(intro_secs)
}

/// A saved transcript with every cue moved onto its lecture's file timeline,
/// for readers that pair cues with the video's frames or clock.
pub fn transcript_in_file_time(vtt: &str, intro_secs: Option<f64>) -> String {
    vtt::shifted(vtt, file_time(0.0, intro_secs))
}
