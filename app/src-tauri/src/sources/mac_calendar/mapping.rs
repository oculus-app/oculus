//! Pure mapping, span splitting, colour conversion and ID generation for
//! EventKit calendars and events. Kept separate from `EKEventStore` so every
//! rule is unit-tested without raising any macOS permission prompt.

use std::collections::HashSet;

use chrono::{DateTime, Local, NaiveTime, TimeZone, Utc};
use objc2_core_graphics::{kCGColorSpaceSRGB, CGColor, CGColorRenderingIntent, CGColorSpace};
use objc2_event_kit::{EKAuthorizationStatus, EKSourceType};
use sha2::{Digest, Sha256};

use super::{
    MacCalendarEvent, MacCalendarStatus, MacSourceType, WINDOW_DAYS_AHEAD, WINDOW_DAYS_BACK,
};

const SECS_PER_DAY: i64 = 86_400;

/// Maps EventKit's `EKAuthorizationStatus` (both macOS 14+ and pre-14
/// `Authorized`, which shares value 3 with `FullAccess`) to our enum.
pub fn status_from_ek(status: EKAuthorizationStatus) -> MacCalendarStatus {
    status_from_raw(status.0)
}

pub fn status_from_raw(raw: isize) -> MacCalendarStatus {
    match raw {
        0 => MacCalendarStatus::NotDetermined,
        1 => MacCalendarStatus::Restricted,
        2 => MacCalendarStatus::Denied,
        3 => MacCalendarStatus::Full,
        4 => MacCalendarStatus::WriteOnly,
        _ => MacCalendarStatus::Denied,
    }
}

pub fn source_type_from_ek(source_type: EKSourceType) -> MacSourceType {
    match source_type {
        EKSourceType::Local => MacSourceType::Local,
        EKSourceType::Exchange => MacSourceType::Exchange,
        EKSourceType::CalDAV => MacSourceType::Caldav,
        EKSourceType::MobileMe => MacSourceType::MobileMe,
        EKSourceType::Subscribed => MacSourceType::Subscribed,
        EKSourceType::Birthdays => MacSourceType::Birthdays,
        _ => MacSourceType::Other,
    }
}

/// Formats the account subtitle shown under a Mac calendar's name.
pub fn format_account(source_title: &str, source_type: MacSourceType) -> String {
    let trimmed = source_title.trim();
    if trimmed.is_empty() {
        return match source_type {
            MacSourceType::Local => "On My Mac".into(),
            MacSourceType::Exchange => "Exchange".into(),
            MacSourceType::Caldav => "CalDAV".into(),
            MacSourceType::MobileMe => "iCloud".into(),
            MacSourceType::Subscribed => "Subscribed".into(),
            MacSourceType::Birthdays => "Birthdays".into(),
            MacSourceType::Other => "Mac Calendar".into(),
        };
    }
    let lower = trimmed.to_ascii_lowercase();
    if trimmed.contains('@') {
        if source_type == MacSourceType::Exchange && !lower.starts_with("exchange") {
            return format!("Exchange · {trimmed}");
        }
        if matches!(source_type, MacSourceType::Caldav | MacSourceType::Other)
            && (lower.ends_with("@gmail.com") || lower.ends_with("@googlemail.com"))
            && !lower.starts_with("google")
        {
            return format!("Google · {trimmed}");
        }
    }
    trimmed.to_owned()
}

/// Computes `(start_unix, end_unix)` for the EventKit fetch window around `now_unix`.
pub fn window_bounds(now_unix: i64) -> (i64, i64) {
    (
        now_unix - WINDOW_DAYS_BACK * SECS_PER_DAY,
        now_unix + WINDOW_DAYS_AHEAD * SECS_PER_DAY,
    )
}

/// Splits `[start_unix, end_unix]` into contiguous spans of at most `max_span_secs`.
pub fn split_spans(start_unix: i64, end_unix: i64, max_span_secs: i64) -> Vec<(i64, i64)> {
    if end_unix <= start_unix || max_span_secs <= 0 {
        return Vec::new();
    }
    let mut spans = Vec::new();
    let mut cursor = start_unix;
    while cursor < end_unix {
        let next = cursor.saturating_add(max_span_secs).min(end_unix);
        spans.push((cursor, next));
        cursor = next;
    }
    spans
}

/// Stable 24-hex-char occurrence hash from EventKit's external identifier and
/// the occurrence's UTC start timestamp.
pub fn occurrence_key(external_id: &str, occurrence_start: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(external_id.as_bytes());
    hasher.update(b"\0");
    hasher.update(occurrence_start.as_bytes());
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(24);
    for byte in &digest[..12] {
        hex.push_str(&format!("{byte:02x}"));
    }
    hex
}

/// Builds a full `external_events.id` matching `store::replace_external_events`.
pub fn external_event_id(calendar_id: i64, external_id: &str, occurrence_start: &str) -> String {
    format!(
        "ext_{calendar_id}_{}",
        occurrence_key(external_id, occurrence_start)
    )
}

