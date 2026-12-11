use std::collections::BTreeSet;
use std::path::Path;

use super::kind::{jaccard, learn, plan, writer_of, Action, Pending, Writer};
use super::vtt::{is_lecture_time, shifted, to_lecture_time, words_before};
use super::{
    chapters_in_lecture_time, file_shift, file_time, intro, lecture_second, lecture_time,
    transcript_in_file_time, MARKER,
};
use crate::db::store::{Chapter, TranscriptOnRecord};

const INTRO: f64 = 14.08;

/// Shaped like a 2024–25 Echo360 VTT: CRLF, voice tags, a `NOTE CONF` after
/// each cue, five voice-over cues from 0.009 s, the last running past the
/// intro, then the lecture.
fn file_timed(voice_over: [&str; 5]) -> String {
    let cue = |from: &str, to: &str, who: u8, text: &str| {
        format!("{from} --> {to}\r\n<v Speaker {who}>{text}\r\n\r\nNOTE CONF {{\"raw\":[99,99]}}\r\n\r\n")
    };
    let mut vtt = "WEBVTT\r\n\r\n".to_string();
    let times = [
        ("00:00:00.009", "00:00:02.960"),
        ("00:00:02.970", "00:00:06.510"),
        ("00:00:06.519", "00:00:08.699"),
        ("00:00:08.760", "00:00:10.510"),
        ("00:00:10.520", "00:00:14.149"),
    ];
    for ((from, to), text) in times.iter().zip(voice_over) {
        vtt.push_str(&cue(from, to, 0, text));
    }
    vtt.push_str(&cue("00:00:31.940", "00:00:34.650", 1, "Testing, testing."));
    vtt.push_str(&cue(
        "00:01:00.000",
        "00:01:02.500",
        1,
        "Today we start on limits.",
    ));
    vtt
}

const VOICE_OVER: [&str; 5] = [
    "This material is made available to you by or on",
    "behalf of the institution under section 113 P",
    "of the Copyright Act 1968.",
    "It may be subject to copyright.",
    "For more information, visit the Copyright website.",
];

/// The same voice-over as ASR heard it in another lecture.
const VOICE_OVER_AGAIN: [&str; 5] = [
    "This material is made available to you by or on",
    "behalf of the institution under section 113P",
    "of the Copyright Act 1968.",
    "It may be subject to copyright.",
    "For more information visit the copyright website.",
];

/// A 2026 VTT: no voice-over, timed to the capture.
fn capture_timed(opening: &str) -> String {
    format!(
        "WEBVTT\r\n\r\n00:00:01.659 --> 00:00:03.519\r\n<v Speaker 0>{opening}\r\n\r\n\
         NOTE CONF {{\"raw\":[39,18]}}\r\n\r\n00:00:20.000 --> 00:00:22.000\r\n\
         <v Speaker 0>So, recursion.\r\n"
    )
}

#[derive(Debug, PartialEq)]
struct Cue {
    start: f64,
    end: f64,
    text: String,
}

/// The cues as `parseVtt` reads them: a block with a `-->` line is a cue,
/// any other block (the header, a NOTE) is skipped.
fn parse_transcript(vtt: &str) -> Vec<Cue> {
    let secs = |s: &str| {
        let parts: Vec<f64> = s.trim().split(':').map(|p| p.parse().unwrap()).collect();
        parts.iter().fold(0.0, |acc, p| acc * 60.0 + p)
    };
    vtt.replace("\r\n", "\n")
        .split("\n\n")
        .filter_map(|block| {
            let mut lines = block.trim().lines();
            let timing = lines.by_ref().find(|l| l.contains(" --> "))?;
            let (start, end) = timing.split_once(" --> ")?;
            let end = end.split_whitespace().next()?;
            Some(Cue {
                start: secs(start),
                end: secs(end),
                text: lines.collect::<Vec<_>>().join(" "),
            })
        })
        .collect()
}

