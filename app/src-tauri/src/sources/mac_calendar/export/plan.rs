//! The pure decisions behind the EventKit adapter: which account the
//! calendar goes in, the bounds an event is written with, and which looked-up
//! item (if any) is ours to touch.

use chrono::{DateTime, Local, NaiveDate, NaiveTime, TimeZone, Utc};

use super::{MacExportKnownRef, INSTANT_DURATION_SECS};
use crate::sources::mac_calendar::MacSourceType;

/// An `EKSource` reduced to what `pick_export_source` reads.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExportSourceCandidate {
    pub title: String,
    pub source_type: MacSourceType,
    pub is_delegate: bool,
}

/// The account an Oculus calendar goes in: iCloud first, so it reaches the
/// phone; else On My Mac; else the default calendar's account, or any other
/// writable one (a Mac with only a Google or Exchange account has no local
/// source to fall back on).
pub fn pick_export_source(
    sources: &[ExportSourceCandidate],
    default_index: Option<usize>,
) -> Option<usize> {
    let writable = |s: &ExportSourceCandidate| {
        !s.is_delegate
            && matches!(
                s.source_type,
                MacSourceType::Caldav
                    | MacSourceType::MobileMe
                    | MacSourceType::Local
                    | MacSourceType::Exchange
            )
    };
    let icloud = |s: &ExportSourceCandidate| {
        !s.is_delegate
            && (s.source_type == MacSourceType::MobileMe
                || (s.source_type == MacSourceType::Caldav
                    && s.title.to_ascii_lowercase().contains("icloud")))
    };
    sources
        .iter()
        .position(icloud)
        .or_else(|| {
            sources
                .iter()
                .position(|s| !s.is_delegate && s.source_type == MacSourceType::Local)
        })
        .or_else(|| default_index.filter(|&i| sources.get(i).is_some_and(writable)))
        .or_else(|| sources.iter().position(writable))
}

/// One item EventKit returned for a lookup: its calendar and identifiers.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ItemRef {
    pub calendar_id: String,
    pub item_id: String,
    pub external_id: Option<String>,
}

/// True only for the one export calendar a read or write is confined to.
pub fn belongs_to_calendar(calendar_id: Option<&str>, export_calendar_id: &str) -> bool {
    !export_calendar_id.is_empty() && calendar_id == Some(export_calendar_id)
}

/// Which looked-up item a mapping means: the one with its item identifier,
/// else the one with its external identifier, and only ever an item in the
/// export calendar. A CalDAV sync can change the item identifier; the
/// external one can be shared by copies in other calendars, hence the scope.
pub fn pick_owned_item(
    candidates: &[ItemRef],
    item_id: &str,
    external_id: Option<&str>,
    export_calendar_id: &str,
) -> Option<usize> {
    let owned = |c: &ItemRef| belongs_to_calendar(Some(&c.calendar_id), export_calendar_id);
    if !item_id.is_empty() {
        if let Some(i) = candidates
            .iter()
            .position(|c| owned(c) && c.item_id == item_id)
        {
            return Some(i);
        }
    }
    let ext = external_id.filter(|s| !s.is_empty())?;
    candidates
        .iter()
        .position(|c| owned(c) && c.external_id.as_deref() == Some(ext))
}

/// What turning an export calendar off removes from Calendar.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TurnOffPlan {
    /// Every event in it is one Oculus wrote: the calendar goes.
    RemoveCalendar,
    /// It holds an event Oculus did not write: only these indices go, and
    /// the calendar stays with the student's events.
    RemoveEvents(Vec<usize>),
}

