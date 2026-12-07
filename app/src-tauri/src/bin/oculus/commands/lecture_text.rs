//! `oculus lecture search`: what lectures say, from their transcripts in
//! lecture time (`echo360::timeline::read_in_lecture_time`), with the
//! reference a reply cites a moment by. Nothing is written.

use std::collections::{HashMap, HashSet};

use crate::*;
use app_lib::db::store::TranscriptOnRecord;
use app_lib::lectures::chapters::parse_transcript;
use app_lib::lectures::search;
use app_lib::sources::echo360::timeline;

/// How many characters of a passage's text a hit prints.
const EXCERPT: usize = 260;

/// A recording with a transcript on record.
struct Recording {
    id: String,
    title: String,
    /// The day it was given, `YYYY-MM-DD`.
    date: String,
    code: Option<String>,
    /// `lectures.folder_rel`, the recording's folder from the library root.
    folder: Option<String>,
}

impl Recording {
    /// `<folder>#t=<from>-<to>`, the way a reply cites a moment.
    fn reference(&self, from: u32, to: u32) -> Option<String> {
        self.folder.as_ref().map(|f| format!("{f}#t={from}-{to}"))
    }
}

#[derive(Serialize)]
struct Hit {
    id: String,
    date: String,
    subject: Option<String>,
    title: String,
    /// Whole seconds of lecture time, the start rounded down and the end up.
    from: u32,
    to: u32,
    text: String,
    reference: Option<String>,
    score: f64,
}

impl Ctx {
    pub(crate) fn lecture_search(&self, args: &LectureSearchArgs) -> Result<(), String> {
        let pool = self.db().ok_or("lectures live in the database")?;
        let subject = args
            .subject
            .as_deref()
            .map(|s| self.one_subject(&pool, s))
            .transpose()?;
        let recordings = self.rt.block_on(recordings(&pool, subject))?;
        if recordings.is_empty() {
            return Err(format!(
                "no lecture{} has a transcript yet — a lecture sync (`oculus run -l`) fetches them",
                args.subject
                    .as_deref()
                    .map(|s| format!(" of {s}"))
                    .unwrap_or_default()
            ));
        }
        let ids: Vec<&str> = recordings.iter().map(|r| r.id.as_str()).collect();
        let mut texts = self.lecture_texts(&pool, &ids)?;

        let mut windows = Vec::new();
        let mut unreadable = 0;
        for (at, recording) in recordings.iter().enumerate() {
            match texts.remove(&recording.id) {
                Some(Ok(text)) => {
                    windows.extend(search::windows(at, &parse_transcript(&text)));
                }
                _ => unreadable += 1,
            }
        }
        if unreadable == recordings.len() {
            return Err(format!(
                "none of the {unreadable} transcript(s) on record is on disk — a lecture sync \
                 (`oculus run -l`) fetches them again"
            ));
        }
        if unreadable > 0 && !self.json {
            eprintln!(
                "{} {unreadable} of {} transcript(s) on record are missing from disk",
                paint("warning:", YELLOW),
                recordings.len()
            );
        }

        let found = self
            .rt
            .block_on(search::search(&windows, &args.query, args.limit))?;
        let hits: Vec<Hit> = found
            .into_iter()
            .map(|p| {
                let r = &recordings[p.lecture];
                let (from, to) = (p.start.floor() as u32, p.end.ceil() as u32);
                Hit {
                    id: r.id.clone(),
                    date: r.date.clone(),
                    subject: r.code.clone(),
                    title: r.title.clone(),
                    from,
                    to,
                    text: p.text,
                    reference: r.reference(from, to),
                    score: (p.score * 1000.0).round() / 1000.0,
                }
            })
            .collect();
        if self.json {
            return self.emit(&hits);
        }

        if hits.is_empty() {
            println!(
                "{}",
                paint(
                    &format!(
                        "no passage of {} recording(s) has those words — try others",
                        recordings.len() - unreadable
                    ),
                    DIM
                )
            );
            return Ok(());
        }
        for hit in &hits {
            println!(
                "{}  {}  {}  {}  {}",
                paint(short_id(&hit.id), BOLD),
                hit.date,
                paint(hit.subject.as_deref().unwrap_or("unknown subject"), DIM),
                hit.title,
                paint(
                    &format!("{}-{}", search::clock(hit.from), search::clock(hit.to)),
                    BOLD
                ),
            );
            println!("          {}", truncate(&hit.text, EXCERPT));
            if let Some(reference) = &hit.reference {
                println!("          {reference}");
            }
        }
        let first = &hits[0];
        println!(
            "\n{}",
            paint(
                &format!(
                    "read around a hit: oculus lecture read {} --from {} --to {}",
                    short_id(&first.id),
                    search::clock(first.from.saturating_sub(60)),
                    search::clock(first.to + 60)
                ),
                DIM
            )
        );
        Ok(())
    }

    /// The transcripts of `ids` in lecture time, or why each could not be
    /// read; an id with no transcript on record is absent.
    fn lecture_texts(
        &self,
        pool: &SqlitePool,
        ids: &[&str],
    ) -> Result<HashMap<String, Result<String, String>>, String> {
        let on_record = self.rt.block_on(transcripts_on_record(pool))?;
        let wanted: HashSet<&str> = ids.iter().copied().collect();
        Ok(timeline::read_in_lecture_time(
            &self.data_dir,
            &on_record,
            &wanted,
        ))
    }
}

/// The id as `oculus list -l` prints it; any unique prefix finds the lecture.
fn short_id(id: &str) -> &str {
    id.get(..8).unwrap_or(id)
}

/// Every transcript on record. A database from before the intro columns has
/// converted none, so its transcripts read as saved.
async fn transcripts_on_record(pool: &SqlitePool) -> Result<Vec<TranscriptOnRecord>, String> {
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
async fn recordings(pool: &SqlitePool, subject: Option<i64>) -> Result<Vec<Recording>, String> {
    let rows = sqlx::query(
        "SELECT l.id, l.title, l.date, s.code, l.folder_rel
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

fn recording(row: &sqlx::sqlite::SqliteRow) -> Recording {
    let date: String = row.get("date");
    Recording {
        id: row.get("id"),
        title: row.get("title"),
        date: date.get(..10).unwrap_or(&date).to_string(),
        code: row.get("code"),
        folder: row.get("folder_rel"),
    }
}
