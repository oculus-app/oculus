//! The replay's scratch databases. Nothing reads them after the test, so the
//! journal stays in memory and nothing is synced: a journal file and a sync
//! per statement cost tens of seconds a rig on Windows' CI disk.

use std::path::Path;
use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::SqlitePool;

use super::guard::assert_scratch;

/// A new database file in `scratch` on one connection, with no schema yet.
pub(super) async fn create(scratch: &Path) -> SqlitePool {
    let database = assert_scratch(&scratch.join("oculus.db"), scratch);
    SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options(&database).create_if_missing(true))
        .await
        .unwrap()
}

/// [`create`] with every migration run.
pub(super) async fn migrated(scratch: &Path) -> SqlitePool {
    let pool = create(scratch).await;
    for migration in crate::db::migrations::all() {
        sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
    }
    pool
}

/// The database again after a close, as the app's pool opens one that exists.
pub(super) async fn reopen(database: &Path, scratch: &Path) -> SqlitePool {
    let database = assert_scratch(database, scratch);
    SqlitePoolOptions::new()
        .max_connections(2)
        .connect_with(options(&database).busy_timeout(Duration::from_secs(15)))
        .await
        .unwrap()
}

fn options(database: &Path) -> SqliteConnectOptions {
    SqliteConnectOptions::new()
        .filename(database)
        .journal_mode(SqliteJournalMode::Memory)
        .synchronous(SqliteSynchronous::Off)
}
