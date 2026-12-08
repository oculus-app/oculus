//! EventKit calls for the export calendars, run inside `store::with_store`.
//! Writes are staged with `commit: false` and committed once per batch; a
//! failed batch resets the store so nothing half-done is committed later.

use std::collections::HashSet;

use objc2::rc::Retained;
use objc2_core_graphics::CGColor;
use objc2_event_kit::{
    EKCalendar, EKCalendarItem, EKEntityType, EKEvent, EKEventStore, EKSource, EKSpan,
};
use objc2_foundation::{NSArray, NSDate, NSError, NSString, NSURL};

use super::plan::{
    belongs_to_calendar, export_write_bounds, pick_adoptable, pick_export_source, pick_owned_item,
    plan_turn_off, AdoptCandidate, ExportSourceCandidate, ItemRef, TurnOffPlan,
};
use super::{
    ExportSlot, MacExportApplyResult, MacExportBatch, MacExportEvent, MacExportKnownRef,
    MacExportReadResult, MacExportSaved, MacExportWriteEvent, TurnOffOutcome,
    TURN_OFF_PREDICATE_DAYS,
};
use crate::sources::mac_calendar::mapping::{
    non_empty_trimmed, normalize_event_times, source_type_from_ek, split_spans, unix_to_utc_rfc3339,
};
use crate::sources::mac_calendar::store::read_calendar;
use crate::sources::mac_calendar::{MacCalendarInfo, MAX_PREDICATE_SPAN_DAYS};

fn describe(e: Retained<NSError>) -> String {
    e.localizedDescription().to_string()
}

/// Creates the slot's calendar, in its title and colour, in the account
/// `pick_export_source` chooses.
pub fn create_export_calendar_in_store(
    store: &EKEventStore,
    slot: ExportSlot,
) -> Result<MacCalendarInfo, String> {
    let sources: Vec<Retained<EKSource>> = unsafe { store.sources() }.iter().collect();
    let candidates: Vec<ExportSourceCandidate> = sources
        .iter()
        .map(|s| ExportSourceCandidate {
            title: unsafe { s.title() }.to_string(),
            source_type: source_type_from_ek(unsafe { s.sourceType() }),
            is_delegate: unsafe { s.isDelegate() },
        })
        .collect();
    let default_source = unsafe { store.defaultCalendarForNewEvents() }
        .and_then(|c| unsafe { c.source() })
        .map(|s| unsafe { s.sourceIdentifier() }.to_string());
    let default_index = default_source.and_then(|id| {
        sources
            .iter()
            .position(|s| unsafe { s.sourceIdentifier() }.to_string() == id)
    });
    let chosen = pick_export_source(&candidates, default_index)
        .ok_or("Calendar has no account Oculus can add a calendar to")?;

    let calendar =
        unsafe { EKCalendar::calendarForEntityType_eventStore(EKEntityType::Event, store) };
    let (r, g, b) = slot.rgb();
    let channel = |c: u8| f64::from(c) / 255.0;
    let color = CGColor::new_srgb(channel(r), channel(g), channel(b), 1.0);
    let title = slot.title();
    unsafe {
        calendar.setTitle(&NSString::from_str(title));
        calendar.setSource(Some(&sources[chosen]));
        calendar.setCGColor(Some(&color));
        store.saveCalendar_commit_error(&calendar, true)
    }
    .map_err(|e| format!("Couldn't create the {title} calendar: {}", describe(e)))?;
    Ok(read_calendar(&calendar))
}

/// The calendar to adopt when an export row's identifier finds none
/// (`pick_adoptable`): a writable one titled `title`, preferring the one
/// holding the most `known` events, and holding at least one when any are known.
pub fn find_export_calendar_in_store(
    store: &EKEventStore,
    title: &str,
    known: &[MacExportKnownRef],
) -> Option<MacCalendarInfo> {
    let calendars: Vec<Retained<EKCalendar>> =
        unsafe { store.calendarsForEntityType(EKEntityType::Event) }
            .iter()
            .collect();
    let candidates: Vec<AdoptCandidate> = calendars
        .iter()
        .map(|cal| {
            let cal_title = unsafe { cal.title() }.to_string();
            let writable = unsafe { cal.allowsContentModifications() };
            let mapped_events = if writable && cal_title.trim() == title {
                let id = unsafe { cal.calendarIdentifier() }.to_string();
                known
                    .iter()
                    .filter(|k| {
                        find_owned_event(store, &id, &k.item_id, k.external_id.as_deref()).is_some()
                    })
                    .count()
            } else {
                0
            };
            AdoptCandidate {
                title: cal_title,
                writable,
                mapped_events,
            }
        })
        .collect();
    pick_adoptable(&candidates, title, known.len()).map(|i| read_calendar(&calendars[i]))
}