fn set(words: &[&str]) -> BTreeSet<String> {
    words.iter().map(|w| w.to_string()).collect()
}

#[test]
fn the_opening_is_lowercase_words_without_voice_tags() {
    let words = words_before(&file_timed(VOICE_OVER), INTRO);
    assert!(words.contains("113") && words.contains("p") && words.contains("1968"));
    assert!(words.contains("this") && words.contains("copyright"));
    assert!(
        !words.contains("speaker") && !words.contains("v"),
        "tags are dropped"
    );
    assert!(
        !words.contains("testing"),
        "a cue from 14.08 s on is not the opening"
    );
    assert!(!words.contains("conf") && !words.contains("raw"));
    assert_eq!(
        words_before(&capture_timed("So you'll have an adjustment"), INTRO),
        set(&["so", "you", "ll", "have", "an", "adjustment"])
    );
}

#[test]
fn openings_match_by_jaccard() {
    let a = words_before(&file_timed(VOICE_OVER), INTRO);
    let b = words_before(&file_timed(VOICE_OVER_AGAIN), INTRO);
    let c = words_before(&capture_timed("So you'll have an adjustment"), INTRO);
    assert!(jaccard(&a, &b) >= super::kind::MATCH, "{}", jaccard(&a, &b));
    assert!(jaccard(&a, &c) < 0.2);
    assert_eq!(jaccard(&BTreeSet::new(), &BTreeSet::new()), 0.0);
}

#[test]
fn a_matching_pair_teaches_the_words_both_heard() {
    let a = words_before(&file_timed(VOICE_OVER), INTRO);
    let b = words_before(&file_timed(VOICE_OVER_AGAIN), INTRO);
    let c = words_before(&capture_timed("So you'll have an adjustment"), INTRO);
    let learned = learn(&[&c, &a, &b]).unwrap();
    assert!(learned.contains("material") && learned.contains("1968"));
    assert!(
        !learned.contains("113p") && !learned.contains("p"),
        "only words both heard"
    );
    assert_eq!(learn(&[&a, &c]), None);
    assert_eq!(learn(&[&a]), None);
}

fn echo(vtt: String, echo_intro: Option<f64>) -> Pending {
    Pending {
        writer: Writer::Echo360,
        intro_secs: echo_intro,
        echo_intro_secs: echo_intro,
        head: vtt.replace("\r\n", "\n"),
    }
}

#[test]
fn without_a_reference_a_pair_decides_and_a_lone_vtt_waits() {
    let lone = [echo(file_timed(VOICE_OVER), Some(INTRO))];
    assert_eq!(plan(&lone, None), (vec![Action::Leave], None));

    let pending = [
        echo(file_timed(VOICE_OVER), Some(INTRO)),
        echo(capture_timed("So you'll have an adjustment"), Some(INTRO)),
        echo(file_timed(VOICE_OVER_AGAIN), Some(INTRO)),
    ];
    let (actions, learned) = plan(&pending, None);
    assert_eq!(
        actions,
        [
            Action::Convert(INTRO),
            Action::Convert(0.0),
            Action::Convert(INTRO)
        ]
    );
    assert!(learned.unwrap().contains("copyright"));

    let captures = [
        echo(capture_timed("So you'll have an adjustment"), Some(INTRO)),
        echo(capture_timed("Right, good morning everyone"), Some(INTRO)),
    ];
    assert_eq!(plan(&captures, None), (vec![Action::Leave; 2], None));
}

#[test]
fn two_lectures_opening_on_one_greeting_teach_nothing() {
    let greeting = "Good afternoon everyone, welcome back";
    let pending = [
        echo(capture_timed(greeting), Some(INTRO)),
        echo(capture_timed(greeting), Some(INTRO)),
    ];
    let words = words_before(&pending[0].head, INTRO);
    assert!(jaccard(&words, &words_before(&pending[1].head, INTRO)) >= super::kind::MATCH);
    assert_eq!(plan(&pending, None), (vec![Action::Leave; 2], None));
}

