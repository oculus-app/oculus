//! Oculus's own calendars in the Mac's Calendar (Oculus, Oculus Classes,
//! Oculus Deadlines): create one, read it, and write a batch of creates,
//! updates and deletes to it.
//!
//! The merge (what to pull, what to push) is TypeScript over plain objects
//! (`lib/planning/calendar/export/`); this side only carries it out. Every
//! lookup and write is confined to the one calendar identifier it is given
//! (`pick_owned_item`), so no other calendar's events are ever touched, the
//! other Oculus calendars' included. Nothing here requests access: every
//! command checks the status first.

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

/// Which of Oculus's calendars a command means: `external_calendars.export_slot`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExportSlot {
    /// Notes and tasks.
    Own,
    Classes,
    Deadlines,
}

impl ExportSlot {
    /// The calendar's title, which adoption matches exactly (`pick_adoptable`).
    pub fn title(self) -> &'static str {
        match self {
            Self::Own => "Oculus",
            Self::Classes => "Oculus Classes",
            Self::Deadlines => "Oculus Deadlines",
        }
    }

    /// The calendar's colour in Calendar, as sRGB bytes: the tag palette's
    /// indigo, teal and rose, which its `external_calendars` row names too.
    pub fn rgb(self) -> (u8, u8, u8) {
        match self {
            Self::Own => (0x5e, 0x6a, 0xd2),
            Self::Classes => (0x2f, 0x9a, 0x9a),
            Self::Deadlines => (0xd0, 0x58, 0x6f),
        }
    }
}

/// One event read from an export calendar.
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

/// What `mac_calendar_delete_export` did to the calendar.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TurnOffOutcome {
    /// The calendar left Calendar.
    Removed,
    /// Oculus's events left it; it stays with events Oculus did not write.
    Kept,
    /// No calendar has that identifier.
    Gone,
}

/// How far either side of now a turn-off looks for events Oculus did not
/// write, and the span of each EventKit predicate it reads them with (its cap
/// is four years per predicate).
pub const TURN_OFF_YEARS: i64 = 50;
pub const TURN_OFF_PREDICATE_DAYS: i64 = 1_400;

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
