//! Which timeline a saved transcript is on, and what converting it takes.
//!
//! Echo360's VTTs come two ways: some are timed to the whole download and
//! open with the intro's voice-over as cues, others are timed to the capture.
//! The voice-over is the institution's and the same in every lecture, so a
//! VTT whose opening words match it is timed to the file. ASR spells it a
//! little differently each time, so the match is a Jaccard similarity.

use std::collections::BTreeSet;
use std::path::Path;

use super::vtt::words_before;

/// Jaccard similarity at or above which two openings are the same voice-over.
/// Measured on 13 lectures, openings cut at 14.08 s: voice-overs match each
/// other at 0.63–1.0 (0.63 is one whose first lecture cue starts at 14.079 s,
/// inside the cut; the others 0.91–1.0); capture-timed ones nothing above 0.19.
pub const MATCH: f64 = 0.5;

/// Words a learned voice-over must hold: a copyright notice runs to about 30,
/// while two lectures opening on the same short greeting share far fewer.
pub const MIN_WORDS: usize = 12;

/// Who wrote a saved transcript, which sets what it was timed to.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Writer {
    /// `transcript.vtt`, as fetched from Echo360.
    Echo360,
    /// `<video>.vtt` beside `source1.mp4`, from our own transcription
    /// (`transcribe::vtt_path`), timed to that file.
    Transcription,
}

/// The writer a transcript's file name says; `None` for a name neither
/// gives, which is left alone.
pub fn writer_of(path: &Path) -> Option<Writer> {
    let name = path.file_name()?.to_str()?;
    if name == "transcript.vtt" {
        Some(Writer::Echo360)
    } else if name.ends_with(".mp4.vtt") {
        Some(Writer::Transcription)
    } else {
        None
    }
}

pub fn jaccard(a: &BTreeSet<String>, b: &BTreeSet<String>) -> f64 {
    let shared = a.intersection(b).count();
    let union = a.len() + b.len() - shared;
    if union == 0 {
        0.0
    } else {
        shared as f64 / union as f64
    }
}

/// The voice-over's words, from the best-matching pair of openings that
/// matches at [`MATCH`] and shares at least [`MIN_WORDS`]: the words both
/// heard, so neither's misheard or lecture words come with them.
pub fn learn(openings: &[&BTreeSet<String>]) -> Option<BTreeSet<String>> {
    let mut best: Option<(f64, usize, usize)> = None;
    for i in 0..openings.len() {
        for j in i + 1..openings.len() {
            let score = jaccard(openings[i], openings[j]);
            if score >= MATCH
                && openings[i].intersection(openings[j]).count() >= MIN_WORDS
                && best.is_none_or(|(b, _, _)| score > b)
            {
                best = Some((score, i, j));
            }
        }
    }
    let (_, i, j) = best?;
    Some(openings[i].intersection(openings[j]).cloned().collect())
}

/// An unmarked transcript on record.
#[derive(Debug, Clone)]
pub struct Pending {
    pub writer: Writer,
    /// `lectures.intro_secs`: the intro in the file on disk.
    pub intro_secs: Option<f64>,
    /// `lectures.echo_intro_secs`: the institution's whole intro.
    pub echo_intro_secs: Option<f64>,
    /// The file's opening, enough to hold the cues of the intro.
    pub head: String,
}

/// What a transcript needs.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Action {
    /// `vtt::to_lecture_time` with these seconds; 0 only marks it.
    Convert(f64),
    /// Not decidable yet: unmarked, read as lecture time, decided again by a
    /// later sync.
    Leave,
}

/// Each transcript's action, and the voice-over learned from two of them
/// when `reference` (the institution's saved one) is `None`.
///
/// - Our own transcription is timed to its file: back by `intro_secs`, the
///   intro left in that file. Not known yet, it waits.
/// - An Echo360 VTT with no intro stated (0) is only marked; not known yet
///   (NULL, the classroom page unread), it waits.
/// - Otherwise its opening is matched against the reference: a match is
///   timed to the whole download, so back by the whole stated intro whatever
///   the file on disk holds; no match is timed to the capture, and marked.
///   With no reference and no matching pair, it waits.
pub fn plan(
    pending: &[Pending],
    reference: Option<&BTreeSet<String>>,
) -> (Vec<Action>, Option<BTreeSet<String>>) {
    let openings: Vec<Option<(f64, BTreeSet<String>)>> = pending
        .iter()
        .map(|p| match (p.writer, p.echo_intro_secs) {
            (Writer::Echo360, Some(intro)) if intro > 0.0 => {
                Some((intro, words_before(&p.head, intro)))
            }
            _ => None,
        })
        .collect();
    let learned = match reference {
        Some(_) => None,
        None => learn(
            &openings
                .iter()
                .flatten()
                .map(|(_, w)| w)
                .collect::<Vec<_>>(),
        ),
    };
    let reference = reference.or(learned.as_ref());
    let actions = pending
        .iter()
        .zip(&openings)
        .map(|(p, opening)| match (p.writer, opening) {
            (Writer::Transcription, _) => p
                .intro_secs
                .map_or(Action::Leave, |s| Action::Convert(s.max(0.0))),
            (Writer::Echo360, Some((intro, words))) => match reference {
                Some(r) if jaccard(words, r) >= MATCH => Action::Convert(*intro),
                Some(_) => Action::Convert(0.0),
                None => Action::Leave,
            },
            (Writer::Echo360, None) => match p.echo_intro_secs {
                Some(_) => Action::Convert(0.0),
                None => Action::Leave,
            },
        })
        .collect();
    (actions, learned)
}
