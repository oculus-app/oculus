use super::query::{matching, Words};
use super::*;
use crate::lectures::chapters::TranscriptCue;

fn cue(start: f32, end: f32, text: &str) -> TranscriptCue {
    TranscriptCue {
        start,
        end,
        text: text.into(),
    }
}

fn window(lecture: usize, start: f64, end: f64, text: &str) -> Window {
    Window {
        lecture,
        start,
        end,
        text: text.into(),
    }
}

#[test]
fn the_query_keeps_lowercase_words_less_the_stop_list_and_single_characters() {
    assert_eq!(
        terms("What did the lecturer say about the Phase-Kickback in Grover's algorithm? (2 qubits, O(n))"),
        ["phase", "kickback", "grover", "algorithm", "qubits"]
    );
    assert_eq!(
        terms("Explain the difference between TCP and UDP"),
        ["tcp", "udp"]
    );
    assert_eq!(terms("x86 vs ARM, 64 bit"), ["x86", "arm", "64", "bit"]);
    assert!(terms("what is it about?").is_empty());
    assert!(terms("").is_empty());
    // Accented letters split a word, as `[a-z0-9]+` over the lowercased query does.
    assert_eq!(terms("naïve Bayes"), ["na", "ve", "bayes"]);
}

#[test]
fn every_word_is_quoted_and_any_of_them_matches() {
    let t = vec!["near".to_string(), "and".to_string(), "qubit".to_string()];
    assert_eq!(matching(&t, Words::Any), "\"near\" OR \"and\" OR \"qubit\"");
}

#[test]
fn a_window_takes_cues_until_one_starts_30_s_after_its_first() {
    let cues = [
        cue(0.5, 4.0, "one"),
        cue(10.0, 14.0, "two"),
        cue(30.4, 33.0, "three"),
        cue(30.5, 34.0, "four"),
        cue(45.0, 50.0, "five"),
        cue(60.5, 62.0, "six"),
    ];
    let got = windows(3, &cues);
    assert_eq!(got.len(), 3);
    assert!(got.iter().all(|w| w.lecture == 3));
    // 30.4 is 29.9 s after 0.5, so it stays in the first window; 30.5 is
    // exactly 30 s after it and starts the second.
    assert_eq!(got[0].text, "one two three");
    assert_eq!((got[0].start, got[0].end), (0.5, 33.0));
    assert_eq!(
        (got[1].start, got[1].end, got[1].text.as_str()),
        (30.5, 50.0, "four five")
    );
    assert_eq!((got[2].start, got[2].text.as_str()), (60.5, "six"));
    assert!(windows(0, &[]).is_empty());
}

#[test]
fn hits_within_45_s_in_one_recording_merge_and_add_a_third_of_their_score() {
    let ws = [
        window(0, 0.0, 30.0, "first"),
        window(0, 75.0, 105.0, "45 s after the first"),
        window(0, 150.1, 180.0, "45.1 s after the second"),
        window(1, 31.0, 60.0, "another recording"),
    ];
    let ranked = [(0, 10.0), (3, 8.0), (1, 5.0), (2, 9.0)];
    let got = passages(&ws, &ranked);
    assert_eq!(got.len(), 3);
    assert_eq!(got[0].lecture, 0);
    assert_eq!((got[0].start, got[0].end), (0.0, 105.0));
    assert!((got[0].score - 11.5).abs() < 1e-9, "{}", got[0].score);
    assert_eq!(got[0].text, "first", "the best window's text");
    assert_eq!(
        (got[1].start, got[1].score),
        (150.1, 9.0),
        "too far to merge"
    );
    assert_eq!(
        (got[2].lecture, got[2].score),
        (1, 8.0),
        "never across recordings"
    );
}

#[test]
fn a_hit_joins_the_first_passage_it_is_near_and_widens_it() {
    let ws = [
        window(0, 100.0, 130.0, "a"),
        window(0, 200.0, 230.0, "b"),
        window(0, 150.0, 180.0, "between both"),
        window(0, 260.0, 290.0, "near the widened first"),
    ];
    let got = passages(&ws, &[(0, 4.0), (1, 3.0), (2, 2.0), (3, 1.0)]);
    // The third window is near both and joins the first, which then reaches
    // 180 and is near the fourth only through the second (230 + 45 > 260).
    assert_eq!(got.len(), 2);
    assert_eq!((got[0].start, got[0].end), (100.0, 180.0));
    assert!((got[0].score - 4.6).abs() < 1e-9);
    assert_eq!((got[1].start, got[1].end), (200.0, 290.0));
    assert!((got[1].score - 3.3).abs() < 1e-9);
}

#[tokio::test]
async fn search_ranks_by_bm25_over_stemmed_words_and_cuts_to_n() {
    let ws = [
        window(
            0,
            0.0,
            30.0,
            "today we look at sorting algorithms and their cost",
        ),
        window(
            0,
            30.0,
            60.0,
            "two qubits that are entangled cannot be written apart",
        ),
        window(
            1,
            0.0,
            30.0,
            "entanglement entanglement entanglement is the resource",
        ),
        window(1, 300.0, 330.0, "a word on the exam and the weekly quiz"),
    ];
    let got = search(&ws, "What is entanglement?", 8).await.unwrap();
    assert_eq!(got.len(), 2, "porter stemming finds `entangled` too");
    assert_eq!(got[0].lecture, 1);
    assert!(got[0].score > got[1].score && got[1].score > 0.0);
    assert_eq!(search(&ws, "entanglement", 1).await.unwrap().len(), 1);
    assert!(search(&ws, "photosynthesis", 8).await.unwrap().is_empty());
    assert!(search(&[], "entanglement", 8).await.unwrap().is_empty());
    let err = search(&ws, "what is it?", 8).await.unwrap_err();
    assert!(err.contains("nothing to search for"), "{err}");
}

#[tokio::test]
async fn fts5_operators_in_the_query_are_words() {
    let ws = [window(
        0,
        0.0,
        30.0,
        "search near the root and not the leaves",
    )];
    let got = search(&ws, "NEAR root AND leaves NOT", 8).await.unwrap();
    assert_eq!(got.len(), 1);
}

#[test]
fn times_read_as_seconds_or_a_clock() {
    assert_eq!(parse_clock("90").unwrap(), 90.0);
    assert_eq!(parse_clock("90.5").unwrap(), 90.5);
    assert_eq!(parse_clock("24:05").unwrap(), 1445.0);
    assert_eq!(parse_clock(" 1:02:10 ").unwrap(), 3730.0);
    assert_eq!(parse_clock("01:02:10.250").unwrap(), 3730.25);
    assert_eq!(
        parse_clock("75:00").unwrap(),
        4500.0,
        "the first part may pass 59"
    );
    for bad in [
        "", "24:60", "1:60:00", "1:2:3:4", "abc", "-5", "1.5:00", "24:", ":05", "1e3", "5.",
    ] {
        let err = parse_clock(bad).unwrap_err();
        assert!(err.contains("not a time"), "{bad}: {err}");
    }
}

#[test]
fn a_clock_is_mm_ss_under_an_hour_and_h_mm_ss_from_one() {
    assert_eq!(clock(0), "00:00");
    assert_eq!(clock(42), "00:42");
    assert_eq!(clock(1445), "24:05");
    assert_eq!(clock(3599), "59:59");
    assert_eq!(clock(3730), "1:02:10");
}