/// Which of `events` (every event found in the calendar) are Oculus's: those
/// a `known` mapping picks inside `calendar_id` (`pick_owned_item`). The
/// calendar is removed only when nothing else is in it.
pub fn plan_turn_off(
    events: &[ItemRef],
    known: &[MacExportKnownRef],
    calendar_id: &str,
) -> TurnOffPlan {
    let mut ours: Vec<usize> = known
        .iter()
        .filter_map(|k| pick_owned_item(events, &k.item_id, k.external_id.as_deref(), calendar_id))
        .collect();
    ours.sort_unstable();
    ours.dedup();
    let all_ours = events
        .iter()
        .enumerate()
        .all(|(i, e)| !belongs_to_calendar(Some(&e.calendar_id), calendar_id) || ours.contains(&i));
    if all_ours {
        TurnOffPlan::RemoveCalendar
    } else {
        TurnOffPlan::RemoveEvents(ours)
    }
}

/// A calendar that may be one of Oculus's under a new identifier.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AdoptCandidate {
    pub title: String,
    pub writable: bool,
    /// How many of the mapped events it holds.
    pub mapped_events: usize,
}

/// Which calendar to adopt when the stored identifier finds none: a writable
/// one titled `title`, the one holding most mapped events first. A full
/// CalDAV resync or an account switched off and on gives the calendar a new
/// identifier; making another would show every event twice. A row with
/// `known` mapped events adopts only a calendar holding one of them: a
/// same-titled one holding none is a stale copy left in Calendar, not its own.
pub fn pick_adoptable(candidates: &[AdoptCandidate], title: &str, known: usize) -> Option<usize> {
    candidates
        .iter()
        .enumerate()
        .filter(|(_, c)| c.writable && c.title.trim() == title)
        .filter(|(_, c)| known == 0 || c.mapped_events > 0)
        .max_by(|(ia, a), (ib, b)| a.mapped_events.cmp(&b.mapped_events).then(ib.cmp(ia)))
        .map(|(i, _)| i)
}

fn local_at(date: NaiveDate, time: NaiveTime) -> Result<DateTime<Local>, String> {
    let mapped = Local.from_local_datetime(&date.and_time(time));
    mapped
        .earliest()
        .or_else(|| mapped.latest())
        .ok_or_else(|| format!("no local time {date} {time}"))
}

fn parse_utc(raw: &str) -> Result<DateTime<Utc>, String> {
    DateTime::parse_from_rfc3339(raw)
        .map(|d| d.with_timezone(&Utc))
        .map_err(|e| format!("invalid time '{raw}': {e}"))
}

/// Oculus's UTC times as the `(start, end)` Unix seconds EventKit is given.
///
/// An all-day end is exclusive in Oculus and inclusive in EventKit (23:59:59
/// of the last day), the inverse of `mapping::normalize_event_times`. A timed
/// event with no end lasts `INSTANT_DURATION_SECS`, cut at 23:59:59 so a
/// 23:59 deadline stays on its day.
pub fn export_write_bounds(
    start_at: &str,
    end_at: Option<&str>,
    all_day: bool,
) -> Result<(f64, f64), String> {
    let start = parse_utc(start_at)?;
    let end = match end_at.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => Some(parse_utc(raw)?).filter(|e| *e > start),
        None => None,
    };
    let midnight = NaiveTime::MIN;
    let last_second = NaiveTime::from_hms_opt(23, 59, 59).expect("valid time");
    let start_day = start.with_timezone(&Local).date_naive();

    if all_day {
        let last_day = match end {
            Some(e) => {
                let local = e.with_timezone(&Local);
                let day = if local.time() == midnight {
                    local.date_naive().pred_opt().unwrap_or(start_day)
                } else {
                    local.date_naive()
                };
                day.max(start_day)
            }
            None => start_day,
        };
        let from = local_at(start_day, midnight)?;
        let to = local_at(last_day, last_second)?;
        return Ok((from.timestamp() as f64, to.timestamp() as f64));
    }

    let start_secs = start.timestamp();
    let end_secs = match end {
        Some(e) => e.timestamp(),
        None => {
            let day_end = local_at(start_day, last_second)?.timestamp();
            (start_secs + INSTANT_DURATION_SECS)
                .min(day_end)
                .max(start_secs)
        }
    };
    Ok((start_secs as f64, end_secs as f64))
}
