use chrono::{TimeZone, Utc};
use chrono_tz::Australia::Melbourne;

use super::*;

fn pinned_now() -> chrono::DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 10, 14, 0, 0, 0).unwrap()
}

fn fixture(name: &str) -> Vec<u8> {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("fixtures/ics")
        .join(name);
    std::fs::read(&path).unwrap_or_else(|e| panic!("reading {}: {e}", path.display()))
}

#[test]
fn google_fixture_parses_text_escapes_all_day_duration_and_skips_cancelled() {
    let feed = parse_at(
        &fixture("google.ics"),
        pinned_now(),
        LocalZone::Fixed(Melbourne),
    )
    .unwrap();
    assert_eq!(feed.cal_name.as_deref(), Some("Work shifts"));
    assert!(!feed.truncated);

    // 5 VEVENTs in fixture, 1 STATUS:CANCELLED -> 4 rows.
    assert_eq!(feed.events.len(), 4);

    let cafe = feed
        .events
        .iter()
        .find(|e| e.title == "Cafe shift")
        .unwrap();
    assert_eq!(cafe.start_at, "2026-10-14T06:00:00Z");
    assert_eq!(cafe.end_at.as_deref(), Some("2026-10-14T10:30:00Z"));
    assert!(!cafe.all_day);
    assert_eq!(cafe.location.as_deref(), Some("Lygon St, Carlton"));
    assert_eq!(
        cafe.description.as_deref(),
        Some("Evening cafe shift, close register; wipe benches.\nBring apron\\hat.")
    );
    assert_eq!(
        cafe.url.as_deref(),
        Some("https://roster.example.com/shifts/001")
    );

    // All-day single day in Melbourne AEDT (+11:00): 2026-10-18 00:00 -> 2026-10-17T13:00:00Z,
    // exclusive end 2026-10-19 00:00 -> 2026-10-18T13:00:00Z.
    let holiday = feed
        .events
        .iter()
        .find(|e| e.title == "Staff training day")
        .unwrap();
    assert!(holiday.all_day);
    assert_eq!(holiday.start_at, "2026-10-17T13:00:00Z");
    assert_eq!(holiday.end_at.as_deref(), Some("2026-10-18T13:00:00Z"));

    // Multi-day all-day event (3 days: Oct 20..23 exclusive).
    let brk = feed
        .events
        .iter()
        .find(|e| e.title == "Autumn break")
        .unwrap();
    assert!(brk.all_day);
    assert_eq!(brk.start_at, "2026-10-19T13:00:00Z");
    assert_eq!(brk.end_at.as_deref(), Some("2026-10-22T13:00:00Z"));

    // Empty SUMMARY becomes "(No title)" and DURATION:PT1H30M computes end_at.
    let untitled = feed
        .events
        .iter()
        .find(|e| e.title == "(No title)")
        .unwrap();
    assert_eq!(untitled.start_at, "2026-10-16T02:00:00Z");
    assert_eq!(untitled.end_at.as_deref(), Some("2026-10-16T03:30:00Z"));

    assert!(!feed.events.iter().any(|e| e.title == "Cancelled shift"));
}

#[test]
fn outlook_fixture_resolves_windows_vtimezone_across_dst_and_floating_times() {
    let feed = parse_at(
        &fixture("outlook.ics"),
        pinned_now(),
        LocalZone::Fixed(Melbourne),
    )
    .unwrap();
    assert_eq!(feed.cal_name.as_deref(), Some("Team Calendar"));
    assert!(!feed.truncated);

    // 3 weekly standups across the Oct 4 2026 DST transition (+10:00 -> +11:00)
    // + 1 floating local reminder.
    let standups: Vec<_> = feed
        .events
        .iter()
        .filter(|e| e.title == "Weekly standup")
        .collect();
    assert_eq!(standups.len(), 3);
    // Sep 28 09:30 AEST (+10:00) -> Sep 27 23:30Z
    assert_eq!(standups[0].start_at, "2026-09-27T23:30:00Z");
    assert_eq!(standups[0].end_at.as_deref(), Some("2026-09-28T00:00:00Z"));
    // Oct 5 09:30 AEDT (+11:00) -> Oct 4 22:30Z
    assert_eq!(standups[1].start_at, "2026-10-04T22:30:00Z");
    assert_eq!(standups[1].end_at.as_deref(), Some("2026-10-04T23:00:00Z"));
    // Oct 12 09:30 AEDT (+11:00) -> Oct 11 22:30Z
    assert_eq!(standups[2].start_at, "2026-10-11T22:30:00Z");

    // Floating 2026-10-15 14:00 in Melbourne (+11:00) -> 2026-10-15T03:00:00Z, +45m.
    let reminder = feed
        .events
        .iter()
        .find(|e| e.title == "Local reminder")
        .unwrap();
    assert_eq!(reminder.start_at, "2026-10-15T03:00:00Z");
    assert_eq!(reminder.end_at.as_deref(), Some("2026-10-15T03:45:00Z"));
}

