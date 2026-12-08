//! Thin EventKit adapter: one lazily created `EKEventStore` for the app's
//! life, serialized through a mutex so blocking calls and the export's writes
//! never race on the store, with Calendar's change notice (`notice`) on it.

use std::sync::{Arc, Mutex, OnceLock};

use block2::RcBlock;
use objc2::rc::{autoreleasepool, Retained};
use objc2::runtime::{Bool, NSObjectProtocol};
use objc2::{sel, AnyThread};
use objc2_event_kit::{EKCalendar, EKEntityType, EKEventStore};
use objc2_foundation::{NSArray, NSDate, NSError, NSString};

use super::mapping::{
    cg_color_to_srgb_hex, dedupe_events, format_account, non_empty_trimmed, normalize_event_times,
    occurrence_key, resolve_each, source_type_from_ek, split_spans, status_from_ek,
    unix_to_utc_rfc3339,
};
use super::notice::{observe_store, Observer};
use super::{
    MacCalendarEvent, MacCalendarEvents, MacCalendarInfo, MacCalendarStatus,
    MAX_PREDICATE_SPAN_DAYS,
};

/// Wraps the process-wide `EKEventStore`. Access is always serialized through
/// `STORE`'s mutex, off the main thread.
struct StoreHandle {
    store: Retained<EKEventStore>,
    /// Calendar's change notice, added once access is full and kept as long
    /// as the store.
    observer: Option<Observer>,
}

// SAFETY: `EKEventStore` is thread-safe for serialized use from worker threads
// when access is guarded by `STORE`'s mutex.
unsafe impl Send for StoreHandle {}

static STORE: OnceLock<Mutex<StoreHandle>> = OnceLock::new();

/// Runs `f` with the process-wide `EKEventStore`, creating it lazily on first
/// use, inside an autorelease pool: the blocking pool's threads live on and
/// never drain one of their own. The first use with full access adds the
/// change notice, which connecting (made before access) reaches on its reset.
pub fn with_store<T>(f: impl FnOnce(&EKEventStore) -> T) -> T {
    let lock = STORE.get_or_init(|| {
        let store = unsafe { EKEventStore::init(EKEventStore::alloc()) };
        Mutex::new(StoreHandle {
            store,
            observer: None,
        })
    });
    let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    autoreleasepool(|_| {
        if guard.observer.is_none() && authorization_status() == MacCalendarStatus::Full {
            guard.observer = Some(observe_store());
        }
        f(&guard.store)
    })
}

/// Reads the current Calendar permission status without instantiating
/// `EKEventStore` and without ever raising a macOS permission prompt.
pub fn authorization_status() -> MacCalendarStatus {
    let raw = unsafe { EKEventStore::authorizationStatusForEntityType(EKEntityType::Event) };
    status_from_ek(raw)
}

/// Requests full access to macOS Calendar events. Uses macOS 14+'s
/// `requestFullAccessToEventsWithCompletion:` and falls back to
/// `requestAccessToEntityType:completion:` on earlier macOS versions.
pub async fn request_full_access() -> Result<MacCalendarStatus, String> {
    let current = crate::runtime::blocking::run(|| Ok(authorization_status())).await?;
    if current == MacCalendarStatus::Full {
        return Ok(current);
    }

    let (tx, rx) = tokio::sync::oneshot::channel::<(bool, Option<String>)>();
    let sender = Arc::new(Mutex::new(Some(tx)));

    crate::runtime::blocking::run(move || {
        let block = RcBlock::new(move |granted: Bool, error: *mut NSError| {
            let err_msg = unsafe { error.as_ref() }.map(|e| e.localizedDescription().to_string());
            if let Some(tx) = sender.lock().unwrap_or_else(|e| e.into_inner()).take() {
                let _ = tx.send((granted.as_bool(), err_msg));
            }
        });
        with_store(|store| unsafe {
            let ptr = RcBlock::as_ptr(&block);
            if store.respondsToSelector(sel!(requestFullAccessToEventsWithCompletion:)) {
                store.requestFullAccessToEventsWithCompletion(ptr);
            } else {
                #[allow(deprecated)]
                store.requestAccessToEntityType_completion(EKEntityType::Event, ptr);
            }
        });
        Ok(())
    })
    .await?;

    let (granted, err_msg) = rx
        .await
        .map_err(|_| "Calendar access request did not finish".to_owned())?;

    if granted {
        crate::runtime::blocking::run(|| {
            with_store(|store| unsafe {
                store.reset();
            });
            Ok(())
        })
        .await?;
    }

    let status = crate::runtime::blocking::run(|| Ok(authorization_status())).await?;
    if !granted && status == MacCalendarStatus::NotDetermined {
        if let Some(msg) = err_msg {
            return Err(msg);
        }
    }
    Ok(status)
}