#[test]
fn a_saved_reference_judges_a_single_vtt() {
    let reference = learn(&[
        &words_before(&file_timed(VOICE_OVER), INTRO),
        &words_before(&file_timed(VOICE_OVER_AGAIN), INTRO),
    ])
    .unwrap();
    let one = [echo(file_timed(VOICE_OVER_AGAIN), Some(INTRO))];
    assert_eq!(
        plan(&one, Some(&reference)),
        (vec![Action::Convert(INTRO)], None)
    );
    let one = [echo(
        capture_timed("So you'll have an adjustment"),
        Some(INTRO),
    )];
    assert_eq!(
        plan(&one, Some(&reference)),
        (vec![Action::Convert(0.0)], None)
    );
}

#[test]
fn no_intro_only_marks_and_an_unknown_one_waits() {
    let pending = [
        echo(file_timed(VOICE_OVER), Some(0.0)),
        echo(file_timed(VOICE_OVER), None),
    ];
    assert_eq!(
        plan(&pending, None).0,
        [Action::Convert(0.0), Action::Leave]
    );
}

#[test]
fn an_old_cut_file_takes_the_whole_intro_off_echo360s_and_the_leftover_off_ours() {
    let reference = words_before(&file_timed(VOICE_OVER), INTRO);
    let leftover = Some(4.07);
    let pending = [
        Pending {
            intro_secs: leftover,
            ..echo(file_timed(VOICE_OVER), Some(INTRO))
        },
        Pending {
            writer: Writer::Transcription,
            ..echo(file_timed(VOICE_OVER), Some(INTRO))
        },
        Pending {
            writer: Writer::Transcription,
            intro_secs: leftover,
            ..echo(file_timed(VOICE_OVER), Some(INTRO))
        },
        Pending {
            writer: Writer::Transcription,
            intro_secs: None,
            ..echo(file_timed(VOICE_OVER), Some(INTRO))
        },
    ];
    assert_eq!(
        plan(&pending, Some(&reference)).0,
        [
            Action::Convert(INTRO),
            Action::Convert(INTRO),
            Action::Convert(4.07),
            Action::Leave
        ]
    );
}

#[test]
fn converting_drops_the_voice_over_by_midpoint_and_moves_the_rest_back() {
    let vtt = to_lecture_time(&file_timed(VOICE_OVER), INTRO);
    assert!(is_lecture_time(&vtt));
    assert!(vtt.starts_with(&format!("WEBVTT\n\n{MARKER}\n\n")));
    let cues = parse_transcript(&vtt);
    assert_eq!(cues.len(), 2, "all five voice-over cues go: {cues:?}");
    assert!((cues[0].start - 17.86).abs() < 1e-3, "{}", cues[0].start);
    assert!((cues[0].end - 20.57).abs() < 1e-3);
    assert!((cues[1].start - 45.92).abs() < 1e-3);
    assert!(!vtt.contains("Copyright"), "the voice-over's words go too");
    assert_eq!(
        vtt.matches("NOTE CONF").count(),
        2,
        "a dropped cue's NOTE CONF goes with it"
    );
    assert!(vtt.contains("<v Speaker 1>Testing, testing."));

    // A cue straddling the cut with its midpoint after it stays, clamped at 0.
    let straddling = "WEBVTT\n\n00:00:12.000 --> 00:00:18.000 align:start\nhello\n";
    let out = to_lecture_time(straddling, INTRO);
    assert!(
        out.contains("00:00:00.000 --> 00:00:03.920 align:start\nhello"),
        "{out}"
    );
}

#[test]
fn converting_twice_changes_nothing() {
    for (vtt, secs) in [
        (file_timed(VOICE_OVER), INTRO),
        (capture_timed("So you'll have an adjustment"), 0.0),
    ] {
        let once = to_lecture_time(&vtt, secs);
        assert_eq!(to_lecture_time(&once, secs), once);
        assert_eq!(
            to_lecture_time(&once, 3.0),
            once,
            "any seconds: it is marked"
        );
    }
}