/// Turns one export calendar off in Calendar: reads every event in it over
/// `[start, end]` plus each `known` one by id, then removes the calendar if
/// all of them are Oculus's, else only Oculus's, in one commit
/// (`plan_turn_off`). A failed removal resets the store.
pub fn turn_off_export_calendar_in_store(
    store: &EKEventStore,
    calendar_identifier: &str,
    known: &[MacExportKnownRef],
    start_unix: i64,
    end_unix: i64,
) -> Result<TurnOffOutcome, String> {
    let Some(calendar) = (!calendar_identifier.is_empty())
        .then(|| unsafe { store.calendarWithIdentifier(&NSString::from_str(calendar_identifier)) })
        .flatten()
    else {
        return Ok(TurnOffOutcome::Gone);
    };
    let calendars = NSArray::from_retained_slice(std::slice::from_ref(&calendar));
    let mut seen = HashSet::new();
    let mut events: Vec<Retained<EKEvent>> = Vec::new();
    let mut keep = |ev: Retained<EKEvent>| {
        if seen.insert(unsafe { ev.calendarItemIdentifier() }.to_string()) {
            events.push(ev);
        }
    };
    let span = TURN_OFF_PREDICATE_DAYS * 86_400;
    for (from, to) in split_spans(start_unix, end_unix, span) {
        let predicate = unsafe {
            store.predicateForEventsWithStartDate_endDate_calendars(
                &NSDate::dateWithTimeIntervalSince1970(from as f64),
                &NSDate::dateWithTimeIntervalSince1970(to as f64),
                Some(&calendars),
            )
        };
        for ev in unsafe { store.eventsMatchingPredicate(&predicate) }.iter() {
            keep(ev);
        }
    }
    for k in known {
        if let Some(ev) = find_owned_event(
            store,
            calendar_identifier,
            &k.item_id,
            k.external_id.as_deref(),
        ) {
            keep(ev);
        }
    }
    let refs: Vec<ItemRef> = events.iter().map(|e| item_ref(e)).collect();
    match plan_turn_off(&refs, known, calendar_identifier) {
        TurnOffPlan::RemoveCalendar => {
            unsafe { store.removeCalendar_commit_error(&calendar, true) }
                .map_err(|e| format!("Couldn't delete the calendar: {}", describe(e)))?;
            Ok(TurnOffOutcome::Removed)
        }
        TurnOffPlan::RemoveEvents(ours) => {
            if ours.is_empty() {
                return Ok(TurnOffOutcome::Kept);
            }
            let removed = ours.iter().try_for_each(|&i| {
                unsafe { store.removeEvent_span_commit_error(&events[i], EKSpan::ThisEvent, false) }
                    .map_err(|e| format!("Couldn't remove Oculus's events: {}", describe(e)))
            });
            if let Err(e) = removed.and_then(|()| {
                unsafe { store.commit() }
                    .map_err(|e| format!("Couldn't save to Calendar: {}", describe(e)))
            }) {
                unsafe { store.reset() };
                return Err(e);
            }
            Ok(TurnOffOutcome::Kept)
        }
    }
}

