//! A chat's tutor settings: its mode (Chat, Learn or Practice), the
//! question types a session may ask (`harness_threads.tutor_mode`, NULL for
//! Chat, and `tutor_types`, NULL for Suggested) and whether the student
//! paused it (`pause`). All are read when a run starts; each run the provider
//! hears records the mode its prompt carried (`harness_runs.tutor_mode`), so
//! the end of a session is said once. The prompt's lines are `app/tutor.rs`'s;
//! a finished question's side window is `side`.
//! See docs/harness.md, "A chat can stay in tutor mode".

pub mod pause;
pub mod side;

use serde::{Deserialize, Serialize};
use sqlx::{SqliteConnection, SqlitePool};

use crate::harness::store::RunStart;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum TutorMode {
    #[default]
    Chat,
    Learn,
    Practice,
}

impl TutorMode {
    pub fn as_str(self) -> &'static str {
        match self {
            TutorMode::Chat => "chat",
            TutorMode::Learn => "learn",
            TutorMode::Practice => "practice",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "chat" => Some(TutorMode::Chat),
            "learn" => Some(TutorMode::Learn),
            "practice" => Some(TutorMode::Practice),
            _ => None,
        }
    }
}

/// A kind of question a session may ask, in the order a list is saved.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "lowercase")]
pub enum TutorType {
    Choice,
    Short,
    Numeric,
    Multipart,
    Code,
}

impl TutorType {
    pub fn as_str(self) -> &'static str {
        match self {
            TutorType::Choice => "choice",
            TutorType::Short => "short",
            TutorType::Numeric => "numeric",
            TutorType::Multipart => "multipart",
            TutorType::Code => "code",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "choice" => Some(TutorType::Choice),
            "short" => Some(TutorType::Short),
            "numeric" => Some(TutorType::Numeric),
            "multipart" => Some(TutorType::Multipart),
            "code" => Some(TutorType::Code),
            _ => None,
        }
    }
}

/// The types the student chose for the chat; None is Suggested, as is a chat
/// that is gone.
pub(in crate::harness) async fn types(
    pool: &SqlitePool,
    thread_id: i64,
) -> Result<Option<Vec<TutorType>>, String> {
    let stored: Option<Option<String>> =
        sqlx::query_scalar("SELECT tutor_types FROM harness_threads WHERE id = ?1")
            .bind(thread_id)
            .fetch_optional(pool)
            .await
            .map_err(|e| e.to_string())?;
    let chosen: Vec<TutorType> = stored
        .flatten()
        .unwrap_or_default()
        .split(',')
        .filter_map(TutorType::parse)
        .collect();
    Ok((!chosen.is_empty()).then_some(chosen))
}

/// Set the chat's question types, inside a command's commit, and return the
/// list as saved: each type once, in order. An empty list is refused.
pub(in crate::harness) async fn set_types(
    conn: &mut SqliteConnection,
    thread_id: i64,
    types: Option<&[TutorType]>,
) -> Result<Option<Vec<TutorType>>, String> {
    let saved = types.map(|types| {
        let mut types = types.to_vec();
        types.sort();
        types.dedup();
        types
    });
    if saved.as_ref().is_some_and(Vec::is_empty) {
        return Err("choose at least one question type, or Suggested".into());
    }
    let stored = saved.as_ref().map(|types| {
        let names: Vec<&str> = types.iter().map(|t| t.as_str()).collect();
        names.join(",")
    });
    sqlx::query("UPDATE harness_threads SET tutor_types = ?2 WHERE id = ?1")
        .bind(thread_id)
        .bind(stored)
        .execute(&mut *conn)
        .await
        .map_err(|e| e.to_string())?;
    Ok(saved)
}

/// The chat's mode, Chat for a chat that is gone.
pub(in crate::harness) async fn mode(
    pool: &SqlitePool,
    thread_id: i64,
) -> Result<TutorMode, String> {
    let mode: Option<Option<String>> =
        sqlx::query_scalar("SELECT tutor_mode FROM harness_threads WHERE id = ?1")
            .bind(thread_id)
            .fetch_optional(pool)
            .await
            .map_err(|e| e.to_string())?;
    Ok(mode
        .flatten()
        .as_deref()
        .and_then(TutorMode::parse)
        .unwrap_or_default())
}

