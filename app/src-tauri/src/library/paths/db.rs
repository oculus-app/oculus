use std::path::PathBuf;

/// The database as `tauri-plugin-sql` names it on Unix, relative to the data
/// dir. The plugin keys its migrations by the registered URL string, so
/// [`db_url`] returns this on Unix and the frontend's fallback
/// (`app/src/lib/db/connection.ts`) spells it the same; a repo test holds them
/// together.
pub const DB_URL: &str = "sqlite:.oculus/oculus.db";

/// The `tauri-plugin-sql` connection URL for `data_dir`.
///
/// Unix keeps the relative [`DB_URL`] so existing macOS migration keys stay
/// untouched. Windows passes `sqlite:<abs>` so `tauri-plugin-sql`'s
/// `PathBuf::push` replaces `%APPDATA%\com.tchan.oculus` with `db_path`.
pub fn db_url(data_dir: &std::path::Path) -> String {
    #[cfg(windows)]
    {
        db_url_absolute(data_dir)
    }
    #[cfg(not(windows))]
    {
        let _ = data_dir;
        DB_URL.to_string()
    }
}

/// `sqlite:<abs>` with `%` percent-encoded as `%25` because `sqlx-sqlite`
/// runs `percent_decode_str` on the path portion of `sqlite:` URLs.
#[cfg(any(windows, test))]
pub(super) fn db_url_absolute(data_dir: &std::path::Path) -> String {
    format!(
        "sqlite:{}",
        db_path(data_dir).to_string_lossy().replace('%', "%25")
    )
}

pub fn db_path(data_dir: &std::path::Path) -> PathBuf {
    super::state_dir(data_dir).join("oculus.db")
}

/// The database plus the two files SQLite keeps beside it in WAL mode.
///
/// Writable to every harness sandbox, so `oculus project`/`task` can write:
/// SQLite needs the `-wal` and `-shm` files too, or it reports a readonly
/// database. Files, not their folder, which also holds the credential vault.
pub fn db_write_paths(data_dir: &std::path::Path) -> Vec<PathBuf> {
    let db = db_path(data_dir);
    let sidecar = |suffix: &str| {
        let mut p = db.clone().into_os_string();
        p.push(suffix);
        PathBuf::from(p)
    };
    vec![db.clone(), sidecar("-wal"), sidecar("-shm")]
}
