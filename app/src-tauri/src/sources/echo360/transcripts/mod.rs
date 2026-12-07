//! A lecture sync's transcripts: Echo360's captions for each synced lecture
//! with no transcript on record, saved through `timeline::save_transcript`.
//! The app's sync (`cache::sync_lectures`) and `oculus run -l` both run it
//! once the rows are saved. Captions Echo360 has not published yet are asked
//! for again at the next sync; nothing records that they were missing.

use std::collections::HashSet;
use std::path::Path;
use std::sync::Arc;

use sqlx::SqlitePool;

use super::timeline::save_transcript;
use super::Lecture;
use crate::db::store;

#[cfg(test)]
mod tests;

/// `media::transcript`'s error for a lecture whose captions are not published.
pub const NOT_READY: &str = "Echo360 has no transcript for this lecture yet";

/// Refusals in a row that mean the session itself has stopped working, not
/// one lecture being withheld. The syllabus was just read through the same
/// session, so fewer than this are each a lecture's failure.
const DEAD_AFTER: usize = 3;

/// A lecture's captions as Echo360 answers for them.
#[derive(Debug, PartialEq)]
pub enum Captions {
    Vtt(String),
    /// Not published yet: Echo360 answered 404, or with an empty file.
    NotReady,
}

#[derive(Debug, PartialEq)]
pub enum FetchError {
    /// 401 or 403: Echo360 turned the session away.
    Refused(u16),
    Failed(String),
}

impl std::fmt::Display for FetchError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            FetchError::Refused(code) => write!(f, "Echo360 refused the session (HTTP {code})"),
            FetchError::Failed(e) => f.write_str(e),
        }
    }
}

/// The transcript call's answer for an HTTP error status.
pub(super) fn captions_for_status(code: u16) -> Result<Captions, FetchError> {
    match code {
        404 => Ok(Captions::NotReady),
        401 | 403 => Err(FetchError::Refused(code)),
        _ => Err(FetchError::Failed(format!("Echo360 answered HTTP {code}"))),
    }
}

/// The transcript call's answer for a body it sent. Anything but a VTT is
/// refused, so a page in its place is never saved as the transcript.
pub(super) fn captions_from_body(body: String) -> Result<Captions, FetchError> {
    let head = body.trim_start_matches('\u{feff}').trim_start();
    if head.is_empty() {
        Ok(Captions::NotReady)
    } else if head.starts_with("WEBVTT") {
        Ok(Captions::Vtt(body))
    } else {
        Err(FetchError::Failed(
            "Echo360 answered with something other than a VTT".to_string(),
        ))
    }
}

/// A lecture the pass could not fetch or save.
#[derive(Debug, PartialEq)]
pub struct Failure {
    pub title: String,
    pub error: String,
}

/// What one pass did.
#[derive(Debug, Default, PartialEq)]
pub struct Tally {
    pub fetched: usize,
    pub not_ready: usize,
    pub failed: Vec<Failure>,
}

/// Fetch and save the transcript of each of a subject's synced `lectures`
/// whose row has none (an Echo360 one or our own transcription), one at a
/// time. `fetch` asks Echo360 for one lecture's captions; `progress(done,
/// total)` comes before each fetch and once at the end. A lecture that fails
/// is a `sync_log` warning and the pass goes on; a session refused
/// `DEAD_AFTER` times in a row stops it with an error.
pub async fn sync_transcripts<F>(
    pool: &SqlitePool,
    data_dir: &Path,
    subject_id: i64,
    lectures: &[Lecture],
    fetch: F,
    run_id: Option<i64>,
    progress: impl Fn(usize, usize) + Send,
) -> Result<Tally, String>
where
    F: Fn(&Lecture) -> Result<Captions, FetchError> + Send + Sync + 'static,
{
    let missing: HashSet<String> = store::lectures(pool, subject_id)
        .await?
        .into_iter()
        .filter(|row| !row.has_transcript)
        .map(|row| row.id)
        .collect();
    let wanted: Vec<&Lecture> = lectures
        .iter()
        .filter(|l| missing.contains(&l.id))
        .collect();
    let total = wanted.len();
    let fetch = Arc::new(fetch);
    let mut tally = Tally::default();
    let mut refused = 0;
    for (done, lecture) in wanted.iter().enumerate() {
        progress(done, total);
        let (ask, owned) = (Arc::clone(&fetch), (*lecture).clone());
        let answer = crate::runtime::blocking::run(move || Ok(ask(&owned))).await?;
        refused = match answer {
            Err(FetchError::Refused(_)) => refused + 1,
            _ => 0,
        };
        let error = match answer {
            Ok(Captions::NotReady) => {
                tally.not_ready += 1;
                continue;
            }
            Ok(Captions::Vtt(vtt)) => match save(pool, data_dir, &lecture.id, vtt).await {
                Ok(()) => {
                    tally.fetched += 1;
                    continue;
                }
                Err(e) => e,
            },
            Err(e) => e.to_string(),
        };
        if refused >= DEAD_AFTER {
            return Err(format!(
                "Echo360 stopped accepting this course's session: {error}"
            ));
        }
        let failure = Failure {
            title: lecture.title.clone(),
            error,
        };
        let line = format!(
            "Transcript of {} ({}): {}",
            failure.title,
            lecture.date.chars().take(10).collect::<String>(),
            failure.error
        );
        elog!("[oculus] warn: {line}");
        store::add_log(pool, "warning", &line, run_id).await.ok();
        tally.failed.push(failure);
    }
    if total > 0 {
        progress(total, total);
        elog!(
            "[oculus] echo360: transcripts: {} fetched, {} not published yet, {} failed",
            tally.fetched,
            tally.not_ready,
            tally.failed.len()
        );
    }
    Ok(tally)
}

/// Write a fetched VTT into the lecture's recording folder, which is chosen
/// now if this is the first thing in it.
async fn save(pool: &SqlitePool, data_dir: &Path, id: &str, vtt: String) -> Result<(), String> {
    let dir = store::recording_dir(pool, data_dir, id).await?;
    save_transcript(pool, data_dir, id, &dir, vtt).await?;
    Ok(())
}
