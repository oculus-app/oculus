//! Ranked windows into passages: a hit within [`NEAR`] seconds of a passage
//! already found in the same recording widens it and adds [`BONUS`] of its
//! score, so a stretch that keeps returning to the words outranks one lucky
//! window.

use super::windows::Window;

/// Seconds between two hits of one recording that still makes them one passage.
const NEAR: f64 = 45.0;

/// The share of a merged hit's score its passage gains.
const BONUS: f64 = 0.3;

/// A stretch of one recording, in lecture time.
#[derive(Debug, Clone, PartialEq)]
pub struct Passage {
    /// The caller's index for the recording.
    pub lecture: usize,
    pub start: f64,
    pub end: f64,
    /// Its best window's score plus [`BONUS`] of each merged one's.
    pub score: f64,
    /// The text of its best window.
    pub text: String,
}

/// `ranked` (index into `windows`, score; best first) merged into passages,
/// best first. Each hit joins the first passage it is near, in the order the
/// passages were found.
pub fn passages(windows: &[Window], ranked: &[(usize, f64)]) -> Vec<Passage> {
    let mut out: Vec<Passage> = Vec::new();
    for &(at, score) in ranked {
        let w = &windows[at];
        let near = out
            .iter_mut()
            .find(|p| p.lecture == w.lecture && w.start <= p.end + NEAR && w.end >= p.start - NEAR);
        match near {
            Some(p) => {
                p.start = p.start.min(w.start);
                p.end = p.end.max(w.end);
                p.score += score * BONUS;
            }
            None => out.push(Passage {
                lecture: w.lecture,
                start: w.start,
                end: w.end,
                score,
                text: w.text.clone(),
            }),
        }
    }
    // Stable, so equal scores keep the order bm25 gave them.
    out.sort_by(|a, b| b.score.total_cmp(&a.score));
    out
}