/// Every event in one export calendar over `[start, end]`, plus each mapped
/// event looked up directly, so a note moved outside the window, or one
/// whose item identifier a CalDAV sync changed, is still found.
pub fn read_export_calendar_in_store(
    store: &EKEventStore,
    calendar_identifier: &str,
    known: &[MacExportKnownRef],
    start_unix: i64,
    end_unix: i64,
) -> MacExportReadResult {
    let gone = MacExportReadResult {
        calendar_exists: false,
        events: Vec::new(),
    };
    if calendar_identifier.is_empty() {
        return gone;
    }
    let Some(calendar) =
        (unsafe { store.calendarWithIdentifier(&NSString::from_str(calendar_identifier)) })
    else {
        return gone;
    };

    let calendars = NSArray::from_retained_slice(&[calendar]);
    let mut seen = HashSet::new();
    let mut events = Vec::new();
    let mut keep = |ev: &EKEvent| {
        if let Some(e) = read_export_event(ev, calendar_identifier) {
            if seen.insert(e.item_id.clone()) {
                events.push(e);
            }
        }
    };
    for (from, to) in split_spans(start_unix, end_unix, MAX_PREDICATE_SPAN_DAYS * 86_400) {
        let predicate = unsafe {
            store.predicateForEventsWithStartDate_endDate_calendars(
                &NSDate::dateWithTimeIntervalSince1970(from as f64),
                &NSDate::dateWithTimeIntervalSince1970(to as f64),
                Some(&calendars),
            )
        };
        for ev in unsafe { store.eventsMatchingPredicate(&predicate) }.iter() {
            keep(&ev);
        }
    }
    for k in known {
        if let Some(ev) = find_owned_event(
            store,
            calendar_identifier,
            &k.item_id,
            k.external_id.as_deref(),
        ) {
            keep(&ev);
        }
    }
    MacExportReadResult {
        calendar_exists: true,
        events,
    }
}

/// Applies a batch to one export calendar with one commit. An update whose
/// event is gone is created again; a delete whose event is gone counts as
/// done. Any failure resets the store and nothing is written.
pub fn apply_export_batch_in_store(
    store: &EKEventStore,
    calendar_identifier: &str,
    batch: &MacExportBatch,
) -> Result<MacExportApplyResult, String> {
    let result = stage_batch(store, calendar_identifier, batch).and_then(|(staged, deleted)| {
        if !staged.is_empty() || !deleted.is_empty() {
            unsafe { store.commit() }
                .map_err(|e| format!("Couldn't save to Calendar: {}", describe(e)))?;
        }
        Ok((staged, deleted))
    });
    let (staged, deleted) = match result {
        Ok(ok) => ok,
        Err(e) => {
            unsafe { store.reset() };
            return Err(e);
        }
    };
    let saved = staged
        .into_iter()
        .map(|(oculus_id, ev)| MacExportSaved {
            oculus_id,
            item_id: unsafe { ev.calendarItemIdentifier() }.to_string(),
            external_id: external_identifier(&ev),
            last_modified_at: last_modified(&ev),
        })
        .collect();
    Ok(MacExportApplyResult { saved, deleted })
}

type Staged = (Vec<(String, Retained<EKEvent>)>, Vec<String>);

fn stage_batch(
    store: &EKEventStore,
    calendar_identifier: &str,
    batch: &MacExportBatch,
) -> Result<Staged, String> {
    let calendar = (!calendar_identifier.is_empty())
        .then(|| unsafe { store.calendarWithIdentifier(&NSString::from_str(calendar_identifier)) })
        .flatten()
        .ok_or("Oculus's calendar is not in Calendar")?;
    let mut staged = Vec::new();
    let mut deleted = Vec::new();
    let save = |ev: &EKEvent, id: &str| {
        unsafe { store.saveEvent_span_commit_error(ev, EKSpan::ThisEvent, false) }
            .map_err(|e| format!("Couldn't save {id} to Calendar: {}", describe(e)))
    };
    let fresh = |data: &MacExportWriteEvent| -> Result<Retained<EKEvent>, String> {
        let ev = unsafe { EKEvent::eventWithEventStore(store) };
        unsafe { ev.setCalendar(Some(&calendar)) };
        populate_event(&ev, data, false)?;
        Ok(ev)
    };

    for create in &batch.creates {
        let ev = fresh(create)?;
        save(&ev, &create.oculus_id)?;
        staged.push((create.oculus_id.clone(), ev));
    }
    for update in &batch.updates {
        let data = &update.event;
        let ev = match find_owned_event(
            store,
            calendar_identifier,
            &update.target.item_id,
            update.target.external_id.as_deref(),
        ) {
            Some(ev) => {
                populate_event(&ev, data, data.preserve_remote_extras)?;
                ev
            }
            None => fresh(data)?,
        };
        save(&ev, &data.oculus_id)?;
        staged.push((data.oculus_id.clone(), ev));
    }
    for delete in &batch.deletes {
        if let Some(ev) = find_owned_event(
            store,
            calendar_identifier,
            &delete.target.item_id,
            delete.target.external_id.as_deref(),
        ) {
            unsafe { store.removeEvent_span_commit_error(&ev, EKSpan::ThisEvent, false) }.map_err(
                |e| {
                    format!(
                        "Couldn't remove {} from Calendar: {}",
                        delete.oculus_id,
                        describe(e)
                    )
                },
            )?;
        }
        deleted.push(delete.oculus_id.clone());
    }
    Ok((staged, deleted))
}

