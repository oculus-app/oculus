use chrono::{DateTime, Local, TimeZone, Utc};

use super::plan::{
    belongs_to_calendar, export_write_bounds, pick_adoptable, pick_export_source, pick_owned_item,
    plan_turn_off, AdoptCandidate, ExportSourceCandidate, ItemRef, TurnOffPlan,
};
use super::{ExportSlot, MacExportKnownRef, INSTANT_DURATION_SECS};
use crate::sources::mac_calendar::mapping::normalize_event_times;
use crate::sources::mac_calendar::MacSourceType;

fn source(title: &str, source_type: MacSourceType, is_delegate: bool) -> ExportSourceCandidate {
    ExportSourceCandidate {
        title: title.into(),
        source_type,
        is_delegate,
    }
}

fn local_iso(y: i32, m: u32, d: u32, h: u32, min: u32) -> String {
    let dt: DateTime<Local> = Local
        .with_ymd_and_hms(y, m, d, h, min, 0)
        .earliest()
        .unwrap();
    dt.with_timezone(&Utc)
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string()
}

#[test]
fn icloud_is_chosen_before_on_my_mac_and_delegates_are_skipped() {
    let sources = [
        source("On My Mac", MacSourceType::Local, false),
        source("iCloud", MacSourceType::Caldav, true),
        source("iCloud", MacSourceType::Caldav, false),
        source("Holidays", MacSourceType::Subscribed, false),
    ];
    assert_eq!(pick_export_source(&sources, Some(0)), Some(2));
    let mobile_me = [
        source("On My Mac", MacSourceType::Local, false),
        source("Apple", MacSourceType::MobileMe, false),
    ];
    assert_eq!(pick_export_source(&mobile_me, None), Some(1));
}

#[test]
fn without_icloud_on_my_mac_then_the_default_writable_account() {
    let no_icloud = [
        source("sam@gmail.com", MacSourceType::Caldav, false),
        source("On My Mac", MacSourceType::Local, false),
    ];
    assert_eq!(pick_export_source(&no_icloud, Some(0)), Some(1));
    let google_only = [
        source("Birthdays", MacSourceType::Birthdays, false),
        source("sam@gmail.com", MacSourceType::Caldav, false),
    ];
    assert_eq!(pick_export_source(&google_only, Some(0)), Some(1));
    let read_only = [
        source("Birthdays", MacSourceType::Birthdays, false),
        source("Holidays", MacSourceType::Subscribed, false),
    ];
    assert_eq!(pick_export_source(&read_only, Some(0)), None);
}

#[test]
fn all_day_bounds_round_trip_through_the_import_normaliser() {
    let start = local_iso(2026, 10, 14, 0, 0);
    for end in [local_iso(2026, 10, 15, 0, 0), local_iso(2026, 10, 17, 0, 0)] {
        let (s, e) = export_write_bounds(&start, Some(&end), true).unwrap();
        let (rs, re) = normalize_event_times(s, Some(e), true).unwrap();
        assert_eq!(rs, start);
        assert_eq!(re.as_deref(), Some(end.as_str()));
    }
    let (s, e) = export_write_bounds(&start, None, true).unwrap();
    let (_, re) = normalize_event_times(s, Some(e), true).unwrap();
    assert_eq!(re, Some(local_iso(2026, 10, 15, 0, 0)));
}

#[test]
fn a_timed_instant_lasts_fifteen_minutes_and_stays_on_its_day() {
    let (s, e) = export_write_bounds(&local_iso(2026, 10, 14, 14, 0), None, false).unwrap();
    assert_eq!((e - s) as i64, INSTANT_DURATION_SECS);
    let (s, e) = export_write_bounds(&local_iso(2026, 10, 14, 23, 59), None, false).unwrap();
    assert_eq!((e - s) as i64, 59);
    let start = local_iso(2026, 10, 14, 9, 0);
    let end = local_iso(2026, 10, 14, 10, 30);
    let (s, e) = export_write_bounds(&start, Some(&end), false).unwrap();
    assert_eq!((e - s) as i64, 90 * 60);
    assert!(export_write_bounds("not a time", None, false).is_err());
}

fn item(calendar: &str, id: &str, ext: Option<&str>) -> ItemRef {
    ItemRef {
        calendar_id: calendar.into(),
        item_id: id.into(),
        external_id: ext.map(Into::into),
    }
}

