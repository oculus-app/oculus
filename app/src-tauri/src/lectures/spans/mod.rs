//! Lecture spans: a downloaded lecture cut into stretches at its slide
//! changes, each stretch's slide frame embedded in the same space as PDF
//! pages, so search by meaning ranks lecture moments beside pages.
//!
//! Two steps, kept apart because only the second is billed. [`cut`] decodes
//! the slide stream (the chapters job's `detect`, so the room camera is never
//! read), cuts it where the slide changes, grabs one frame per stretch into
//! the recording's own `span-frames/` and stores the spans. A lecture whose
//! slide stream is dead is cut at transcript pauses instead, and those spans
//! carry no frame: a camera picture is not a slide. [`embed`] sends the
//! stored frames that have no vector in the current space through the embed
//! seam, one request at a time. The app cuts each lecture by itself once its
//! video downloads ([`auto`]); only the Index button or `oculus lecture spans
//! --embed` embeds. Measurements behind the cut rules are in
//! `docs/retrieval.md`.

pub mod auto;
pub mod commands;
mod cut;
mod frames;
mod run;
#[cfg(test)]
mod tests;

pub use cut::{pause_starts, slide_starts, spans, Span};
pub use run::{cut, embed, CutOutcome, EmbedOutcome};

/// A slide shown for less than this is a flick-through, merged into the
/// slide before it.
const MIN_SLIDE_SECS: u32 = 8;

/// A pause-cut span runs at least this long before the next pause may end it.
const MIN_PAUSE_SPAN_SECS: u32 = 60;

/// Frame width: the measurement's, wide enough for a slide's body text.
const SPAN_GRAB_WIDTH: u32 = 1280;

/// The frames' folder inside a recording folder. Not `frames/`, which each
/// chapters run sweeps, nor `frames/live/`, the dock's.
pub const FRAMES_DIR: &str = "span-frames";