fn starts_of<'a>(feed: &'a ParsedFeed, title: &str) -> Vec<&'a str> {
    feed.events
        .iter()
        .filter(|e| e.title == title)
        .map(|e| e.start_at.as_str())
        .collect()
}

#[test]
fn a_utc_until_is_a_real_instant_for_embedded_and_floating_rules() {
    let feed = parse_at(
        &fixture("outlook.ics"),
        pinned_now(),
        LocalZone::Fixed(Melbourne),
    )
    .unwrap();
    // UNTIL=20261025T223000Z is Mon 26 Oct 09:30 AEDT, the last occurrence.
    assert_eq!(
        starts_of(&feed, "Planning sync"),
        [
            "2026-10-11T22:30:00Z",
            "2026-10-18T22:30:00Z",
            "2026-10-25T22:30:00Z"
        ]
    );
    // Floating Mon 07:00; UNTIL=20261025T200000Z is 26 Oct 07:00 in Melbourne.
    assert_eq!(
        starts_of(&feed, "Gym"),
        [
            "2026-10-11T20:00:00Z",
            "2026-10-18T20:00:00Z",
            "2026-10-25T20:00:00Z"
        ]
    );
}

#[test]
fn a_floating_or_date_until_is_wall_clock_in_the_rules_zone() {
    let feed = parse_at(
        &fixture("timetable.ics"),
        pinned_now(),
        LocalZone::Fixed(Melbourne),
    )
    .unwrap();
    // UNTIL=20261026T200000 is 26 Oct 20:00 in New York, not UTC.
    assert_eq!(
        starts_of(&feed, "Exchange office hour"),
        [
            "2026-10-13T00:00:00Z",
            "2026-10-20T00:00:00Z",
            "2026-10-27T00:00:00Z"
        ]
    );
    // UNTIL=20261019 ends with 19 Oct in Melbourne: 12..19 Oct, 8 days.
    let daily = starts_of(&feed, "Daily check-in");
    assert_eq!(daily.len(), 8);
    assert_eq!(daily.last(), Some(&"2026-10-18T22:00:00Z"));
}

#[test]
fn timetable_fixture_handles_tzid_exdate_rdate_recurrence_id_and_custom_vtimezone() {
    let feed = parse_at(
        &fixture("timetable.ics"),
        pinned_now(),
        LocalZone::Fixed(Melbourne),
    )
    .unwrap();
    assert_eq!(feed.cal_name.as_deref(), Some("Semester Timetable"));
    assert!(!feed.truncated);

    // Master RRULE COUNT=5 (Sep 21, Sep 28, Oct 5, Oct 12, Oct 19)
    // - EXDATE drops Oct 5
    // - RDATE adds Oct 7 15:00 AEDT (04:00Z)
    // - RECURRENCE-ID replaces Oct 12 10:00 with moved Oct 13 14:00 AEDT (03:00Z)
    let lectures: Vec<_> = feed
        .events
        .iter()
        .filter(|e| e.title.starts_with("COMP30027 Lecture 1"))
        .collect();
    assert_eq!(lectures.len(), 5);

    let starts: Vec<&str> = lectures.iter().map(|e| e.start_at.as_str()).collect();
    // Sep 21 10:00 AEST = 00:00Z; Sep 28 10:00 AEST = 00:00Z;
    // Oct 7 15:00 AEDT = 04:00Z (RDATE);
    // Oct 13 14:00 AEDT = 03:00Z (RECURRENCE-ID moved);
    // Oct 19 10:00 AEDT = Oct 18 23:00Z.
    assert_eq!(
        starts,
        vec![
            "2026-09-21T00:00:00Z",
            "2026-09-28T00:00:00Z",
            "2026-10-07T04:00:00Z",
            "2026-10-13T03:00:00Z",
            "2026-10-18T23:00:00Z",
        ]
    );
    let moved = lectures
        .iter()
        .find(|e| e.start_at == "2026-10-13T03:00:00Z")
        .unwrap();
    assert_eq!(moved.title, "COMP30027 Lecture 1 (Moved)");
    assert_eq!(moved.location.as_deref(), Some("Theatre C202"));

    // Custom/CampusTime embedded VTIMEZONE across DST:
    // Sep 29 09:00 (+10) -> Sep 28 23:00Z
    // Oct 6 09:00 (+11) -> Oct 5 22:00Z
    // Oct 13 09:00 (+11) -> Oct 12 22:00Z
    let workshops: Vec<_> = feed
        .events
        .iter()
        .filter(|e| e.title == "Campus Workshop")
        .map(|e| e.start_at.as_str())
        .collect();
    assert_eq!(
        workshops,
        vec![
            "2026-09-28T23:00:00Z",
            "2026-10-05T22:00:00Z",
            "2026-10-12T22:00:00Z",
        ]
    );
}

