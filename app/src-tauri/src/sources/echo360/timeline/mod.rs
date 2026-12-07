//! A lecture has two timelines (`intro.rs`): lecture time starts where the
//! capture starts, and file time = lecture time + `intro_secs`. What a person
//! or a chat agent reads is lecture time; what was measured on the file (the
//! saved position, chapter rows, the found end) is stored in file time. Every
//! conversion goes through here; the TypeScript twin is
//! `app/src/lib/lectures/timeline.ts`.
//!
//! Saved lecture transcripts are in lecture time: a cue at t is spoken at
//! file time t + `intro_secs`.
//!
//! Echo360's VTTs and our own transcriptions come timed to other things, so
//! each is converted once when it is saved, or at the next lecture sync for
//! one already on disk, and marked so it never converts twice (`vtt`). Which
//! timeline an Echo360 VTT is on is judged from its opening words (`kind`).
//! A transcript that cannot be decided yet stays unmarked and reads as
//! lecture time. Readers that pair cues with the video go through
//! [`transcript_in_file_time`]; readers that cite from the text, and must not
//! write, through [`read_in_lecture_time`]. See docs/sync.md.

mod kind;
mod settle;
mod view;
mod vtt;

#[cfg(test)]
mod tests;

pub use settle::{record_transcript, save_transcript, settle_transcripts};
pub use view::read_in_lecture_time;
pub use vtt::MARKER;

use crate::db::store::Chapter;

/// Seconds of intro before lecture time 0 in a lecture's file: its
/// `intro_secs`, with NULL read as 0.
pub fn intro(intro_secs: Option<f64>) -> f64 {
    intro_secs.filter(|s| s.is_finite()).unwrap_or(0.0).max(0.0)
}

/// Where lecture time `secs` is in the lecture's file.
pub fn file_time(secs: f64, intro_secs: Option<f64>) -> f64 {
    secs + intro(intro_secs)
}

/// Lecture time at file time `secs`; the intro reads as lecture 0.
pub fn lecture_time(secs: f64, intro_secs: Option<f64>) -> f64 {
    (secs - intro(intro_secs)).max(0.0)
}

/// A stored whole file second as the whole lecture second a clock shows,
/// rounded down as a transcript's timestamps are.
pub fn lecture_second(secs: u32, intro_secs: Option<f64>) -> u32 {
    lecture_time(f64::from(secs), intro_secs).floor() as u32
}

/// A lecture's stored chapters with their starts in lecture time; the first
/// starts at lecture 0.
pub fn chapters_in_lecture_time(chapters: Vec<Chapter>, intro_secs: Option<f64>) -> Vec<Chapter> {
    chapters
        .into_iter()
        .map(|c| Chapter {
            start_seconds: lecture_second(c.start_seconds, intro_secs),
            ..c
        })
        .collect()
}

/// The whole seconds stored rows on the file's timeline move by when the
/// file's intro goes from `from` to `to`; nothing when `from` was not known,
/// since rows made then were measured on the same file.
pub fn file_shift(from: Option<f64>, to: f64) -> i64 {
    match from {
        Some(_) => (intro(Some(to)) - intro(from)).round() as i64,
        None => 0,
    }
}

/// A saved transcript with every cue moved onto its lecture's file timeline,
/// for readers that pair cues with the video's frames or clock.
pub fn transcript_in_file_time(vtt: &str, intro_secs: Option<f64>) -> String {
    vtt::shifted(vtt, file_time(0.0, intro_secs))
}
