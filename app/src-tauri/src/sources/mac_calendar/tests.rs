use chrono::{DateTime, Local, TimeZone, Utc};
use objc2_core_graphics::{kCGColorSpaceDisplayP3, CGColor, CGColorSpace};
use objc2_event_kit::{EKAuthorizationStatus, EKSourceType};

use super::mapping::{
    cg_color_to_srgb_hex, dedupe_events, external_event_id, format_account, normalize_event_times,
    occurrence_key, resolve_each, source_type_from_ek, split_spans, status_from_ek,
    status_from_raw, window_bounds,
};
use super::store::{
    authorization_status, fetch_events_in_store, list_calendars_in_store, with_store,
};
use super::{MacCalendarEvent, MacCalendarStatus, MacSourceType, MAX_PREDICATE_SPAN_DAYS};

#[test]
fn authorization_status_never_prompts_and_returns_known_variant() {
    let status = authorization_status();
    assert!(matches!(
        status,
        MacCalendarStatus::NotDetermined
            | MacCalendarStatus::Restricted
            | MacCalendarStatus::Denied
            | MacCalendarStatus::WriteOnly
            | MacCalendarStatus::Full
    ));
}

#[test]
fn status_mapping_covers_every_ek_variant() {
    assert_eq!(
        status_from_ek(EKAuthorizationStatus::NotDetermined),
        MacCalendarStatus::NotDetermined
    );
    assert_eq!(
        status_from_ek(EKAuthorizationStatus::Restricted),
        MacCalendarStatus::Restricted
    );
    assert_eq!(
        status_from_ek(EKAuthorizationStatus::Denied),
        MacCalendarStatus::Denied
    );
    assert_eq!(
        status_from_ek(EKAuthorizationStatus::FullAccess),
        MacCalendarStatus::Full
    );
    #[allow(deprecated)]
    let legacy_authorized = EKAuthorizationStatus::Authorized;
    assert_eq!(status_from_ek(legacy_authorized), MacCalendarStatus::Full);
    assert_eq!(
        status_from_ek(EKAuthorizationStatus::WriteOnly),
        MacCalendarStatus::WriteOnly
    );
    assert_eq!(status_from_raw(99), MacCalendarStatus::Denied);
}

#[test]
fn account_formatting_preserves_provider_and_address() {
    assert_eq!(
        source_type_from_ek(EKSourceType::CalDAV),
        MacSourceType::Caldav
    );
    assert_eq!(format_account("iCloud", MacSourceType::Caldav), "iCloud");
    assert_eq!(
        format_account("sam.lee@gmail.com", MacSourceType::Caldav),
        "Google · sam.lee@gmail.com"
    );
    assert_eq!(
        format_account("alex@corp.example", MacSourceType::Exchange),
        "Exchange · alex@corp.example"
    );
    assert_eq!(format_account("Google", MacSourceType::Caldav), "Google");
    assert_eq!(format_account("  ", MacSourceType::Local), "On My Mac");
    assert_eq!(format_account("", MacSourceType::Birthdays), "Birthdays");
}

#[test]
fn occurrence_ids_are_stable_and_separate_repeats() {
    let a1 = occurrence_key("UID-123", "2026-10-14T09:00:00Z");
    let a2 = occurrence_key("UID-123", "2026-10-14T09:00:00Z");
    let b = occurrence_key("UID-123", "2026-10-21T09:00:00Z");
    let c = occurrence_key("UID-456", "2026-10-14T09:00:00Z");

    assert_eq!(a1, a2);
    assert_eq!(a1.len(), 24);
    assert_ne!(a1, b);
    assert_ne!(a1, c);

    let full_id = external_event_id(7, "UID-123", "2026-10-14T09:00:00Z");
    assert_eq!(full_id, format!("ext_7_{a1}"));
}

#[test]
fn split_spans_covers_window_contiguously_under_cap() {
    let now = 1_792_000_000;
    let (start, end) = window_bounds(now);
    assert_eq!(end - start, (180 + 400) * 86_400);

    let max_span = MAX_PREDICATE_SPAN_DAYS * 86_400;
    let spans = split_spans(start, end, max_span);
    assert_eq!(spans.len(), 4);
    assert_eq!(spans.first().unwrap().0, start);
    assert_eq!(spans.last().unwrap().1, end);
    for pair in spans.windows(2) {
        assert_eq!(pair[0].1, pair[1].0);
    }
    for (s, e) in spans {
        assert!(e > s);
        assert!(e - s <= max_span);
    }

    assert!(split_spans(100, 100, 10).is_empty());
    assert!(split_spans(200, 100, 10).is_empty());
    assert!(split_spans(100, 200, 0).is_empty());
    assert_eq!(split_spans(0, 10, 10), vec![(0, 10)]);
}

