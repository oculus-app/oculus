//! Oculus's own calendar in the Mac's Calendar ("Oculus"): create it, read
//! it, and write a batch of creates, updates and deletes to it.
//!
//! The merge (what to pull, what to push) is TypeScript over plain objects
//! (`lib/planning/calendar/export/`); this side only carries it out. Every
//! lookup and write is confined to the export calendar's identifier
//! (`pick_owned_item`), so no other calendar's events are ever touched.
//! Nothing here requests access: every command checks the status first.

pub mod command;
pub mod plan;
pub mod store;
#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};

/// The export window: 30 days back, 400 ahead.
pub const EXPORT_DAYS_BACK: i64 = 30;
pub const EXPORT_DAYS_AHEAD: i64 = 400;

/// What a timed instant (deadline, note, task) lasts in Calendar.
pub const INSTANT_DURATION_SECS: i64 = 15 * 60;

/// The title Oculus gives the calendar it creates.
pub const EXPORT_CALENDAR_TITLE: &str = "Oculus";

/// One event read from the export calendar.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacExportEvent {
    pub calendar_identifier: String,
    /// `calendarItemIdentifier`: the fast lookup, which a CalDAV sync can change.
    pub item_id: String,
    /// `calendarItemExternalIdentifier`: the server's UID, the fallback.
    pub external_id: Option<String>,
    pub title: String,
    pub start_at: String,
    pub end_at: Option<String>,
    pub all_day: bool,
    pub location: Option<String>,
    pub description: Option<String>,
    pub url: Option<String>,
    pub last_modified_at: Option<String>,
}

/// `mac_calendar_export_read`'s answer; `calendar_exists` false means the
/// student deleted the calendar (or it was never made).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacExportReadResult {
    pub calendar_exists: bool,
    pub events: Vec<MacExportEvent>,
}

/// The identifiers a `calendar_exports` row holds for one mapped event.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacExportKnownRef {
    pub item_id: String,
    pub external_id: Option<String>,
}

/// An event's fields as Oculus writes them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacExportWriteEvent {
    pub oculus_id: String,
    pub title: String,
    pub start_at: String,
    pub end_at: Option<String>,
    pub all_day: bool,
    pub location: Option<String>,
    pub description: Option<String>,
    pub url: Option<String>,
    /// Two-way notes keep a location or URL the student added in Calendar,
    /// since a note has neither field to overwrite them with.
    #[serde(default)]
    pub preserve_remote_extras: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacExportUpdateOp {
    pub target: MacExportKnownRef,
    pub event: MacExportWriteEvent,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacExportDeleteOp {
    pub oculus_id: String,
    pub target: MacExportKnownRef,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacExportBatch {
    pub creates: Vec<MacExportWriteEvent>,
    pub updates: Vec<MacExportUpdateOp>,
    pub deletes: Vec<MacExportDeleteOp>,
}

/// An event saved by a batch, with the identifiers to store for it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacExportSaved {
    pub oculus_id: String,
    pub item_id: String,
    pub external_id: Option<String>,
    pub last_modified_at: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacExportApplyResult {
    pub saved: Vec<MacExportSaved>,
    /// Deletes done, or whose event was already gone.
    pub deleted: Vec<String>,
}