#[test]
fn the_marker_is_found_after_a_header_of_several_lines_in_the_first_kb() {
    let vtt =
        "WEBVTT\r\nKind: captions\r\nLanguage: en\r\n\r\n00:00:20.000 --> 00:00:22.000\r\nhi\r\n";
    let marked = to_lecture_time(vtt, 0.0);
    assert!(marked.starts_with(&format!(
        "WEBVTT\nKind: captions\nLanguage: en\n\n{MARKER}\n\n"
    )));
    let long = marked + &"00:01:00.000 --> 00:01:01.000\nword\n\n".repeat(200);
    assert!(is_lecture_time(&long[..1024]));
    assert!(!is_lecture_time(&capture_timed("So")[..40]));
    assert!(
        !is_lecture_time(&format!(
            "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nhi\n\n{MARKER}\n"
        )),
        "only the block after the header counts"
    );
}

#[test]
fn marking_alone_keeps_every_cue_as_it_was() {
    let vtt = capture_timed("So you'll have an adjustment");
    let marked = to_lecture_time(&vtt, 0.0);
    assert_eq!(parse_transcript(&marked), parse_transcript(&vtt));
    assert!(marked.contains("00:00:01.659 --> 00:00:03.519"));
    let headless = to_lecture_time("00:00:01.000 --> 00:00:02.000\nhi\n", 0.0);
    assert!(headless.starts_with(&format!("WEBVTT\n\n{MARKER}\n\n")));
}

#[test]
fn our_own_transcription_loses_the_leftover() {
    let ours = "WEBVTT\n\n00:00:03.000 --> 00:00:05.000\nnotice\n\n\
                00:00:04.100 --> 00:00:09.000\nwelcome back\n";
    let cues = parse_transcript(&to_lecture_time(ours, 4.07));
    assert_eq!(cues.len(), 1);
    assert_eq!(cues[0].text, "welcome back");
    assert!((cues[0].start - 0.03).abs() < 1e-3);
    assert!((cues[0].end - 4.93).abs() < 1e-3);
}

#[test]
fn readers_put_lecture_time_back_on_the_file() {
    assert_eq!(intro(None), 0.0);
    assert_eq!(intro(Some(-1.0)), 0.0);
    assert_eq!(file_time(10.0, Some(4.07)), 14.07);
    assert_eq!(file_time(10.0, None), 10.0);

    let saved = to_lecture_time(&file_timed(VOICE_OVER), INTRO);
    // A whole download: the cue is back where Echo360 had it.
    let whole = parse_transcript(&transcript_in_file_time(&saved, Some(INTRO)));
    assert!((whole[0].start - 31.94).abs() < 1e-3);
    // An old cut file holding 4.07 s of intro: 10.01 s earlier than that.
    let cut = parse_transcript(&transcript_in_file_time(&saved, Some(4.07)));
    assert!((cut[0].start - 21.93).abs() < 1e-3);
    assert_eq!(transcript_in_file_time(&saved, None), saved);
    assert_eq!(shifted(&saved, 0.0), saved);
}

#[test]
fn a_transcripts_writer_is_its_file_name() {
    let dir = Path::new("/lib/courses/X/Course/Recordings/2026-01-01-a");
    assert_eq!(
        writer_of(&dir.join("transcript.vtt")),
        Some(Writer::Echo360)
    );
    assert_eq!(
        writer_of(&dir.join("source1.mp4.vtt")),
        Some(Writer::Transcription)
    );
    assert_eq!(writer_of(&dir.join("captions.vtt")), None);
}

async fn migrated_pool() -> sqlx::SqlitePool {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    for migration in crate::db::migrations::all() {
        sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
    }
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'SUBJ', 'S')")
        .execute(&pool)
        .await
        .unwrap();
    pool
}