/// Formats a Unix timestamp (seconds, fractional allowed) as UTC RFC3339 `Z`.
pub fn unix_to_utc_rfc3339(secs: f64) -> Option<String> {
    if !secs.is_finite() {
        return None;
    }
    let whole = secs.floor() as i64;
    let dt = DateTime::<Utc>::from_timestamp(whole, 0)?;
    Some(dt.format("%Y-%m-%dT%H:%M:%SZ").to_string())
}

/// Normalises an EventKit event's start and end instants into Oculus's UTC `Z`
/// representation. EventKit represents all-day ends inclusively (`23:59:59`
/// local); this converts them to the exclusive next local midnight.
pub fn normalize_event_times(
    start_unix: f64,
    end_unix: Option<f64>,
    all_day: bool,
) -> Option<(String, Option<String>)> {
    if !start_unix.is_finite() {
        return None;
    }
    let start_dt = DateTime::<Utc>::from_timestamp(start_unix.floor() as i64, 0)?;
    let start_at = start_dt.format("%Y-%m-%dT%H:%M:%SZ").to_string();

    if all_day {
        let Some(end_secs) = end_unix.filter(|s| s.is_finite()) else {
            return Some((start_at, None));
        };
        let end_dt = DateTime::<Utc>::from_timestamp(end_secs.floor() as i64, 0)?;
        let end_local = end_dt.with_timezone(&Local);
        let midnight = NaiveTime::from_hms_opt(0, 0, 0)?;
        let exclusive_local = if end_local.time() == midnight && end_dt > start_dt {
            end_local
        } else {
            let next_date = end_local.date_naive().succ_opt()?;
            let next_naive = next_date.and_time(midnight);
            let mapped = Local.from_local_datetime(&next_naive);
            mapped.earliest().or_else(|| mapped.latest())?
        };
        let end_utc = exclusive_local.with_timezone(&Utc);
        let end_at = (end_utc > start_dt).then(|| end_utc.format("%Y-%m-%dT%H:%M:%SZ").to_string());
        return Some((start_at, end_at));
    }

    let end_at = end_unix
        .filter(|s| s.is_finite())
        .and_then(|s| DateTime::<Utc>::from_timestamp(s.floor() as i64, 0))
        .filter(|end_dt| *end_dt > start_dt)
        .map(|end_dt| end_dt.format("%Y-%m-%dT%H:%M:%SZ").to_string());
    Some((start_at, end_at))
}

/// Converts a `CGColor` from any CoreGraphics colour space into an sRGB
/// `#rrggbb` hex string.
pub fn cg_color_to_srgb_hex(color: &CGColor) -> Option<String> {
    let srgb_space = CGColorSpace::with_name(Some(unsafe { kCGColorSpaceSRGB }))?;
    let converted = unsafe {
        CGColor::new_copy_by_matching_to_color_space(
            Some(&srgb_space),
            CGColorRenderingIntent::RenderingIntentDefault,
            Some(color),
            None,
        )
    };
    let active = converted.as_deref().unwrap_or(color);
    let count = CGColor::number_of_components(Some(active));
    let ptr = CGColor::components(Some(active));
    if ptr.is_null() {
        return None;
    }
    let components = unsafe { std::slice::from_raw_parts(ptr, count) };
    match components {
        [r, g, b, ..] if count >= 3 => Some(srgb_components_to_hex(*r, *g, *b)),
        [gray, ..] if count >= 1 => Some(srgb_components_to_hex(*gray, *gray, *gray)),
        _ => None,
    }
}

pub fn srgb_components_to_hex(r: f64, g: f64, b: f64) -> String {
    let byte = |v: f64| -> u8 { (v.clamp(0.0, 1.0) * 255.0).round() as u8 };
    format!("#{:02x}{:02x}{:02x}", byte(r), byte(g), byte(b))
}

/// Drops duplicate occurrences produced when an event crosses a predicate span
/// boundary, keeping the first occurrence seen per `(calendar, occurrence_key)`.
pub fn dedupe_events(events: Vec<MacCalendarEvent>) -> Vec<MacCalendarEvent> {
    let mut seen = HashSet::with_capacity(events.len());
    let mut out = Vec::with_capacity(events.len());
    for ev in events {
        let key = (ev.calendar_identifier.clone(), ev.occurrence_key.clone());
        if seen.insert(key) {
            out.push(ev);
        }
    }
    out
}

pub fn non_empty_trimmed(value: Option<String>) -> Option<String> {
    value.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty())
}

/// Splits `identifiers` into what `resolve` found and the ones it didn't.
pub fn resolve_each<T>(
    identifiers: &[String],
    resolve: impl Fn(&str) -> Option<T>,
) -> (Vec<T>, Vec<String>) {
    let mut found = Vec::new();
    let mut missing = Vec::new();
    for id in identifiers {
        match resolve(id) {
            Some(t) => found.push(t),
            None => missing.push(id.clone()),
        }
    }
    (found, missing)
}
