//! Tauri commands for calendar links: probe before saving, store/delete the
//! secret address, and fetch/parse an existing link calendar.

use super::{
    delete_link_url, fetch_calendar_link, probe_url, set_link_url, LinkFetchResult, LinkProbeResult,
};

/// Fetches and parses a pasted calendar address once without storing it.
/// Used by Add and Change address to validate the feed and read `X-WR-CALNAME`.
#[tauri::command]
pub async fn calendar_link_probe(url: String) -> Result<LinkProbeResult, String> {
    crate::runtime::blocking::run(move || probe_url(&url)).await
}

/// Stores or replaces the secret address for `calendar_id` in keyd (or the
/// keychain fallback when keyd is absent).
#[tauri::command]
pub async fn calendar_link_set_url(calendar_id: i64, url: String) -> Result<(), String> {
    crate::runtime::blocking::run(move || {
        set_link_url(&crate::library::paths::data_dir(), calendar_id, &url)
    })
    .await
}

/// Deletes the stored secret address for `calendar_id` from keyd (or keychain).
#[tauri::command]
pub async fn calendar_link_delete_url(calendar_id: i64) -> Result<(), String> {
    crate::runtime::blocking::run(move || {
        delete_link_url(&crate::library::paths::data_dir(), calendar_id)
    })
    .await
}

/// Fetches and parses `calendar_id` through keyd (or keychain fallback); the
/// frontend writes the returned rows with `replaceExternalEvents`.
#[tauri::command]
pub async fn calendar_link_fetch(calendar_id: i64) -> Result<LinkFetchResult, String> {
    crate::runtime::blocking::run(move || {
        fetch_calendar_link(&crate::library::paths::data_dir(), calendar_id)
    })
    .await
}
