//! Imported calendars' events (`external_events`, migration 78). The app writes
//! them through the `external_events_replace` command
//! (`sources/calendar/command.rs`) and the CLI calls this directly, so both
//! make the same rows. See `docs/calendar.md`.

use sqlx::SqlitePool;

/// One imported occurrence. Times follow `calendar_events`: UTC `Z` instants.
/// All day, as Canvas sends one, `start_at` is the instant the local day
/// begins and `end_at` the next day's (exclusive), or NULL for one day.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
pub struct ExternalEvent {
    /// `ext_<calendar id>_<hash of uid + occurrence start>`, stable across refreshes.
    pub id: String,
    pub title: String,
    pub start_at: String,
    pub end_at: Option<String>,
    pub all_day: bool,
    pub location: Option<String>,
    pub description: Option<String>,
    pub url: Option<String>,
}

/// Replace a calendar's events with what its source just returned, in one
/// transaction, then stamp `synced_at` and clear `last_error`. Every id must
/// carry the calendar's `ext_<id>_` prefix; a repeated id keeps its first row.
/// Events equal to the stored ones on a row with no error write nothing and
/// return false: a refresh that found no change leaves the row untouched.
pub async fn replace_external_events(
    pool: &SqlitePool,
    calendar_id: i64,
    events: &[ExternalEvent],
) -> Result<bool, String> {
    let prefix = format!("ext_{calendar_id}_");
    if let Some(e) = events.iter().find(|e| !e.id.starts_with(&prefix)) {
        return Err(format!(
            "event id {} is not in calendar {calendar_id}",
            e.id
        ));
    }
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let found: Option<Option<String>> =
        sqlx::query_scalar("SELECT last_error FROM external_calendars WHERE id = ?1")
            .bind(calendar_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;
    let Some(last_error) = found else {
        return Err(format!("no calendar {calendar_id}"));
    };
    if last_error.is_none() && stored_events(&mut tx, calendar_id).await? == first_of_each(events) {
        return Ok(false);
    }
    sqlx::query("DELETE FROM external_events WHERE calendar_id = ?1")
        .bind(calendar_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    for e in events {
        sqlx::query(
            "INSERT INTO external_events
               (id, calendar_id, title, start_at, end_at, all_day, location, description, url)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO NOTHING",
        )
        .bind(&e.id)
        .bind(calendar_id)
        .bind(&e.title)
        .bind(&e.start_at)
        .bind(&e.end_at)
        .bind(i64::from(e.all_day))
        .bind(&e.location)
        .bind(&e.description)
        .bind(&e.url)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    }
    sqlx::query(
        "UPDATE external_calendars SET synced_at = datetime('now'), last_error = NULL WHERE id = ?1",
    )
    .bind(calendar_id)
    .execute(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(true)
}

type EventRow = (
    String,
    String,
    String,
    Option<String>,
    i64,
    Option<String>,
    Option<String>,
    Option<String>,
);

/// A calendar's stored events, by id.
async fn stored_events(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    calendar_id: i64,
) -> Result<Vec<ExternalEvent>, String> {
    let rows: Vec<EventRow> = sqlx::query_as(
        "SELECT id, title, start_at, end_at, all_day, location, description, url
           FROM external_events WHERE calendar_id = ?1 ORDER BY id",
    )
    .bind(calendar_id)
    .fetch_all(&mut **tx)
    .await
    .map_err(|e| e.to_string())?;
    Ok(rows
        .into_iter()
        .map(
            |(id, title, start_at, end_at, all_day, location, description, url)| ExternalEvent {
                id,
                title,
                start_at,
                end_at,
                all_day: all_day != 0,
                location,
                description,
                url,
            },
        )
        .collect())
}

/// What the insert keeps of `events` (the first row of each id), by id.
fn first_of_each(events: &[ExternalEvent]) -> Vec<ExternalEvent> {
    let mut seen = std::collections::HashSet::new();
    let mut kept: Vec<ExternalEvent> = events
        .iter()
        .filter(|e| seen.insert(e.id.as_str()))
        .cloned()
        .collect();
    kept.sort_by(|a, b| a.id.cmp(&b.id));
    kept
}

/// One `calendar_exports` row (migration 78): an exported Oculus item and the
/// Calendar event it was written to.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
pub struct CalendarExport {
    pub oculus_id: String,
    /// `calendarItemIdentifier`, tab, `calendarItemExternalIdentifier`; empty
    /// while the event is only planned (written before its Calendar save).
    pub external_id: String,
    pub fingerprint: String,
    pub remote_modified_at: Option<String>,
}

/// Upserts `rows` and deletes `deletes` from an export calendar's mappings in
/// one transaction, so a quit never keeps half of what a step decided.
pub async fn write_calendar_exports(
    pool: &SqlitePool,
    calendar_id: i64,
    rows: &[CalendarExport],
    deletes: &[String],
) -> Result<(), String> {
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let found: Option<i64> = sqlx::query_scalar("SELECT id FROM external_calendars WHERE id = ?1")
        .bind(calendar_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    if found.is_none() {
        return Err(format!("no calendar {calendar_id}"));
    }
    for r in rows {
        sqlx::query(
            "INSERT INTO calendar_exports
               (calendar_id, oculus_id, external_id, fingerprint, remote_modified_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(calendar_id, oculus_id) DO UPDATE SET
               external_id = excluded.external_id,
               fingerprint = excluded.fingerprint,
               remote_modified_at = excluded.remote_modified_at",
        )
        .bind(calendar_id)
        .bind(&r.oculus_id)
        .bind(&r.external_id)
        .bind(&r.fingerprint)
        .bind(&r.remote_modified_at)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    }
    for id in deletes {
        sqlx::query("DELETE FROM calendar_exports WHERE calendar_id = ?1 AND oculus_id = ?2")
            .bind(calendar_id)
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;
    }
    tx.commit().await.map_err(|e| e.to_string())
}

/// One connected calendar's id and display name, for headless refreshes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExternalCalendarRef {
    pub id: i64,
    pub name: String,
}

/// Every imported calendar link (`source = 'link' AND role = 'import'`), oldest
/// first, for the CLI's scrape calendar step.
pub async fn link_calendars(pool: &SqlitePool) -> Result<Vec<ExternalCalendarRef>, String> {
    let rows: Vec<(i64, String)> = sqlx::query_as(
        "SELECT id, name FROM external_calendars
          WHERE source = 'link' AND role = 'import'
          ORDER BY id",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(rows
        .into_iter()
        .map(|(id, name)| ExternalCalendarRef { id, name })
        .collect())
}

/// Record a failed refresh, keeping the calendar's last good events.
pub async fn set_external_calendar_error(
    pool: &SqlitePool,
    calendar_id: i64,
    message: &str,
) -> Result<(), String> {
    sqlx::query("UPDATE external_calendars SET last_error = ?2 WHERE id = ?1")
        .bind(calendar_id)
        .bind(message)
        .execute(pool)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}
