use super::*;

#[test]
fn a_loud_run_is_one_change_and_a_change_within_8_s_joins_the_span_before() {
    // 100-101 is one dissolve; 145 comes 5 s after 140, so it joins 140's span.
    let diffs = [
        (0, 40.0),
        (50, 1.0),
        (100, 30.0),
        (101, 25.0),
        (140, 20.0),
        (145, 20.0),
        (300, 9.0),
    ];
    assert_eq!(slide_starts(&diffs, 600), vec![0, 100, 140, 300]);
}

#[test]
fn quiet_seconds_and_seconds_past_the_end_start_nothing() {
    let diffs = [(30, 5.9), (90, 6.0), (700, 50.0)];
    assert_eq!(slide_starts(&diffs, 600), vec![0, 90]);
}

#[test]
fn pauses_cut_only_once_a_span_has_run_a_minute() {
    // (cue start, silence before it)
    let gaps = [(20, 3.0), (70, 1.0), (75, 2.5), (100, 4.0), (200, 2.0)];
    assert_eq!(pause_starts(&gaps, 600), vec![0, 75, 200]);
}

#[test]
fn each_span_runs_to_the_next_start_and_the_last_to_the_end() {
    assert_eq!(
        spans(&[0, 100, 140], 600),
        vec![
            Span { start: 0, end: 100 },
            Span {
                start: 100,
                end: 140
            },
            Span {
                start: 140,
                end: 600
            },
        ]
    );
    assert_eq!(spans(&[0], 0), vec![Span { start: 0, end: 0 }]);
}
