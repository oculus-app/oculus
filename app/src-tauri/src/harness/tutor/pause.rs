//! Pause to ask (`harness_threads.tutor_paused`, NULL when not paused): a
//! tutoring chat the student stopped to ask about. A run reads it when it
//! starts, and what its prompt said of it is settled when the provider takes
//! the run, so a send that fails leaves the chat paused. See docs/harness.md,
//! "A lesson can be paused".

use serde::{Deserialize, Serialize};
use sqlx::{SqliteConnection, SqlitePool};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TutorPause {
    /// No message of the student's has reached the agent under it yet, so
    /// they may still take it off.
    New,
    /// The agent has taken one: only a send that lifts it, a change of mode
    /// or a rewind ends it.
    Told,
}

impl TutorPause {
    fn parse(s: &str) -> Option<Self> {
        match s {
            "new" => Some(TutorPause::New),
            "told" => Some(TutorPause::Told),
            _ => None,
        }
    }
}

/// What a run's prompt did about the pause.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub(in crate::harness) enum Carried {
    #[default]
    Nothing,
    /// A student's message went out under the paused line.
    Line,
    /// The send ends the pause: its prompt left the line out.
    Lift,
}

/// The chat's pause, none for a chat that is gone.
pub(in crate::harness) async fn read<'a>(
    conn: impl sqlx::SqliteExecutor<'a>,
    thread_id: i64,
) -> Result<Option<TutorPause>, String> {
    let stored: Option<Option<String>> =
        sqlx::query_scalar("SELECT tutor_paused FROM harness_threads WHERE id = ?1")
            .bind(thread_id)
            .fetch_optional(conn)
            .await
            .map_err(|e| e.to_string())?;
    Ok(stored.flatten().as_deref().and_then(TutorPause::parse))
}

/// The student's toggle, inside a command's commit: on pauses a Learn or
/// Practice chat, off takes back a pause no message has gone out under.
/// Returns the pause as it then stands.
pub(in crate::harness) async fn set(
    conn: &mut SqliteConnection,
    thread_id: i64,
    paused: bool,
) -> Result<Option<TutorPause>, String> {
    let sql = match paused {
        true => {
            "UPDATE harness_threads SET tutor_paused = 'new'
              WHERE id = ?1 AND tutor_paused IS NULL AND tutor_mode IS NOT NULL"
        }
        false => {
            "UPDATE harness_threads SET tutor_paused = NULL
              WHERE id = ?1 AND tutor_paused = 'new'"
        }
    };
    sqlx::query(sql)
        .bind(thread_id)
        .execute(&mut *conn)
        .await
        .map_err(|e| e.to_string())?;
    read(&mut *conn, thread_id).await
}

/// Take the pause off after a rewind, inside its commit; true when there was
/// one. An `edit` asks its question again, so it keeps the pause while a
/// tutoring run is left before it.
pub(in crate::harness) async fn rewound(
    conn: &mut SqliteConnection,
    thread_id: i64,
    edit: bool,
) -> Result<bool, String> {
    sqlx::query(
        "UPDATE harness_threads SET tutor_paused = NULL
          WHERE id = ?1 AND tutor_paused IS NOT NULL
            AND NOT (?2 AND EXISTS (
              SELECT 1 FROM harness_runs
               WHERE thread_id = ?1 AND tutor_mode IN ('learn', 'practice')))",
    )
    .bind(thread_id)
    .bind(edit)
    .execute(&mut *conn)
    .await
    .map(|done| done.rows_affected() > 0)
    .map_err(|e| e.to_string())
}