/// Set the chat's mode, inside a command's commit. A change of mode ends the
/// session a pause belongs to: true when this one lifted a pause.
pub(in crate::harness) async fn set_mode(
    conn: &mut SqliteConnection,
    thread_id: i64,
    mode: TutorMode,
) -> Result<bool, String> {
    let stored = (mode != TutorMode::Chat).then(|| mode.as_str());
    let lifted = sqlx::query(
        "UPDATE harness_threads SET tutor_paused = NULL
          WHERE id = ?1 AND tutor_paused IS NOT NULL AND tutor_mode IS NOT ?2",
    )
    .bind(thread_id)
    .bind(stored)
    .execute(&mut *conn)
    .await
    .map_err(|e| e.to_string())?
    .rows_affected();
    sqlx::query("UPDATE harness_threads SET tutor_mode = ?2 WHERE id = ?1")
        .bind(thread_id)
        .bind(stored)
        .execute(&mut *conn)
        .await
        .map(|_| lifted > 0)
        .map_err(|e| e.to_string())
}

/// Whether a Chat run still owes the agent the end of a session: the chat's
/// newest heard run, or the newest one heard by the session `run_id` goes
/// to, was a tutoring one. The second catches a session the student left
/// mid-lesson for another provider and has come back to.
pub(in crate::harness) async fn left_tutoring(
    pool: &SqlitePool,
    thread_id: i64,
    run_id: i64,
) -> Result<bool, String> {
    sqlx::query_scalar(
        "SELECT EXISTS (
           SELECT 1 FROM harness_runs h
            WHERE h.tutor_mode IN ('learn', 'practice') AND h.id IN (
              (SELECT id FROM harness_runs
                WHERE thread_id = ?1 AND tutor_mode IS NOT NULL
                ORDER BY ordinal DESC LIMIT 1),
              (SELECT r.id FROM harness_runs r
                 JOIN harness_runs next ON next.binding_id = r.binding_id
                WHERE next.id = ?2 AND r.tutor_mode IS NOT NULL
                ORDER BY r.ordinal DESC LIMIT 1)))",
    )
    .bind(thread_id)
    .bind(run_id)
    .fetch_one(pool)
    .await
    .map_err(|e| e.to_string())
}

