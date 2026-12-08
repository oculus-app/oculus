//! macOS Calendar bridge over EventKit (`objc2-event-kit`).
//!
//! Reads calendar lists and events from every account configured in macOS
//! System Settings (iCloud, Google, Exchange, On My Mac) through one lazily
//! created `EKEventStore` kept for the app's life. All blocking EventKit calls
//! run via `runtime::blocking::run`. Never used by the unbundled `oculus` CLI.
//! `export` writes Oculus's own calendar through the same store; `notice`
//! tells the frontend when Calendar's data changes.

pub mod command;
pub mod export;
pub mod mapping;
pub mod notice;
pub mod store;
#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};

/// The import read window: 180 days back, 400 ahead.
pub const WINDOW_DAYS_BACK: i64 = 180;
pub const WINDOW_DAYS_AHEAD: i64 = 400;
/// Maximum predicate span passed to EventKit per query (well under its 4-year cap).
pub const MAX_PREDICATE_SPAN_DAYS: i64 = 180;

/// Current macOS Calendar authorization state from `authorizationStatusForEntityType`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MacCalendarStatus {
    NotDetermined,
    Restricted,
    Denied,
    WriteOnly,
    Full,
}

/// EventKit `EKSourceType`, carried alongside the source title.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MacSourceType {
    Local,
    Exchange,
    Caldav,
    MobileMe,
    Subscribed,
    Birthdays,
    Other,
}

/// One calendar returned by `mac_calendar_list`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacCalendarInfo {
    pub identifier: String,
    pub title: String,
    pub source_title: String,
    pub source_type: MacSourceType,
    /// Display account label (source title, or provider + address when EventKit gives it).
    pub account: String,
    /// Calendar colour converted to sRGB `#rrggbb`, if EventKit supplied one.
    pub color: Option<String>,
    pub allows_content_modifications: bool,
}

/// `mac_calendar_events`' answer: the occurrences, and each asked-for
/// calendar EventKit has no calendar for, whose cached events must stay.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacCalendarEvents {
    pub events: Vec<MacCalendarEvent>,
    pub missing: Vec<String>,
}

/// One expanded event occurrence returned by `mac_calendar_events`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacCalendarEvent {
    pub calendar_identifier: String,
    /// Stable hex hash of `calendarItemExternalIdentifier` + occurrence start.
    pub occurrence_key: String,
    pub title: String,
    pub start_at: String,
    pub end_at: Option<String>,
    pub all_day: bool,
    pub location: Option<String>,
    pub description: Option<String>,
    pub url: Option<String>,
}
