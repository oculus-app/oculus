//! Tauri commands exposing macOS Calendar (EventKit) to the frontend.

use chrono::Utc;

use super::mapping::window_bounds;
use super::store::{
    authorization_status, fetch_events_in_store, list_calendars_in_store, request_full_access,
    with_store,
};
use super::{MacCalendarEvents, MacCalendarInfo, MacCalendarStatus};

/// Returns macOS Calendar authorization status without prompting.
#[tauri::command]
pub async fn mac_calendar_status() -> Result<MacCalendarStatus, String> {
    crate::runtime::blocking::run(|| Ok(authorization_status())).await
}

/// Prompts for full macOS Calendar access (if not yet determined) and returns
/// the resulting authorization status.
#[tauri::command]
pub async fn mac_calendar_connect() -> Result<MacCalendarStatus, String> {
    request_full_access().await
}

/// Lists all calendars from macOS Calendar. Requires full access.
#[tauri::command]
pub async fn mac_calendar_list() -> Result<Vec<MacCalendarInfo>, String> {
    crate::runtime::blocking::run(|| {
        if authorization_status() != MacCalendarStatus::Full {
            return Err("Oculus does not have access to Mac Calendar".into());
        }
        Ok(with_store(list_calendars_in_store))
    })
    .await
}

/// Fetches expanded occurrences for `identifiers` over the 180-day-back to
/// 400-day-ahead window, naming any calendar EventKit can't find. Requires
/// full access.
#[tauri::command]
pub async fn mac_calendar_events(identifiers: Vec<String>) -> Result<MacCalendarEvents, String> {
    crate::runtime::blocking::run(move || {
        if authorization_status() != MacCalendarStatus::Full {
            return Err("Oculus does not have access to Mac Calendar".into());
        }
        if identifiers.is_empty() {
            return Ok(MacCalendarEvents::default());
        }
        let (start, end) = window_bounds(Utc::now().timestamp());
        Ok(with_store(|store| {
            fetch_events_in_store(store, &identifiers, start, end)
        }))
    })
    .await
}