#[test]
fn normalize_event_times_handles_timed_and_all_day_events() {
    let (s, e) = normalize_event_times(1_792_000_000.0, Some(1_792_003_600.0), false).unwrap();
    assert_eq!(s, "2026-10-14T17:46:40Z");
    assert_eq!(e.as_deref(), Some("2026-10-14T18:46:40Z"));

    // Equal or inverted timed end becomes None.
    let (_, same_end) =
        normalize_event_times(1_792_000_000.0, Some(1_792_000_000.0), false).unwrap();
    assert_eq!(same_end, None);

    // EventKit all-day event: local midnight to 23:59:59 same local day -> exclusive next local midnight.
    let day_start = Local
        .with_ymd_and_hms(2026, 10, 14, 0, 0, 0)
        .earliest()
        .unwrap();
    let day_end_inclusive = Local
        .with_ymd_and_hms(2026, 10, 14, 23, 59, 59)
        .earliest()
        .unwrap();
    let expected_next = Local
        .with_ymd_and_hms(2026, 10, 15, 0, 0, 0)
        .earliest()
        .unwrap();

    let (all_s, all_e) = normalize_event_times(
        day_start.timestamp() as f64,
        Some(day_end_inclusive.timestamp() as f64),
        true,
    )
    .unwrap();
    assert_eq!(
        all_s,
        day_start
            .with_timezone(&Utc)
            .format("%Y-%m-%dT%H:%M:%SZ")
            .to_string()
    );
    assert_eq!(
        all_e.as_deref(),
        Some(
            expected_next
                .with_timezone(&Utc)
                .format("%Y-%m-%dT%H:%M:%SZ")
                .to_string()
                .as_str()
        )
    );

    // Multi-day all-day event (Oct 14..Oct 15 inclusive) -> exclusive Oct 16 midnight.
    let two_day_end = Local
        .with_ymd_and_hms(2026, 10, 15, 23, 59, 59)
        .earliest()
        .unwrap();
    let expected_oct16 = Local
        .with_ymd_and_hms(2026, 10, 16, 0, 0, 0)
        .earliest()
        .unwrap();
    let (_, multi_e) = normalize_event_times(
        day_start.timestamp() as f64,
        Some(two_day_end.timestamp() as f64),
        true,
    )
    .unwrap();
    assert_eq!(
        multi_e,
        Some(
            DateTime::<Utc>::from(expected_oct16)
                .format("%Y-%m-%dT%H:%M:%SZ")
                .to_string()
        )
    );
}

#[test]
fn cg_color_converts_srgb_gray_and_display_p3_to_srgb_hex() {
    let srgb = CGColor::new_srgb(0.25, 0.5, 1.0, 1.0);
    assert_eq!(cg_color_to_srgb_hex(&srgb).as_deref(), Some("#4080ff"));

    let gray = CGColor::new_generic_gray(0.5, 1.0);
    let gray_hex = cg_color_to_srgb_hex(&gray).expect("gray converts to sRGB");
    assert!(
        gray_hex.starts_with('#') && gray_hex.len() == 7,
        "{gray_hex}"
    );

    let p3_space = CGColorSpace::with_name(Some(unsafe { kCGColorSpaceDisplayP3 })).unwrap();
    let comps: [f64; 4] = [0.0, 0.8, 0.4, 1.0];
    let p3 = unsafe { CGColor::new(Some(&p3_space), comps.as_ptr()) }.unwrap();
    let p3_hex = cg_color_to_srgb_hex(&p3).expect("Display P3 converts to sRGB");
    assert!(p3_hex.starts_with('#') && p3_hex.len() == 7, "{p3_hex}");
}

#[test]
fn dedupe_events_preserves_first_occurrence_across_span_boundaries() {
    let make = |cal: &str, key: &str, title: &str| MacCalendarEvent {
        calendar_identifier: cal.into(),
        occurrence_key: key.into(),
        title: title.into(),
        start_at: "2026-10-14T09:00:00Z".into(),
        end_at: None,
        all_day: false,
        location: None,
        description: None,
        url: None,
    };
    let out = dedupe_events(vec![
        make("cal-a", "k1", "First"),
        make("cal-a", "k1", "Duplicate"),
        make("cal-b", "k1", "Other calendar"),
        make("cal-a", "k2", "Second"),
    ]);
    assert_eq!(out.len(), 3);
    assert_eq!(out[0].title, "First");
    assert_eq!(out[1].title, "Other calendar");
    assert_eq!(out[2].title, "Second");
}

#[test]
#[ignore = "live EventKit read for manual verification once Calendar access is granted"]
fn live_list_and_read_events_if_authorized() {
    let status = authorization_status();
    assert_eq!(
        status,
        MacCalendarStatus::Full,
        "grant Calendar access first; current status is {status:?}"
    );
    let calendars = with_store(list_calendars_in_store);
    eprintln!("found {} Mac calendars", calendars.len());
    let ids: Vec<String> = calendars.iter().map(|c| c.identifier.clone()).collect();
    let (start, end) = window_bounds(Utc::now().timestamp());
    let events = with_store(|s| fetch_events_in_store(s, &ids, start, end));
    eprintln!("found {} occurrences in window", events.events.len());
}

#[test]
fn a_calendar_eventkit_cannot_find_is_named_not_read_as_empty() {
    let ids = ["cal-a", "cal-gone", "cal-b"].map(String::from);
    let (found, missing) = resolve_each(&ids, |id| (id != "cal-gone").then_some(id.len()));
    assert_eq!(found, [5, 5]);
    assert_eq!(missing, ["cal-gone"]);
}