/// The provider has taken a run whose prompt `carried` this. The pause as it
/// then stands, when that changed it.
pub(in crate::harness) async fn accepted(
    pool: &SqlitePool,
    thread_id: i64,
    carried: Carried,
) -> Result<Option<Option<TutorPause>>, String> {
    let (sql, now) = match carried {
        Carried::Nothing => return Ok(None),
        Carried::Line => (
            "UPDATE harness_threads SET tutor_paused = 'told'
              WHERE id = ?1 AND tutor_paused = 'new'",
            Some(TutorPause::Told),
        ),
        Carried::Lift => (
            "UPDATE harness_threads SET tutor_paused = NULL
              WHERE id = ?1 AND tutor_paused IS NOT NULL",
            None,
        ),
    };
    let done = sqlx::query(sql)
        .bind(thread_id)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok((done.rows_affected() > 0).then_some(now))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::harness::tutor::{set_mode, TutorMode};

    /// A migrated database holding one chat in Learn.
    async fn lesson() -> SqlitePool {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        for migration in crate::db::migrations::all() {
            sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
        }
        sqlx::raw_sql(
            "INSERT INTO harness_threads (id, provider, tutor_mode) VALUES (1, 'claude', 'learn');
             INSERT INTO harness_bindings (id, thread_id, provider, current)
             VALUES (10, 1, 'claude', 1);",
        )
        .execute(&pool)
        .await
        .unwrap();
        pool
    }

    async fn toggle(pool: &SqlitePool, paused: bool) -> Option<TutorPause> {
        let mut conn = pool.acquire().await.unwrap();
        set(&mut conn, 1, paused).await.unwrap()
    }

    async fn mode(pool: &SqlitePool, mode: TutorMode) -> bool {
        let mut conn = pool.acquire().await.unwrap();
        set_mode(&mut conn, 1, mode).await.unwrap()
    }

    async fn rewind(pool: &SqlitePool, edit: bool) -> bool {
        let mut conn = pool.acquire().await.unwrap();
        rewound(&mut conn, 1, edit).await.unwrap()
    }

    async fn now(pool: &SqlitePool) -> Option<TutorPause> {
        read(pool, 1).await.unwrap()
    }

    #[tokio::test]
    async fn the_toggle_takes_back_only_a_pause_nothing_has_heard() {
        let pool = lesson().await;
        assert_eq!(toggle(&pool, true).await, Some(TutorPause::New));
        assert_eq!(toggle(&pool, false).await, None);
        toggle(&pool, true).await;
        let told = accepted(&pool, 1, Carried::Line).await.unwrap();
        assert_eq!(told, Some(Some(TutorPause::Told)));
        assert_eq!(accepted(&pool, 1, Carried::Line).await.unwrap(), None);
        assert_eq!(toggle(&pool, false).await, Some(TutorPause::Told));
        assert_eq!(toggle(&pool, true).await, Some(TutorPause::Told));
        assert_eq!(accepted(&pool, 1, Carried::Nothing).await.unwrap(), None);
        assert_eq!(accepted(&pool, 1, Carried::Lift).await.unwrap(), Some(None));
        assert_eq!(accepted(&pool, 1, Carried::Lift).await.unwrap(), None);
        // A run that carried the line settles nothing once the pause is off.
        assert_eq!(accepted(&pool, 1, Carried::Line).await.unwrap(), None);
        assert_eq!(now(&pool).await, None);
    }

    #[tokio::test]
    async fn a_change_of_mode_ends_the_pause_and_chat_takes_none() {
        let pool = lesson().await;
        toggle(&pool, true).await;
        assert!(!mode(&pool, TutorMode::Learn).await, "the same mode");
        assert_eq!(now(&pool).await, Some(TutorPause::New));
        assert!(mode(&pool, TutorMode::Practice).await);
        assert_eq!(now(&pool).await, None);
        toggle(&pool, true).await;
        assert!(mode(&pool, TutorMode::Chat).await);
        assert_eq!(toggle(&pool, true).await, None, "Chat never pauses");
        assert!(!mode(&pool, TutorMode::Learn).await, "nothing to lift");
    }

    #[tokio::test]
    async fn a_rewind_ends_the_pause_and_an_edit_only_with_no_session_left() {
        let pool = lesson().await;
        assert!(!rewind(&pool, false).await, "not paused");
        sqlx::raw_sql(
            "INSERT INTO harness_runs
               (id, thread_id, ordinal, origin, binding_id, execution_status, tutor_mode)
             VALUES (1, 1, 1, 'student', 10, 'completed', 'learn')",
        )
        .execute(&pool)
        .await
        .unwrap();
        toggle(&pool, true).await;
        assert!(!rewind(&pool, true).await, "a tutoring run is left");
        assert_eq!(now(&pool).await, Some(TutorPause::New));
        assert!(rewind(&pool, false).await);
        assert_eq!(now(&pool).await, None);
        toggle(&pool, true).await;
        sqlx::raw_sql("UPDATE harness_runs SET tutor_mode = 'chat'")
            .execute(&pool)
            .await
            .unwrap();
        assert!(rewind(&pool, true).await, "no session left before it");
        assert_eq!(now(&pool).await, None);
    }
}