#[test]
fn only_the_export_calendar_is_ever_ours() {
    assert!(belongs_to_calendar(Some("cal-oculus"), "cal-oculus"));
    assert!(!belongs_to_calendar(Some("cal-personal"), "cal-oculus"));
    assert!(!belongs_to_calendar(None, "cal-oculus"));
    assert!(!belongs_to_calendar(Some(""), ""));
}

#[test]
fn a_lookup_prefers_the_item_id_and_falls_back_to_the_external_id() {
    let items = [
        item("cal-oculus", "item-rotated", Some("uid-1")),
        item("cal-oculus", "item-2", Some("uid-2")),
    ];
    assert_eq!(
        pick_owned_item(&items, "item-2", Some("uid-2"), "cal-oculus"),
        Some(1)
    );
    // A CalDAV sync changed the item id: the server UID still finds it.
    assert_eq!(
        pick_owned_item(&items, "item-old", Some("uid-1"), "cal-oculus"),
        Some(0)
    );
    assert_eq!(
        pick_owned_item(&items, "item-old", None, "cal-oculus"),
        None
    );
}

#[test]
fn a_lookup_never_returns_another_calendars_event() {
    let items = [
        item("cal-personal", "item-1", Some("uid-shared")),
        item("cal-personal", "item-2", Some("uid-2")),
    ];
    assert_eq!(
        pick_owned_item(&items, "item-1", Some("uid-shared"), "cal-oculus"),
        None
    );
    let mixed = [
        item("cal-personal", "item-1", Some("uid-shared")),
        item("cal-oculus", "item-9", Some("uid-shared")),
    ];
    assert_eq!(
        pick_owned_item(&mixed, "item-1", Some("uid-shared"), "cal-oculus"),
        Some(1)
    );
    assert_eq!(pick_owned_item(&mixed, "item-9", None, ""), None);
}

fn candidate(title: &str, writable: bool, mapped_events: usize) -> AdoptCandidate {
    AdoptCandidate {
        title: title.into(),
        writable,
        mapped_events,
    }
}

#[test]
fn a_calendar_with_a_new_identifier_is_adopted_by_title_and_mapped_events() {
    let cands = [
        candidate("Work", true, 9),
        candidate("Oculus", false, 7),
        candidate("Oculus", true, 0),
        candidate("Oculus", true, 3),
    ];
    assert_eq!(pick_adoptable(&cands, "Oculus", 5), Some(3));
    assert_eq!(pick_adoptable(&cands, "Oculus", 0), Some(3));
    // A row with no mapped events adopts a same-titled calendar as it is.
    assert_eq!(pick_adoptable(&cands[..3], "Oculus", 0), Some(2));
    let ties = [candidate("Oculus", true, 0), candidate(" Oculus ", true, 0)];
    assert_eq!(pick_adoptable(&ties, "Oculus", 0), Some(0));
    assert_eq!(pick_adoptable(&cands[..2], "Oculus", 0), None);
}

#[test]
fn a_row_with_mapped_events_never_adopts_a_same_titled_calendar_holding_none() {
    // An Oculus left in Calendar by a turn-off without access, beside the
    // one made since, which is now gone.
    let stale = [candidate("Work", true, 4), candidate("Oculus", true, 0)];
    assert_eq!(pick_adoptable(&stale, "Oculus", 3), None);
    let both = [candidate("Oculus", true, 0), candidate("Oculus", true, 1)];
    assert_eq!(pick_adoptable(&both, "Oculus", 3), Some(1));
}

const SLOTS: [ExportSlot; 3] = [ExportSlot::Own, ExportSlot::Classes, ExportSlot::Deadlines];