async fn lecture(
    pool: &sqlx::SqlitePool,
    id: &str,
    path: &Path,
    intro_secs: Option<f64>,
    echo_intro_secs: Option<f64>,
) {
    sqlx::query(
        "INSERT INTO lectures (id, lesson_id, subject_id, title, date, transcript_path,
                               intro_secs, echo_intro_secs)
         VALUES (?1, ?1, 1, 'Lecture', '2024-03-01', ?2, ?3, ?4)",
    )
    .bind(id)
    .bind(path.to_string_lossy())
    .bind(intro_secs)
    .bind(echo_intro_secs)
    .execute(pool)
    .await
    .unwrap();
}

fn saved_words(data_dir: &Path) -> Vec<String> {
    crate::sources::institution::load(data_dir)
        .unwrap()
        .echo360_intro_words
}

#[tokio::test]
async fn a_sync_settles_transcripts_on_disk_once_and_learns_the_voice_over() {
    let dir = crate::test_support::Scratch::new("echo-timeline");
    crate::sources::institution::save(
        &dir,
        &crate::sources::institution::Institution {
            canvas: "https://canvas.example.edu".into(),
            login_path: "/login".into(),
            idp: Default::default(),
            sso_host: None,
            echo360_tool: None,
            ed_api: None,
            ed_region: None,
            exclude_code_prefixes: Vec::new(),
            echo360_intro_words: Vec::new(),
        },
    )
    .unwrap();
    let pool = migrated_pool().await;
    let file = |name: &str, folder: &str, body: &str| {
        let folder = dir.join(folder);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join(name), body).unwrap();
        folder.join(name)
    };
    let whole = file("transcript.vtt", "a", &file_timed(VOICE_OVER));
    let cut = file("transcript.vtt", "b", &file_timed(VOICE_OVER_AGAIN));
    let capture = file("transcript.vtt", "c", &capture_timed("So, adjustments"));
    let ours = file(
        "source1.mp4.vtt",
        "d",
        "WEBVTT\n\n00:00:03.000 --> 00:00:05.000\nnotice\n\n00:00:10.000 --> 00:00:12.000\nhi\n",
    );
    lecture(&pool, "whole", &whole, Some(INTRO), Some(INTRO)).await;
    lecture(&pool, "cut", &cut, Some(4.07), Some(INTRO)).await;
    lecture(&pool, "capture", &capture, Some(INTRO), Some(INTRO)).await;
    lecture(&pool, "ours", &ours, Some(4.07), Some(INTRO)).await;

    super::settle_transcripts(&pool, &dir).await.unwrap();
    let read = |p: &Path| std::fs::read_to_string(p).unwrap();
    for p in [&whole, &cut, &capture, &ours] {
        assert!(is_lecture_time(&read(p)), "{}", p.display());
    }
    // Both voice-overs go back by the whole intro, the cut file's included.
    assert!((parse_transcript(&read(&cut))[0].start - 17.86).abs() < 1e-3);
    assert!((parse_transcript(&read(&capture))[0].start - 1.659).abs() < 1e-3);
    let mine = parse_transcript(&read(&ours));
    assert_eq!(mine.len(), 1);
    assert!((mine[0].start - 5.93).abs() < 1e-3);
    let learned = saved_words(&dir);
    assert!(learned.contains(&"copyright".to_string()), "{learned:?}");

    let before: Vec<String> = [&whole, &cut, &capture, &ours]
        .iter()
        .map(|p| read(p))
        .collect();
    super::settle_transcripts(&pool, &dir).await.unwrap();
    let after: Vec<String> = [&whole, &cut, &capture, &ours]
        .iter()
        .map(|p| read(p))
        .collect();
    assert_eq!(before, after, "settling twice changes nothing");

    // A lone VTT saved later is judged against the saved voice-over.
    let later = dir.join("e");
    super::save_transcript(&pool, &dir, "whole", &later, file_timed(VOICE_OVER_AGAIN))
        .await
        .unwrap();
    let saved = read(&later.join("transcript.vtt"));
    assert!(is_lecture_time(&saved));
    assert!((parse_transcript(&saved)[0].start - 17.86).abs() < 1e-3);
    assert_eq!(saved_words(&dir), learned, "the reference is kept");
}