#[test]
fn ids_carry_calendar_prefix_and_are_stable_across_refreshes() {
    let bytes = fixture("google.ics");
    let first = parse_at(&bytes, pinned_now(), LocalZone::Fixed(Melbourne))
        .unwrap()
        .into_external_events(17)
        .0;
    let second = parse_at(&bytes, pinned_now(), LocalZone::Fixed(Melbourne))
        .unwrap()
        .into_external_events(17)
        .0;
    assert_eq!(first, second);
    for ev in &first {
        assert!(ev.id.starts_with("ext_17_"), "{}", ev.id);
        assert_eq!(ev.id.len(), "ext_17_".len() + 16);
    }
}

#[test]
fn window_drops_events_outside_past_180_and_future_400_days() {
    let ics = "\
BEGIN:VCALENDAR\r
VERSION:2.0\r
BEGIN:VEVENT\r
UID:too-old\r
SUMMARY:Too old\r
DTSTART:20260401T000000Z\r
DTEND:20260401T010000Z\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:in-window\r
SUMMARY:Inside\r
DTSTART:20261020T000000Z\r
DTEND:20261020T010000Z\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:too-far\r
SUMMARY:Too far\r
DTSTART:20271225T000000Z\r
DTEND:20271225T010000Z\r
END:VEVENT\r
END:VCALENDAR\r
";
    let feed = parse_at(ics.as_bytes(), pinned_now(), LocalZone::Fixed(Melbourne)).unwrap();
    assert_eq!(feed.events.len(), 1);
    assert_eq!(feed.events[0].title, "Inside");
}

#[test]
fn runaway_rrule_stops_at_5000_occurrences_and_marks_truncated() {
    let ics = "\
BEGIN:VCALENDAR\r
VERSION:2.0\r
BEGIN:VEVENT\r
UID:runaway\r
SUMMARY:Every hour\r
DTSTART:20260501T000000Z\r
DURATION:PT30M\r
RRULE:FREQ=HOURLY\r
END:VEVENT\r
END:VCALENDAR\r
";
    let feed = parse_at(ics.as_bytes(), pinned_now(), LocalZone::Fixed(Melbourne)).unwrap();
    assert!(feed.truncated);
    assert_eq!(feed.events.len(), MAX_OCCURRENCES);
}

#[test]
fn cancelled_recurrence_override_removes_only_that_occurrence() {
    let ics = "\
BEGIN:VCALENDAR\r
VERSION:2.0\r
BEGIN:VEVENT\r
UID:series-cancel\r
SUMMARY:Daily check-in\r
DTSTART:20261014T010000Z\r
DURATION:PT30M\r
RRULE:FREQ=DAILY;COUNT=3\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:series-cancel\r
RECURRENCE-ID:20261015T010000Z\r
DTSTART:20261015T010000Z\r
STATUS:CANCELLED\r
SUMMARY:Daily check-in\r
END:VEVENT\r
END:VCALENDAR\r
";
    let feed = parse_at(ics.as_bytes(), pinned_now(), LocalZone::Fixed(Melbourne)).unwrap();
    let starts: Vec<&str> = feed.events.iter().map(|e| e.start_at.as_str()).collect();
    assert_eq!(starts, vec!["2026-10-14T01:00:00Z", "2026-10-16T01:00:00Z"]);
}

#[test]
fn non_icalendar_input_is_rejected() {
    assert!(parse_at(
        b"<!DOCTYPE html><html>oops</html>",
        pinned_now(),
        LocalZone::Fixed(Melbourne)
    )
    .is_err());
    assert!(parse_at(b"", pinned_now(), LocalZone::Fixed(Melbourne)).is_err());
}

#[test]
fn utc_offsets_with_non_ascii_bytes_are_refused_not_panicked() {
    for raw in ["+1é2", "-é123", "+12é", "+1234é"] {
        assert_eq!(super::tz::parse_utc_offset(raw), None, "{raw}");
    }
    assert_eq!(super::tz::parse_utc_offset("+1100"), Some(11 * 3600));
    assert_eq!(
        super::tz::parse_utc_offset("-053030"),
        Some(-(5 * 3600 + 30 * 60 + 30))
    );
}

#[test]
fn an_event_without_a_uid_keeps_its_id_when_the_feed_is_reordered() {
    let event = |title: &str, start: &str| {
        format!("BEGIN:VEVENT\r\nSUMMARY:{title}\r\nDTSTART:{start}\r\nEND:VEVENT\r\n")
    };
    let feed = |events: &[String]| {
        let ics = format!(
            "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n{}END:VCALENDAR\r\n",
            events.concat()
        );
        let mut keys: Vec<(String, String)> =
            parse_at(ics.as_bytes(), pinned_now(), LocalZone::Fixed(Melbourne))
                .unwrap()
                .events
                .into_iter()
                .map(|e| (e.title, e.key))
                .collect();
        keys.sort();
        keys
    };
    let a = event("Shift", "20261016T090000Z");
    let b = event("Tutoring", "20261017T090000Z");
    let first = feed(&[a.clone(), b.clone()]);
    assert_eq!(first.len(), 2);
    assert_eq!(first, feed(&[b, a]));
}
