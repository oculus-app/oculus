//! The library's transcripts as search windows, and a search over them for
//! the CLI and the app: which recordings have a transcript on record, their
//! text in lecture time, and a ranked passage as the hit both print.

use std::collections::HashSet;
use std::path::Path;

use serde::Serialize;
use sqlx::{Row, SqlitePool};

use super::{windows, Passage, Window};
use crate::db::store::{self, TranscriptOnRecord};
use crate::lectures::chapters::parse_transcript;
use crate::sources::echo360::timeline;

/// A recording with a transcript on record.
#[derive(Debug, Clone, PartialEq)]
pub struct Recording {
    pub id: String,
    pub subject_id: Option<i64>,
    pub title: String,
    /// The day it was given, `YYYY-MM-DD`.
    pub date: String,
    /// `lectures.date` as stored, with the time of day when it has one.
    pub at: String,
    pub code: Option<String>,
    /// `lectures.folder_rel`, the recording's folder from the library root.
    pub folder: Option<String>,
}

impl Recording {
    /// `<folder>#t=<from>-<to>`, the way a reply cites a moment.
    pub fn reference(&self, from: u32, to: u32) -> Option<String> {
        self.folder.as_ref().map(|f| format!("{f}#t={from}-{to}"))
    }
}

/// A passage and the recording it is in; what `oculus lecture search --json`
/// prints and the app's `search_lecture_text` returns.
#[derive(Debug, Serialize)]
pub struct Hit {
    pub id: String,
    pub date: String,
    /// The lecture's start as stored (ISO), which tells two lectures of one day apart.
    pub at: String,
    pub subject: Option<String>,
    pub title: String,
    /// Whole seconds of lecture time, the start rounded down and the end up.
    pub from: u32,
    pub to: u32,
    pub text: String,
    pub reference: Option<String>,
    pub score: f64,
}

/// The recordings in scope and the windows of every transcript that read.
pub struct Library {
    pub recordings: Vec<Recording>,
    pub windows: Vec<Window>,
    /// Recordings whose transcript is on record but not readable on disk.
    pub unreadable: usize,
}

impl Library {
    /// `found` (passages over `self.windows`) as hits.
    pub fn hits(&self, found: Vec<Passage>) -> Vec<Hit> {
        found
            .into_iter()
            .map(|p| {
                let r = &self.recordings[p.lecture];
                let (from, to) = (p.start.floor() as u32, p.end.ceil() as u32);
                Hit {
                    id: r.id.clone(),
                    date: r.date.clone(),
                    at: r.at.clone(),
                    subject: r.code.clone(),
                    title: r.title.clone(),
                    from,
                    to,
                    text: p.text,
                    reference: r.reference(from, to),
                    score: (p.score * 1000.0).round() / 1000.0,
                }
            })
            .collect()
    }
}

/// The transcripts on record of one subject or all, read in lecture time and
/// cut into windows. The file reads run on a blocking thread.
pub async fn load(
    pool: &SqlitePool,
    data_dir: &Path,
    subject: Option<i64>,
) -> Result<Library, String> {
    let recordings = recordings(pool, subject).await?;
    if recordings.is_empty() {
        return Ok(Library {
            recordings,
            windows: Vec::new(),
            unreadable: 0,
        });
    }
    let on_record = transcripts_on_record(pool).await?;
    read(recordings, on_record, data_dir).await
}

/// `recordings`' transcripts read and cut into windows; `on_record` is every
/// transcript on record, which the lecture-time reading needs whole.
pub(super) async fn read(
    recordings: Vec<Recording>,
    on_record: Vec<TranscriptOnRecord>,
    data_dir: &Path,
) -> Result<Library, String> {
    let ids: HashSet<String> = recordings.iter().map(|r| r.id.clone()).collect();
    let data_dir = data_dir.to_path_buf();
    let (recordings, windows, unreadable) = crate::runtime::blocking::run(move || {
        let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let mut texts = timeline::read_in_lecture_time(&data_dir, &on_record, &wanted);
        let mut all = Vec::new();
        let mut unreadable = 0;
        for (at, recording) in recordings.iter().enumerate() {
            match texts.remove(&recording.id) {
                Some(Ok(text)) => all.extend(windows(at, &parse_transcript(&text))),
                _ => unreadable += 1,
            }
        }
        Ok((recordings, all, unreadable))
    })
    .await?;
    Ok(Library {
        recordings,
        windows,
        unreadable,
    })
}

/// The best `n` passages of the transcripts for `query`, as the app wants
/// them: a query with no word left after the stop list, a scope with no
/// transcript and a library with none on disk are an empty list, not an
/// error. A failure to read the database or rank is still an error. It
/// searches the app's shared [`Cache`](super::cache::Cache).
pub async fn find(
    pool: &SqlitePool,
    data_dir: &Path,
    subject: Option<i64>,
    query: &str,
    n: usize,
) -> Result<Vec<Hit>, String> {
    super::cache::shared()
        .find(pool, data_dir, subject, query, n)
        .await
}

/// Every transcript on record. A database from before the intro columns has
/// converted none, so its transcripts read as saved.
pub async fn transcripts_on_record(pool: &SqlitePool) -> Result<Vec<TranscriptOnRecord>, String> {
    match store::transcripts_on_record(pool).await {
        Err(e) if e.contains("no such column") => {
            let rows: Vec<(String, String)> = sqlx::query_as(
                "SELECT id, transcript_path FROM lectures WHERE transcript_path IS NOT NULL",
            )
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;
            Ok(rows
                .into_iter()
                .map(|(id, path)| TranscriptOnRecord {
                    id,
                    path,
                    intro_secs: None,
                    echo_intro_secs: None,
                })
                .collect())
        }
        other => other,
    }
}

/// The recordings with a transcript on record, of one subject or all, by
/// date.
pub(super) async fn recordings(
    pool: &SqlitePool,
    subject: Option<i64>,
) -> Result<Vec<Recording>, String> {
    let rows = sqlx::query(
        "SELECT l.id, l.subject_id, l.title, l.date, s.code, l.folder_rel
           FROM lectures l LEFT JOIN subjects s ON s.id = l.subject_id
          WHERE l.transcript_path IS NOT NULL AND (?1 IS NULL OR l.subject_id = ?1)
          ORDER BY l.date, l.id",
    )
    .bind(subject)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(rows.iter().map(recording).collect())
}

/// One recording by id, with or without a transcript.
pub async fn one_recording(pool: &SqlitePool, id: &str) -> Result<Recording, String> {
    sqlx::query(
        "SELECT l.id, l.subject_id, l.title, l.date, s.code, l.folder_rel
           FROM lectures l LEFT JOIN subjects s ON s.id = l.subject_id
          WHERE l.id = ?1",
    )
    .bind(id)
    .fetch_one(pool)
    .await
    .map(|row| recording(&row))
    .map_err(|e| e.to_string())
}

fn recording(row: &sqlx::sqlite::SqliteRow) -> Recording {
    let date: String = row.get("date");
    Recording {
        id: row.get("id"),
        subject_id: row.get("subject_id"),
        title: row.get("title"),
        date: date.get(..10).unwrap_or(&date).to_string(),
        at: date,
        code: row.get("code"),
        folder: row.get("folder_rel"),
    }
}
