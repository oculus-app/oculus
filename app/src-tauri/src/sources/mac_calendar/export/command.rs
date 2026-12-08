//! Tauri commands for the export calendars. Each needs full access and
//! returns an error without it; none of them asks for access.

use chrono::Utc;

use super::store::{
    apply_export_batch_in_store, create_export_calendar_in_store, find_export_calendar_in_store,
    read_export_calendar_in_store, turn_off_export_calendar_in_store,
};
use super::{
    ExportSlot, MacExportApplyResult, MacExportBatch, MacExportKnownRef, MacExportReadResult,
    TurnOffOutcome, EXPORT_DAYS_AHEAD, EXPORT_DAYS_BACK, TURN_OFF_YEARS,
};
use crate::sources::mac_calendar::store::{authorization_status, with_store};
use crate::sources::mac_calendar::{MacCalendarInfo, MacCalendarStatus};

fn require_full_access() -> Result<(), String> {
    if authorization_status() == MacCalendarStatus::Full {
        Ok(())
    } else {
        Err("Oculus doesn't have full access to Calendar".into())
    }
}

/// Creates the slot's calendar.
#[tauri::command]
pub async fn mac_calendar_create_export(slot: ExportSlot) -> Result<MacCalendarInfo, String> {
    crate::runtime::blocking::run(move || {
        require_full_access()?;
        with_store(|store| create_export_calendar_in_store(store, slot))
    })
    .await
}

/// Finds the slot's calendar under a new identifier, if there is one.
#[tauri::command]
pub async fn mac_calendar_find_export(
    slot: ExportSlot,
    known: Vec<MacExportKnownRef>,
) -> Result<Option<MacCalendarInfo>, String> {
    crate::runtime::blocking::run(move || {
        require_full_access()?;
        Ok(with_store(|store| {
            find_export_calendar_in_store(store, slot.title(), &known)
        }))
    })
    .await
}

/// Turns one export calendar off: removes it if every event in it, 50 years
/// either side of now, is one of `known` (its mapped events), else only those.
#[tauri::command]
pub async fn mac_calendar_delete_export(
    calendar_identifier: String,
    known: Vec<MacExportKnownRef>,
) -> Result<TurnOffOutcome, String> {
    crate::runtime::blocking::run(move || {
        require_full_access()?;
        let now = Utc::now().timestamp();
        let years = TURN_OFF_YEARS * 365 * 86_400;
        with_store(|store| {
            turn_off_export_calendar_in_store(
                store,
                &calendar_identifier,
                &known,
                now - years,
                now + years,
            )
        })
    })
    .await
}

/// Reads one export calendar over its window plus every mapped event.
#[tauri::command]
pub async fn mac_calendar_export_read(
    calendar_identifier: String,
    known: Vec<MacExportKnownRef>,
) -> Result<MacExportReadResult, String> {
    crate::runtime::blocking::run(move || {
        require_full_access()?;
        let now = Utc::now().timestamp();
        let (start, end) = (
            now - EXPORT_DAYS_BACK * 86_400,
            now + EXPORT_DAYS_AHEAD * 86_400,
        );
        Ok(with_store(|store| {
            read_export_calendar_in_store(store, &calendar_identifier, &known, start, end)
        }))
    })
    .await
}

/// Writes one batch to one export calendar with a single commit.
#[tauri::command]
pub async fn mac_calendar_export_apply(
    calendar_identifier: String,
    batch: MacExportBatch,
) -> Result<MacExportApplyResult, String> {
    crate::runtime::blocking::run(move || {
        require_full_access()?;
        with_store(|store| apply_export_batch_in_store(store, &calendar_identifier, &batch))
    })
    .await
}