fn populate_event(
    ev: &EKEvent,
    data: &MacExportWriteEvent,
    keep_extras: bool,
) -> Result<(), String> {
    let (start, end) = export_write_bounds(&data.start_at, data.end_at.as_deref(), data.all_day)?;
    let text = |v: &Option<String>| {
        v.as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(NSString::from_str)
    };
    unsafe {
        ev.setTitle(Some(&NSString::from_str(&data.title)));
        ev.setAllDay(data.all_day);
        ev.setStartDate(Some(&NSDate::dateWithTimeIntervalSince1970(start)));
        ev.setEndDate(Some(&NSDate::dateWithTimeIntervalSince1970(end)));
        ev.setNotes(text(&data.description).as_deref());
    }
    if !keep_extras {
        let url = text(&data.url).and_then(|u| NSURL::URLWithString(&u));
        unsafe {
            ev.setLocation(text(&data.location).as_deref());
            ev.setURL(url.as_deref());
        }
    }
    Ok(())
}

fn item_ref(item: &EKCalendarItem) -> ItemRef {
    ItemRef {
        calendar_id: unsafe { item.calendar() }
            .map(|c| unsafe { c.calendarIdentifier() }.to_string())
            .unwrap_or_default(),
        item_id: unsafe { item.calendarItemIdentifier() }.to_string(),
        external_id: unsafe { item.calendarItemExternalIdentifier() }
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty()),
    }
}

/// Looks an event up by item identifier, then by external identifier, and
/// returns it only if it is in `calendar_identifier` (`pick_owned_item`).
fn find_owned_event(
    store: &EKEventStore,
    calendar_identifier: &str,
    item_id: &str,
    external_id: Option<&str>,
) -> Option<Retained<EKEvent>> {
    let mut items: Vec<Retained<EKCalendarItem>> = Vec::new();
    if !item_id.is_empty() {
        items.extend(unsafe { store.calendarItemWithIdentifier(&NSString::from_str(item_id)) });
    }
    if let Some(ext) = external_id.filter(|s| !s.is_empty()) {
        items.extend(
            unsafe { store.calendarItemsWithExternalIdentifier(&NSString::from_str(ext)) }.iter(),
        );
    }
    let refs: Vec<ItemRef> = items.iter().map(|i| item_ref(i)).collect();
    let index = pick_owned_item(&refs, item_id, external_id, calendar_identifier)?;
    items.swap_remove(index).downcast::<EKEvent>().ok()
}

fn external_identifier(ev: &EKEvent) -> Option<String> {
    unsafe { ev.calendarItemExternalIdentifier() }
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
}

fn last_modified(ev: &EKEvent) -> Option<String> {
    unsafe { ev.lastModifiedDate() }.and_then(|d| unix_to_utc_rfc3339(d.timeIntervalSince1970()))
}

fn read_export_event(ev: &EKEvent, calendar_identifier: &str) -> Option<MacExportEvent> {
    let calendar_id =
        unsafe { ev.calendar() }.map(|c| unsafe { c.calendarIdentifier() }.to_string());
    if !belongs_to_calendar(calendar_id.as_deref(), calendar_identifier) {
        return None;
    }
    let all_day = unsafe { ev.isAllDay() };
    let (start_at, end_at) = normalize_event_times(
        unsafe { ev.startDate() }.timeIntervalSince1970(),
        Some(unsafe { ev.endDate() }.timeIntervalSince1970()),
        all_day,
    )?;
    Some(MacExportEvent {
        calendar_identifier: calendar_identifier.to_owned(),
        item_id: unsafe { ev.calendarItemIdentifier() }.to_string(),
        external_id: external_identifier(ev),
        title: unsafe { ev.title() }.to_string(),
        start_at,
        end_at,
        all_day,
        location: non_empty_trimmed(unsafe { ev.location() }.map(|s| s.to_string())),
        description: non_empty_trimmed(unsafe { ev.notes() }.map(|s| s.to_string())),
        url: non_empty_trimmed(
            unsafe { ev.URL() }
                .and_then(|u| u.absoluteString())
                .map(|s| s.to_string()),
        ),
        last_modified_at: last_modified(ev),
    })
}