/// Lists all event calendars visible to `store`.
pub fn list_calendars_in_store(store: &EKEventStore) -> Vec<MacCalendarInfo> {
    let calendars = unsafe { store.calendarsForEntityType(EKEntityType::Event) };
    let mut out = Vec::with_capacity(calendars.len());
    for cal in calendars.iter() {
        out.push(read_calendar(&cal));
    }
    out
}

pub(super) fn read_calendar(cal: &EKCalendar) -> MacCalendarInfo {
    let identifier = unsafe { cal.calendarIdentifier() }.to_string();
    let title = unsafe { cal.title() }.to_string();
    let (source_title, source_type) = match unsafe { cal.source() } {
        Some(src) => (
            unsafe { src.title() }.to_string(),
            source_type_from_ek(unsafe { src.sourceType() }),
        ),
        None => (String::new(), super::MacSourceType::Other),
    };
    let account = format_account(&source_title, source_type);
    let color = unsafe { cal.CGColor() }.and_then(|c| cg_color_to_srgb_hex(&c));
    let allows_content_modifications = unsafe { cal.allowsContentModifications() };

    MacCalendarInfo {
        identifier,
        title,
        source_title,
        source_type,
        account,
        color,
        allows_content_modifications,
    }
}

/// Fetches expanded occurrences for `identifiers` across `[start_unix, end_unix]`,
/// splitting into EventKit-safe spans and deduplicating boundary crossings.
/// An identifier EventKit can't resolve is listed in `missing`, not read as
/// a calendar with no events.
pub fn fetch_events_in_store(
    store: &EKEventStore,
    identifiers: &[String],
    start_unix: i64,
    end_unix: i64,
) -> MacCalendarEvents {
    let (resolved, missing): (Vec<Retained<EKCalendar>>, _) =
        resolve_each(identifiers, |id| unsafe {
            store.calendarWithIdentifier(&NSString::from_str(id))
        });
    if resolved.is_empty() {
        return MacCalendarEvents {
            events: Vec::new(),
            missing,
        };
    }

    let cal_array = NSArray::from_retained_slice(&resolved);
    let spans = split_spans(start_unix, end_unix, MAX_PREDICATE_SPAN_DAYS * 86_400);
    let mut collected = Vec::new();

    for (span_start, span_end) in spans {
        let start_date = NSDate::dateWithTimeIntervalSince1970(span_start as f64);
        let end_date = NSDate::dateWithTimeIntervalSince1970(span_end as f64);
        let predicate = unsafe {
            store.predicateForEventsWithStartDate_endDate_calendars(
                &start_date,
                &end_date,
                Some(&cal_array),
            )
        };
        let events = unsafe { store.eventsMatchingPredicate(&predicate) };
        for ev in events.iter() {
            let Some(cal) = (unsafe { ev.calendar() }) else {
                continue;
            };
            let calendar_identifier = unsafe { cal.calendarIdentifier() }.to_string();
            let start_ns = unsafe { ev.startDate() };
            let start_secs = start_ns.timeIntervalSince1970();
            let end_ns = unsafe { ev.endDate() };
            let end_secs = Some(end_ns.timeIntervalSince1970());
            let all_day = unsafe { ev.isAllDay() };

            let Some((start_at, end_at)) = normalize_event_times(start_secs, end_secs, all_day)
            else {
                continue;
            };

            let occ_start = unsafe { ev.occurrenceDate() }
                .and_then(|d| unix_to_utc_rfc3339(d.timeIntervalSince1970()))
                .unwrap_or_else(|| start_at.clone());

            let ext_uid = unsafe { ev.calendarItemExternalIdentifier() }
                .map(|s| s.to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| unsafe { ev.calendarItemIdentifier() }.to_string());

            let title = unsafe { ev.title() }.to_string();
            let location = non_empty_trimmed(unsafe { ev.location() }.map(|s| s.to_string()));
            let description = non_empty_trimmed(unsafe { ev.notes() }.map(|s| s.to_string()));
            let url = non_empty_trimmed(
                unsafe { ev.URL() }
                    .and_then(|u| u.absoluteString())
                    .map(|s| s.to_string()),
            );

            collected.push(MacCalendarEvent {
                calendar_identifier,
                occurrence_key: occurrence_key(&ext_uid, &occ_start),
                title,
                start_at,
                end_at,
                all_day,
                location,
                description,
                url,
            });
        }
    }

    MacCalendarEvents {
        events: dedupe_events(collected),
        missing,
    }
}