/// The real VTTs from whole downloads, when `OCULUS_WHOLE_VTTS` names their
/// folder: each is judged against the voice-over the rest teach. Run with
/// `--ignored --nocapture`.
#[test]
#[ignore]
fn real_vtts_split_by_their_opening() {
    let Ok(root) = std::env::var("OCULUS_WHOLE_VTTS") else {
        return;
    };
    let mut found = Vec::new();
    let mut stack = vec![std::path::PathBuf::from(root)];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if path.file_name().is_some_and(|n| n == "transcript.vtt") {
                found.push(path);
            }
        }
    }
    found.sort();
    let pending: Vec<Pending> = found
        .iter()
        .map(|p| echo(std::fs::read_to_string(p).unwrap(), Some(INTRO)))
        .collect();
    let (actions, learned) = plan(&pending, None);
    println!("learned {:?}", learned);
    for ((path, action), p) in found.iter().zip(&actions).zip(&pending) {
        let name = path
            .parent()
            .unwrap()
            .strip_prefix(path.ancestors().nth(3).unwrap());
        let Action::Convert(secs) = action else {
            panic!("{} undecided", name.unwrap().display());
        };
        let saved = to_lecture_time(&p.head, *secs);
        let (before, after) = (parse_transcript(&p.head), parse_transcript(&saved));
        println!(
            "{action:?}  {}  {} cue(s) dropped, first now {:.3} s",
            name.unwrap().display(),
            before.len() - after.len(),
            after[0].start
        );
    }
}

#[test]
fn lecture_time_is_file_time_less_the_intro_and_never_below_0() {
    assert_eq!(lecture_time(734.0, Some(INTRO)), 734.0 - INTRO);
    assert_eq!(
        lecture_time(10.0, Some(INTRO)),
        0.0,
        "the intro is lecture 0"
    );
    assert_eq!(lecture_time(734.0, None), 734.0, "an unknown intro reads 0");
    assert_eq!(lecture_time(734.0, Some(0.0)), 734.0);
    assert!((file_time(lecture_time(734.0, Some(INTRO)), Some(INTRO)) - 734.0).abs() < 1e-9);
    // Whole seconds round down, as a transcript's timestamps read.
    assert_eq!(lecture_second(734, Some(INTRO)), 719);
    assert_eq!(lecture_second(5, Some(INTRO)), 0);
    assert_eq!(lecture_second(734, None), 734);
}

#[test]
fn chapters_show_in_lecture_time_from_0() {
    let chapter = |start_seconds: u32, title: &str| Chapter {
        start_seconds,
        title: title.into(),
        summary: String::new(),
    };
    let stored = vec![chapter(0, "Admin"), chapter(734, "Entropy")];
    let shown = chapters_in_lecture_time(stored.clone(), Some(INTRO));
    assert_eq!(
        shown.iter().map(|c| c.start_seconds).collect::<Vec<_>>(),
        [0, 719]
    );
    assert_eq!(shown[1].title, "Entropy");
    assert_eq!(chapters_in_lecture_time(stored.clone(), None), stored);
}

#[test]
fn rows_move_by_a_known_intro_changing_and_not_by_a_first_measurement() {
    assert_eq!(
        file_shift(Some(4.07), INTRO),
        10,
        "a cut file downloaded whole"
    );
    assert_eq!(file_shift(Some(INTRO), 4.07), -10);
    assert_eq!(file_shift(Some(INTRO), INTRO), 0);
    assert_eq!(file_shift(Some(0.0), INTRO), 14);
    assert_eq!(
        file_shift(None, INTRO),
        0,
        "the same file, measured for the first time"
    );
}