#[test]
fn each_slot_has_its_title_and_tag_palette_colour() {
    let titles: Vec<_> = SLOTS.iter().map(|s| s.title()).collect();
    assert_eq!(titles, ["Oculus", "Oculus Classes", "Oculus Deadlines"]);
    // indigo, teal and rose in `styles/colors.css` and `macColor.ts`.
    let hex = |s: ExportSlot| {
        let (r, g, b) = s.rgb();
        format!("#{r:02x}{g:02x}{b:02x}")
    };
    let colours: Vec<_> = SLOTS.into_iter().map(hex).collect();
    assert_eq!(colours, ["#5e6ad2", "#2f9a9a", "#d0586f"]);
    let named: Vec<ExportSlot> = serde_json::from_str(r#"["own","classes","deadlines"]"#).unwrap();
    assert_eq!(named, SLOTS);
}

#[test]
fn each_slot_adopts_only_a_calendar_with_exactly_its_title() {
    let cands = [
        candidate("Oculus Classes", true, 5),
        candidate("Oculus Deadlines", true, 4),
        candidate("Oculus", true, 0),
        candidate("Oculus Classes (old)", true, 9),
    ];
    let picked: Vec<_> = SLOTS
        .iter()
        .map(|s| pick_adoptable(&cands, s.title(), 0))
        .collect();
    assert_eq!(picked, [Some(2), Some(0), Some(1)]);
    assert_eq!(
        pick_adoptable(&cands[..2], ExportSlot::Own.title(), 0),
        None
    );
}

#[test]
fn a_lookup_never_returns_an_event_from_another_oculus_calendar() {
    // A class moved between Oculus calendars can keep its server UID.
    let items = [
        item("cal-oculus", "item-1", Some("uid-1")),
        item("cal-classes", "item-2", Some("uid-1")),
    ];
    assert_eq!(
        pick_owned_item(&items, "item-2", Some("uid-1"), "cal-oculus"),
        Some(0)
    );
    assert_eq!(
        pick_owned_item(&items, "item-1", Some("uid-1"), "cal-classes"),
        Some(1)
    );
    assert_eq!(
        pick_owned_item(&items[1..], "item-2", Some("uid-1"), "cal-deadlines"),
        None
    );
}

fn known(item_id: &str, external_id: Option<&str>) -> MacExportKnownRef {
    MacExportKnownRef {
        item_id: item_id.into(),
        external_id: external_id.map(Into::into),
    }
}

#[test]
fn a_calendar_holding_only_oculus_events_is_removed_whole() {
    let events = [
        item("cal-classes", "item-1", Some("uid-1")),
        // Its item identifier changed in a CalDAV sync; the UID still finds it.
        item("cal-classes", "item-2b", Some("uid-2")),
    ];
    let refs = [
        known("item-1", Some("uid-1")),
        known("item-2", Some("uid-2")),
    ];
    assert_eq!(
        plan_turn_off(&events, &refs, "cal-classes"),
        TurnOffPlan::RemoveCalendar
    );
    assert_eq!(
        plan_turn_off(&[], &[], "cal-classes"),
        TurnOffPlan::RemoveCalendar
    );
}

#[test]
fn a_calendar_with_an_event_oculus_did_not_write_keeps_it_and_loses_only_oculus_events() {
    let events = [
        item("cal-classes", "item-1", Some("uid-1")),
        item("cal-classes", "mine", Some("uid-mine")),
        item("cal-classes", "item-3", Some("uid-3")),
    ];
    let refs = [
        known("item-1", Some("uid-1")),
        known("item-3", None),
        known("item-gone", Some("uid-gone")),
    ];
    assert_eq!(
        plan_turn_off(&events, &refs, "cal-classes"),
        TurnOffPlan::RemoveEvents(vec![0, 2])
    );
    assert_eq!(
        plan_turn_off(&events[1..2], &refs, "cal-classes"),
        TurnOffPlan::RemoveEvents(vec![])
    );
}

#[test]
fn a_turn_off_matches_known_events_only_inside_its_own_calendar() {
    // The student's copy in Personal shares the UID of a mapped event.
    let events = [
        item("cal-personal", "copy", Some("uid-1")),
        item("cal-classes", "mine", Some("uid-mine")),
    ];
    let refs = [known("item-1", Some("uid-1"))];
    assert_eq!(
        plan_turn_off(&events, &refs, "cal-classes"),
        TurnOffPlan::RemoveEvents(vec![])
    );
    // An event that is the mapping's by UID alone is still Oculus's.
    let shared = [
        item("cal-personal", "copy", Some("uid-1")),
        item("cal-classes", "item-1b", Some("uid-1")),
    ];
    assert_eq!(
        plan_turn_off(&shared, &refs, "cal-classes"),
        TurnOffPlan::RemoveCalendar
    );
}