/// The provider has `run`'s prompt, which carried `mode`. A gone run records
/// nothing: its id may name a later run.
pub(in crate::harness) async fn heard(
    pool: &SqlitePool,
    run: &RunStart,
    mode: TutorMode,
) -> Result<(), String> {
    sqlx::query("UPDATE harness_runs SET tutor_mode = ?3 WHERE id = ?1 AND initiating_item_id = ?2")
        .bind(run.run_id)
        .bind(run.item_id)
        .bind(mode.as_str())
        .execute(pool)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A migrated database holding one chat with two provider sessions.
    async fn chat() -> SqlitePool {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        for migration in crate::db::migrations::all() {
            sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
        }
        sqlx::raw_sql(
            "INSERT INTO harness_threads (id, provider) VALUES (1, 'claude');
             INSERT INTO harness_bindings (id, thread_id, provider, current)
             VALUES (10, 1, 'claude', 1), (20, 1, 'codex', 1);",
        )
        .execute(&pool)
        .await
        .unwrap();
        pool
    }

    /// Run `id`, asked by item `id`.
    async fn run(pool: &SqlitePool, id: i64, binding: i64) {
        sqlx::query("INSERT INTO harness_items (id, thread_id, kind) VALUES (?1, 1, 'user')")
            .bind(id)
            .execute(pool)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO harness_runs
               (id, thread_id, ordinal, origin, binding_id, execution_status, initiating_item_id)
             VALUES (?1, 1, ?1, 'student', ?2, 'running', ?1)",
        )
        .bind(id)
        .bind(binding)
        .execute(pool)
        .await
        .unwrap();
    }

    fn started(id: i64) -> RunStart {
        RunStart {
            run_id: id,
            attempt_id: 0,
            binding_id: 0,
            item_id: id,
        }
    }

    #[tokio::test]
    async fn a_run_whose_id_was_taken_again_records_no_mode() {
        let pool = chat().await;
        run(&pool, 1, 10).await;
        let gone = RunStart {
            item_id: 99,
            ..started(1)
        };
        heard(&pool, &gone, TutorMode::Learn).await.unwrap();
        run(&pool, 2, 10).await;
        assert!(!left_tutoring(&pool, 1, 2).await.unwrap());
        heard(&pool, &started(1), TutorMode::Learn).await.unwrap();
        assert!(left_tutoring(&pool, 1, 2).await.unwrap());
    }

    #[tokio::test]
    async fn each_session_that_was_tutoring_hears_the_end_once() {
        let pool = chat().await;
        run(&pool, 1, 10).await;
        assert!(!left_tutoring(&pool, 1, 1).await.unwrap(), "never tutored");
        heard(&pool, &started(1), TutorMode::Learn).await.unwrap();

        // The student moves to another provider and turns the mode off.
        run(&pool, 2, 20).await;
        assert!(left_tutoring(&pool, 1, 2).await.unwrap());
        heard(&pool, &started(2), TutorMode::Chat).await.unwrap();
        run(&pool, 3, 20).await;
        assert!(!left_tutoring(&pool, 1, 3).await.unwrap(), "told once");
        heard(&pool, &started(3), TutorMode::Chat).await.unwrap();

        // Back on the first session, which still believes it is tutoring.
        run(&pool, 4, 10).await;
        assert!(left_tutoring(&pool, 1, 4).await.unwrap());
        heard(&pool, &started(4), TutorMode::Chat).await.unwrap();
        run(&pool, 5, 10).await;
        assert!(!left_tutoring(&pool, 1, 5).await.unwrap());
    }

    #[tokio::test]
    async fn a_run_the_provider_never_heard_settles_nothing() {
        let pool = chat().await;
        run(&pool, 1, 10).await;
        heard(&pool, &started(1), TutorMode::Practice)
            .await
            .unwrap();
        // Run 2 failed before its provider heard it, so records no mode.
        run(&pool, 2, 10).await;
        run(&pool, 3, 10).await;
        assert!(left_tutoring(&pool, 1, 3).await.unwrap());
    }

    #[tokio::test]
    async fn types_are_saved_once_each_in_order_and_suggested_as_none() {
        use TutorType::{Choice, Code, Numeric};
        let pool = chat().await;
        assert_eq!(types(&pool, 1).await.unwrap(), None, "a new chat");
        let mut conn = pool.acquire().await.unwrap();
        let saved = set_types(&mut conn, 1, Some(&[Code, Choice, Code, Numeric]))
            .await
            .unwrap();
        assert!(set_types(&mut conn, 1, Some(&[])).await.is_err());
        drop(conn);
        assert_eq!(saved, Some(vec![Choice, Numeric, Code]));
        assert_eq!(types(&pool, 1).await.unwrap(), saved, "the refusal kept it");
        let stored = || {
            sqlx::query_scalar::<_, Option<String>>(
                "SELECT tutor_types FROM harness_threads WHERE id = 1",
            )
            .fetch_one(&pool)
        };
        assert_eq!(
            stored().await.unwrap().as_deref(),
            Some("choice,numeric,code")
        );
        let mut conn = pool.acquire().await.unwrap();
        set_types(&mut conn, 1, None).await.unwrap();
        drop(conn);
        assert_eq!(stored().await.unwrap(), None);
        assert_eq!(types(&pool, 2).await.unwrap(), None);
    }

    #[tokio::test]
    async fn chat_is_stored_as_no_mode() {
        let pool = chat().await;
        let mut conn = pool.acquire().await.unwrap();
        set_mode(&mut conn, 1, TutorMode::Learn).await.unwrap();
        drop(conn);
        assert_eq!(mode(&pool, 1).await.unwrap(), TutorMode::Learn);
        let mut conn = pool.acquire().await.unwrap();
        set_mode(&mut conn, 1, TutorMode::Chat).await.unwrap();
        drop(conn);
        let stored: Option<String> =
            sqlx::query_scalar("SELECT tutor_mode FROM harness_threads WHERE id = 1")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(stored, None);
        assert_eq!(mode(&pool, 2).await.unwrap(), TutorMode::Chat);
    }
}