fn on_record(id: &str, path: &Path, intro: Option<f64>, echo: Option<f64>) -> TranscriptOnRecord {
    TranscriptOnRecord {
        id: id.into(),
        path: path.to_string_lossy().into_owned(),
        intro_secs: intro,
        echo_intro_secs: echo,
    }
}

fn profile(data_dir: &Path, words: Vec<String>) {
    crate::sources::institution::save(
        data_dir,
        &crate::sources::institution::Institution {
            canvas: "https://canvas.example.edu".into(),
            login_path: "/login".into(),
            idp: Default::default(),
            sso_host: None,
            echo360_tool: None,
            ed_api: None,
            ed_region: None,
            exclude_code_prefixes: Vec::new(),
            echo360_intro_words: words,
        },
    )
    .unwrap();
}

#[test]
fn a_reader_gets_lecture_time_from_either_clock_and_writes_nothing() {
    let dir = crate::test_support::Scratch::new("echo-timeline-view");
    let file = |folder: &str, body: &str| {
        let folder = dir.join(folder);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("transcript.vtt"), body).unwrap();
        folder.join("transcript.vtt")
    };
    let marked_body = to_lecture_time(&file_timed(VOICE_OVER), INTRO);
    let marked = file("marked", &marked_body);
    let whole = file("whole", &file_timed(VOICE_OVER));
    let again = file("again", &file_timed(VOICE_OVER_AGAIN));
    let capture = file("capture", &capture_timed("So, adjustments"));
    let rows = [
        on_record("marked", &marked, Some(INTRO), Some(INTRO)),
        on_record("whole", &whole, Some(INTRO), Some(INTRO)),
        on_record("again", &again, Some(INTRO), Some(INTRO)),
        on_record("capture", &capture, Some(INTRO), Some(INTRO)),
        on_record("gone", &dir.join("gone/transcript.vtt"), None, None),
    ];
    let read = |wanted: &[&str]| {
        super::read_in_lecture_time(&dir, &rows, &wanted.iter().copied().collect())
    };
    let first = |text: &str| parse_transcript(text)[0].start;

    // No voice-over saved: the pair on record teaches it, as a settle would,
    // though only one of them is asked for.
    profile(&dir, Vec::new());
    let got = read(&["marked", "whole", "capture", "gone"]);
    assert_eq!(got.len(), 4);
    assert_eq!(
        got["marked"].as_deref().unwrap(),
        marked_body,
        "already in lecture time"
    );
    assert!((first(got["whole"].as_ref().unwrap()) - 17.86).abs() < 1e-3);
    assert!((first(got["capture"].as_ref().unwrap()) - 1.659).abs() < 1e-3);
    assert!(got["gone"].as_ref().unwrap_err().contains("gone"));

    // A lone file-timed VTT with nothing to learn from is read as saved,
    // which is how the player reads it until a sync decides it.
    let lone = super::read_in_lecture_time(&dir, &rows[1..2], &["whole"].into_iter().collect());
    assert!((first(lone["whole"].as_ref().unwrap()) - 0.009).abs() < 1e-3);

    // A saved voice-over judges it alone.
    profile(
        &dir,
        learn(&[
            &words_before(&file_timed(VOICE_OVER), INTRO),
            &words_before(&file_timed(VOICE_OVER_AGAIN), INTRO),
        ])
        .unwrap()
        .into_iter()
        .collect(),
    );
    let alone = super::read_in_lecture_time(&dir, &rows[1..2], &["whole"].into_iter().collect());
    assert!((first(alone["whole"].as_ref().unwrap()) - 17.86).abs() < 1e-3);

    let disk = |p: &Path| std::fs::read_to_string(p).unwrap();
    assert_eq!(disk(&whole), file_timed(VOICE_OVER), "nothing is written");
    assert_eq!(disk(&again), file_timed(VOICE_OVER_AGAIN));
    assert!(!is_lecture_time(&disk(&capture)));
}
