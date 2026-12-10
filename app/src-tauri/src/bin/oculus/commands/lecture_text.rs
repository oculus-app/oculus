//! `oculus lecture search` and `read`: what lectures say, from their
//! transcripts in lecture time (`echo360::timeline::read_in_lecture_time`),
//! with the reference a reply cites a moment by. Nothing is written.

use std::collections::{HashMap, HashSet};

use crate::*;
use app_lib::lectures::chapters::parse_transcript;
use app_lib::lectures::search;
use app_lib::sources::echo360::timeline;

/// How many characters of a passage's text a hit prints.
const EXCERPT: usize = 260;

impl Ctx {
    pub(crate) fn lecture_search(&self, args: &LectureSearchArgs) -> Result<(), String> {
        let pool = self.db().ok_or("lectures live in the database")?;
        let subject = args
            .subject
            .as_deref()
            .map(|s| self.one_subject(&pool, s))
            .transpose()?;
        let library = self
            .rt
            .block_on(search::load(&pool, &self.data_dir, subject))?;
        let (recordings, unreadable) = (&library.recordings, library.unreadable);
        if recordings.is_empty() {
            return Err(format!(
                "no lecture{} has a transcript yet — a lecture sync (`oculus run -l`) fetches them",
                args.subject
                    .as_deref()
                    .map(|s| format!(" of {s}"))
                    .unwrap_or_default()
            ));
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
            .block_on(search::search(&library.windows, &args.query, args.limit))?;
        let hits = library.hits(found);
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

    pub(crate) fn lecture_read(&self, args: &LectureReadArgs) -> Result<(), String> {
        let pool = self.db().ok_or("lectures live in the database")?;
        let (id, title, _, _, transcript) = self.one_lecture(&pool, &args.id)?;
        if transcript.is_none() {
            return Err(format!(
                "{title} has no transcript yet — a lecture sync (`oculus run -l`) fetches it"
            ));
        }
        let from = args.from.unwrap_or(0.0);
        let to = args.to.unwrap_or(f64::INFINITY);
        if to < from {
            return Err(format!(
                "--to ({}) is before --from ({})",
                search::clock(to as u32),
                search::clock(from as u32)
            ));
        }
        let recording = self.rt.block_on(search::one_recording(&pool, &id))?;
        let text = self
            .lecture_texts(&pool, &[id.as_str()])?
            .remove(&id)
            .ok_or_else(|| format!("{title} has no transcript on record"))?
            .map_err(|e| format!("{title}'s transcript could not be read: {e}"))?;
        let cues = parse_transcript(&text);
        let Some(last) = cues.last() else {
            return Err(format!("{title}'s transcript has no cues"));
        };
        let length = f64::from(last.end);
        let shown: Vec<_> = cues
            .iter()
            .filter(|c| f64::from(c.end) > from && f64::from(c.start) <= to)
            .collect();
        if shown.is_empty() {
            return Err(format!(
                "no cue of {title} between {} and {} — its transcript runs to {}",
                search::clock(from as u32),
                if to.is_finite() {
                    search::clock(to as u32)
                } else {
                    "the end".into()
                },
                search::clock(length.ceil() as u32)
            ));
        }

        if self.json {
            #[derive(Serialize)]
            struct Cue<'a> {
                start: f64,
                end: f64,
                text: &'a str,
            }
            #[derive(Serialize)]
            struct Out<'a> {
                id: &'a str,
                date: &'a str,
                subject: Option<&'a str>,
                title: &'a str,
                folder: Option<&'a str>,
                cues: Vec<Cue<'a>>,
            }
            let millis = |s: f32| (f64::from(s) * 1000.0).round() / 1000.0;
            return self.emit(&Out {
                id: &id,
                date: &recording.date,
                subject: recording.code.as_deref(),
                title: &recording.title,
                folder: recording.folder.as_deref(),
                cues: shown
                    .iter()
                    .map(|c| Cue {
                        start: millis(c.start),
                        end: millis(c.end),
                        text: &c.text,
                    })
                    .collect(),
            });
        }

        println!(
            "{}  {}  {}",
            paint(&recording.title, BOLD),
            recording.date,
            paint(recording.code.as_deref().unwrap_or("unknown subject"), DIM)
        );
        for cue in &shown {
            println!(
                "{} {}",
                paint(&format!("[{}]", search::clock(cue.start as u32)), DIM),
                cue.text
            );
        }
        let first = shown[0].start.floor() as u32;
        let end = shown[shown.len() - 1].end.ceil() as u32;
        if let Some(reference) = recording.reference(first, end) {
            println!(
                "\n{}",
                paint(
                    &format!("cite a moment as {reference}, narrowed to the seconds that say it"),
                    DIM
                )
            );
        }
        Ok(())
    }

    /// The transcripts of `ids` in lecture time, or why each could not be
    /// read; an id with no transcript on record is absent.
    fn lecture_texts(
        &self,
        pool: &SqlitePool,
        ids: &[&str],
    ) -> Result<HashMap<String, Result<String, String>>, String> {
        let on_record = self.rt.block_on(search::transcripts_on_record(pool))?;
        let wanted: HashSet<&str> = ids.iter().copied().collect();
        Ok(timeline::read_in_lecture_time(
            &self.data_dir,
            &on_record,
            &wanted,
        ))
    }
}

/// The id as `oculus list -l` prints it; any unique prefix finds the lecture.
pub(crate) fn short_id(id: &str) -> &str {
    id.get(..8).unwrap_or(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lecture(args: &[&str]) -> LectureAction {
        let cli = Cli::try_parse_from([&["oculus", "lecture"], args].concat()).unwrap();
        let Some(Command::Lecture { action }) = cli.command else {
            panic!("expected a lecture command");
        };
        action
    }

    #[test]
    fn search_takes_words_a_subject_and_a_count() {
        let LectureAction::Search(a) = lecture(&["search", "phase kickback", "-s", "MULT20015"])
        else {
            panic!("expected search");
        };
        assert_eq!(
            (a.query.as_str(), a.subject.as_deref(), a.limit),
            ("phase kickback", Some("MULT20015"), 8)
        );
        let LectureAction::Search(a) = lecture(&["search", "x y", "-n", "3"]) else {
            panic!("expected search");
        };
        assert_eq!(a.limit, 3);
    }

    #[test]
    fn read_takes_from_and_to_as_seconds_or_a_clock() {
        let LectureAction::Read(a) =
            lecture(&["read", "0d7d731c", "--from", "24:05", "--to", "1:02:10"])
        else {
            panic!("expected read");
        };
        assert_eq!(
            (a.id.as_str(), a.from, a.to),
            ("0d7d731c", Some(1445.0), Some(3730.0))
        );
        let LectureAction::Read(a) = lecture(&["read", "0d7d731c", "--to", "90"]) else {
            panic!("expected read");
        };
        assert_eq!((a.from, a.to), (None, Some(90.0)));
        assert!(
            Cli::try_parse_from(["oculus", "lecture", "read", "x", "--from", "24:61"]).is_err()
        );
        assert!(Cli::try_parse_from(["oculus", "lecture", "read", "x", "--from"]).is_err());
    }

    #[test]
    fn an_agent_may_search_and_read() {
        for args in [
            &["oculus", "lecture", "search", "kickback"][..],
            &["oculus", "lecture", "read", "x"],
        ] {
            let cli = Cli::try_parse_from(args).unwrap();
            assert!(
                crate::agent_guard::check(cli.command.as_ref(), true).is_ok(),
                "{args:?}"
            );
        }
    }
}
