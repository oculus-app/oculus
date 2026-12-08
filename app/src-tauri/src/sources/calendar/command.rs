//! The Tauri command the frontend syncs a course's calendar through.

use super::fetch::fetch;
use super::CalendarEvent;

use crate::sources::canvas::Canvas;

/// The frontend's `syncCalendar`: fetch one course's calendar and replace its
/// stored rows in one transaction (the pooled SQL plugin can't hold one);
/// answers how many events it has.
#[tauri::command]
pub async fn calendar_sync_events(canvas_course_id: i64) -> Result<usize, String> {
    let events: Vec<CalendarEvent> = crate::runtime::blocking::run(move || {
        let canvas = Canvas::open(&crate::library::paths::data_dir());
        canvas.check_keyd()?;
        fetch(&canvas, canvas_course_id)
    })
    .await?;
    let pool = crate::db::store::open_pool().await?;
    let stored = crate::db::store::replace_calendar_events(&pool, canvas_course_id, &events).await;
    pool.close().await;
    stored.map(|()| events.len())
}

/// The frontend's `replaceExternalEvents`: the SQL plugin pools its
/// connections, so the delete-and-insert transaction runs here.
#[tauri::command]
pub async fn external_events_replace(
    calendar_id: i64,
    events: Vec<crate::db::store::ExternalEvent>,
) -> Result<bool, String> {
    let pool = crate::db::store::open_pool().await?;
    crate::db::store::replace_external_events(&pool, calendar_id, &events).await
}

/// The frontend's `writeCalendarExports`: one export step's mapping writes in
/// one transaction, which the pooled SQL plugin can't hold.
#[tauri::command]
pub async fn calendar_exports_write(
    calendar_id: i64,
    rows: Vec<crate::db::store::CalendarExport>,
    deletes: Vec<String>,
) -> Result<(), String> {
    let pool = crate::db::store::open_pool().await?;
    crate::db::store::write_calendar_exports(&pool, calendar_id, &rows, &deletes).await
}
