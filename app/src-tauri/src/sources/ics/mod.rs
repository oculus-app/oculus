//! Calendar links (`.ics`): secret storage via keyd (`calendar.link.<id>`),
//! pure RFC 5545 parsing (`icalendar`) and recurrence expansion (`rrule` +
//! `chrono-tz`). See `docs/calendar.md`.

pub mod command;
mod expand;
mod parse;
mod store;
mod tz;

#[cfg(test)]
mod tests;

use std::path::Path;

use chrono::{DateTime, Utc};

use crate::db::store::ExternalEvent;
pub use tz::LocalZone;

/// Past horizon of expanded occurrences (180 days back).
pub const WINDOW_PAST_DAYS: i64 = 180;
/// Future horizon of expanded occurrences (400 days ahead).
pub const WINDOW_FUTURE_DAYS: i64 = 400;
/// Maximum occurrences kept per calendar; a runaway rule stops here.
pub const MAX_OCCURRENCES: usize = 5_000;
/// Shown on the calendar row when a feed hits [`MAX_OCCURRENCES`].
pub const TRUNCATED_NOTICE: &str = "Stopped at 5,000 events — a repeating rule was too long.";

/// One parsed occurrence before its calendar id prefix is attached.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
pub struct ParsedEvent {
    /// Stable 16-char hex hash of `UID + start_at`.
    pub key: String,
    pub title: String,
    pub start_at: String,
    pub end_at: Option<String>,
    pub all_day: bool,
    pub location: Option<String>,
    pub description: Option<String>,
    pub url: Option<String>,
}

/// Output of parsing and expanding one `.ics` feed.
#[derive(Debug, Clone)]
pub struct ParsedFeed {
    pub cal_name: Option<String>,
    pub events: Vec<ParsedEvent>,
    pub truncated: bool,
}

impl ParsedFeed {
    /// Attaches `ext_<calendar_id>_` to every occurrence key for `external_events`.
    pub fn into_external_events(self, calendar_id: i64) -> (Vec<ExternalEvent>, bool) {
        let events = self
            .events
            .into_iter()
            .map(|e| ExternalEvent {
                id: format!("ext_{calendar_id}_{}", e.key),
                title: e.title,
                start_at: e.start_at,
                end_at: e.end_at,
                all_day: e.all_day,
                location: e.location,
                description: e.description,
                url: e.url,
            })
            .collect();
        (events, self.truncated)
    }
}

/// Returned by `calendar_link_probe` before a row exists in `external_calendars`.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct LinkProbeResult {
    pub cal_name: Option<String>,
    pub events: Vec<ParsedEvent>,
    pub truncated: bool,
}

/// Returned by `calendar_link_fetch` for an existing link calendar.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct LinkFetchResult {
    pub events: Vec<ExternalEvent>,
    pub truncated: bool,
}

/// Pure entry point: parses `.ics` bytes and expands occurrences around `now`
/// in `local` time.
pub fn parse_at(bytes: &[u8], now: DateTime<Utc>, local: LocalZone) -> Result<ParsedFeed, String> {
    let raw = parse::parse_raw(bytes)?;
    Ok(expand::expand(&raw, now, local))
}

/// Parses `.ics` bytes using the current wall clock and system time zone.
pub fn parse(bytes: &[u8]) -> Result<ParsedFeed, String> {
    parse_at(bytes, Utc::now(), LocalZone::System)
}

/// Probes `url` once (without storing it) and returns the parsed feed.
pub fn probe_url(url: &str) -> Result<LinkProbeResult, String> {
    let bytes = store::probe_bytes(url)?;
    let feed = parse(&bytes)?;
    Ok(LinkProbeResult {
        cal_name: feed.cal_name,
        events: feed.events,
        truncated: feed.truncated,
    })
}

/// Stores or replaces the address for `calendar_id` in keyd (or keychain).
pub fn set_link_url(data_dir: &Path, calendar_id: i64, url: &str) -> Result<(), String> {
    store::store_url(data_dir, calendar_id, url)
}

/// Deletes the stored address for `calendar_id` from keyd (or keychain).
pub fn delete_link_url(data_dir: &Path, calendar_id: i64) -> Result<(), String> {
    store::delete_url(data_dir, calendar_id)
}

/// Fetches and parses `calendar_id` via keyd (or keychain fallback), returning
/// ready-to-insert `ExternalEvent` rows for both the app and the CLI.
pub fn fetch_calendar_link(data_dir: &Path, calendar_id: i64) -> Result<LinkFetchResult, String> {
    let bytes = store::fetch_bytes(data_dir, calendar_id)?;
    let feed = parse(&bytes)?;
    let (events, truncated) = feed.into_external_events(calendar_id);
    Ok(LinkFetchResult { events, truncated })
}
