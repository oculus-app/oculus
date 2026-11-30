//! The side windows' rows. A student's message is saved when it is sent and
//! the reply when it arrives, so a stopped or failed turn leaves the message
//! waiting to be asked again.

use sqlx::{Row, SqlitePool};

use crate::harness::store::RunStart;

use super::SideChat;

pub const STUDENT: &str = "student";
pub const WINDOW: &str = "window";

/// The most of a question's words kept to tell the main chat which it was.
const STEM_KEPT: usize = 200;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Message {
    pub id: i64,
    pub role: String,
    pub text: String,
}

/// A message the main chat has not been told.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Untold {
    pub id: i64,
    pub anchor: i64,
    pub question: String,
    pub stem: String,
    pub role: String,
    pub text: String,
}

/// Save the student's `text` in `chat` and return it; with none, return the
/// chat's unanswered message to ask again. Refused once the question's row has
/// left the thread.
pub async fn begin(
    pool: &SqlitePool,
    chat: &SideChat,
    stem: &str,
    text: Option<&str>,
) -> Result<Message, String> {
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let there: Option<i64> = sqlx::query_scalar(
        "SELECT 1 FROM harness_items WHERE id = ?1 AND thread_id = ?2 AND kind = 'assistant'",
    )
    .bind(chat.anchor)
    .bind(chat.thread_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    if there.is_none() {
        return Err("that question is no longer in this chat".into());
    }
    let message = match text {
        Some(text) => {
            let stem: String = stem.chars().take(STEM_KEPT).collect();
            let saved = sqlx::query(
                "INSERT INTO tutor_side_messages
                   (thread_id, anchor_item, question, stem, role, text)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            )
            .bind(chat.thread_id)
            .bind(chat.anchor)
            .bind(&chat.question)
            .bind(stem)
            .bind(STUDENT)
            .bind(text)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;
            Message {
                id: saved.last_insert_rowid(),
                role: STUDENT.into(),
                text: text.into(),
            }
        }
        None => {
            let newest = sqlx::query(
                "SELECT id, role, text FROM tutor_side_messages
                  WHERE thread_id = ?1 AND anchor_item = ?2 AND question = ?3
                  ORDER BY id DESC LIMIT 1",
            )
            .bind(chat.thread_id)
            .bind(chat.anchor)
            .bind(&chat.question)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| e.to_string())?
            .map(|row| message(&row));
            newest
                .filter(|m| m.role == STUDENT)
                .ok_or("this window has no message waiting for a reply")?
        }
    };
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(message)
}

fn message(row: &sqlx::sqlite::SqliteRow) -> Message {
    Message {
        id: row.get("id"),
        role: row.get("role"),
        text: row.get("text"),
    }
}

/// The chat's messages before the one `before`, oldest first.
pub async fn history(
    pool: &SqlitePool,
    chat: &SideChat,
    before: i64,
) -> Result<Vec<Message>, String> {
    let rows = sqlx::query(
        "SELECT id, role, text FROM tutor_side_messages
          WHERE thread_id = ?1 AND anchor_item = ?2 AND question = ?3 AND id < ?4
          ORDER BY id",
    )
    .bind(chat.thread_id)
    .bind(chat.anchor)
    .bind(&chat.question)
    .bind(before)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(rows.iter().map(message).collect())
}

/// Save the reply to the message `asked`, in its chat. False, saving nothing,
/// where that message has gone.
pub async fn reply(pool: &SqlitePool, asked: i64, text: &str) -> Result<bool, String> {
    sqlx::query(
        "INSERT INTO tutor_side_messages (thread_id, anchor_item, question, stem, role, text)
         SELECT thread_id, anchor_item, question, stem, ?2, ?3
           FROM tutor_side_messages WHERE id = ?1",
    )
    .bind(asked)
    .bind(WINDOW)
    .bind(text)
    .execute(pool)
    .await
    .map(|done| done.rows_affected() > 0)
    .map_err(|e| e.to_string())
}

/// Every message of the thread's windows the main chat has not been told,
/// oldest first.
pub async fn untold(pool: &SqlitePool, thread_id: i64) -> Result<Vec<Untold>, String> {
    let rows = sqlx::query(
        "SELECT id, anchor_item, question, stem, role, text FROM tutor_side_messages
          WHERE thread_id = ?1 AND told_run_id IS NULL ORDER BY id",
    )
    .bind(thread_id)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(rows
        .iter()
        .map(|row| Untold {
            id: row.get("id"),
            anchor: row.get("anchor_item"),
            question: row.get("question"),
            stem: row.get("stem"),
            role: row.get("role"),
            text: row.get("text"),
        })
        .collect())
}

/// The provider has `run`'s prompt, which told it of the messages `ids`. A
/// gone run marks nothing: its id may name a later run, which told nobody.
pub async fn told(pool: &SqlitePool, run: &RunStart, ids: &[i64]) -> Result<(), String> {
    for id in ids {
        sqlx::query(
            "UPDATE tutor_side_messages SET told_run_id = ?2
              WHERE id = ?1
                AND EXISTS (SELECT 1 FROM harness_runs WHERE id = ?2 AND initiating_item_id = ?3)",
        )
        .bind(id)
        .bind(run.run_id)
        .bind(run.item_id)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::harness::store as threads;

    /// A migrated database: two chats, each asked a question (rows 2 and 12)
    /// and, in chat 1, a later one (row 4). Runs 1 and 2 are chat 1's.
    async fn library() -> SqlitePool {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        for migration in crate::db::migrations::all() {
            sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
        }
        sqlx::raw_sql(
            "INSERT INTO harness_threads (id, provider) VALUES (1, 'claude'), (2, 'claude');
             INSERT INTO harness_bindings (id, thread_id, provider, current)
             VALUES (10, 1, 'claude', 1);
             INSERT INTO harness_items (id, thread_id, kind) VALUES
               (1, 1, 'user'), (2, 1, 'assistant'), (3, 1, 'user'), (4, 1, 'assistant'),
               (11, 2, 'user'), (12, 2, 'assistant');
             INSERT INTO harness_runs
               (id, thread_id, ordinal, origin, binding_id, execution_status, initiating_item_id)
             VALUES (1, 1, 1, 'student', 10, 'completed', 1),
                    (2, 1, 2, 'student', 10, 'completed', 3);",
        )
        .execute(&pool)
        .await
        .unwrap();
        pool
    }

    fn chat(thread_id: i64, anchor: i64, question: &str) -> SideChat {
        SideChat {
            thread_id,
            anchor,
            question: question.into(),
        }
    }

    async fn exchange(pool: &SqlitePool, chat: &SideChat, text: &str) -> i64 {
        let asked = begin(pool, chat, "A stem", Some(text)).await.unwrap();
        assert!(reply(pool, asked.id, &format!("re: {text}")).await.unwrap());
        asked.id
    }

    fn started(run_id: i64, item_id: i64) -> RunStart {
        RunStart {
            run_id,
            attempt_id: 0,
            binding_id: 10,
            item_id,
        }
    }

    async fn texts(pool: &SqlitePool, chat: &SideChat) -> Vec<String> {
        let all = history(pool, chat, i64::MAX).await.unwrap();
        all.into_iter().map(|m| m.text).collect()
    }

    #[tokio::test]
    async fn a_window_reads_only_its_own_questions_chat() {
        let pool = library().await;
        let first = chat(1, 2, "q1");
        let later = chat(1, 4, "q2");
        // The same id asked again is another question.
        let reused = chat(1, 4, "q1");
        exchange(&pool, &first, "one").await;
        exchange(&pool, &later, "two").await;
        exchange(&pool, &reused, "three").await;
        exchange(&pool, &chat(2, 12, "q1"), "other chat").await;
        assert_eq!(texts(&pool, &first).await, ["one", "re: one"]);
        assert_eq!(texts(&pool, &later).await, ["two", "re: two"]);
        assert_eq!(texts(&pool, &reused).await, ["three", "re: three"]);
    }

    #[tokio::test]
    async fn a_question_not_in_the_thread_takes_no_message() {
        let pool = library().await;
        // A row of another thread, a student's row and no row at all.
        for anchor in [12, 1, 99] {
            let refused = begin(&pool, &chat(1, anchor, "q1"), "s", Some("hi")).await;
            assert!(refused.is_err(), "{anchor}");
        }
        assert!(untold(&pool, 1).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn asking_again_takes_the_unanswered_message_and_saves_none() {
        let pool = library().await;
        let q = chat(1, 2, "q1");
        assert!(begin(&pool, &q, "s", None).await.is_err(), "nothing sent");
        let sent = begin(&pool, &q, "s", Some("why?")).await.unwrap();
        // The turn stopped: only the question is saved, and it can go again.
        assert_eq!(begin(&pool, &q, "s", None).await.unwrap(), sent);
        assert_eq!(texts(&pool, &q).await, ["why?"]);
        assert!(reply(&pool, sent.id, "because").await.unwrap());
        assert!(begin(&pool, &q, "s", None).await.is_err(), "answered");
    }

    #[tokio::test]
    async fn a_rewind_takes_the_chats_of_the_questions_it_removes() {
        let pool = library().await;
        let kept = chat(1, 2, "q1");
        let removed = chat(1, 4, "q2");
        exchange(&pool, &kept, "early").await;
        let asked = begin(&pool, &removed, "s", Some("late")).await.unwrap();
        exchange(&pool, &chat(2, 12, "q1"), "other chat").await;
        threads::truncate_from(&pool, 1, 3).await.unwrap();
        assert_eq!(texts(&pool, &kept).await, ["early", "re: early"]);
        assert!(texts(&pool, &removed).await.is_empty());
        assert_eq!(texts(&pool, &chat(2, 12, "q1")).await.len(), 2);
        // A reply still on its way is saved nowhere.
        assert!(!reply(&pool, asked.id, "too late").await.unwrap());
        assert!(begin(&pool, &removed, "s", Some("again")).await.is_err());
    }

    #[tokio::test]
    async fn a_rewound_run_has_told_nothing() {
        let pool = library().await;
        let q = chat(1, 2, "q1");
        let first = exchange(&pool, &q, "one").await;
        let all: Vec<i64> = untold(&pool, 1)
            .await
            .unwrap()
            .iter()
            .map(|m| m.id)
            .collect();
        assert_eq!(all.len(), 2);
        // A run whose id another question's run has taken marks nothing.
        told(&pool, &started(1, 99), &all).await.unwrap();
        assert_eq!(untold(&pool, 1).await.unwrap().len(), 2);
        told(&pool, &started(1, 1), &all[..1]).await.unwrap();
        told(&pool, &started(2, 3), &all[1..]).await.unwrap();
        assert!(untold(&pool, 1).await.unwrap().is_empty());
        // Run 2 and its rows go; what it was told is told again.
        threads::truncate_from(&pool, 1, 3).await.unwrap();
        let again = untold(&pool, 1).await.unwrap();
        assert_eq!(again.len(), 1);
        assert_ne!(again[0].id, first, "run 1 still has the first message");
    }

    #[tokio::test]
    async fn deleting_a_thread_takes_its_side_chats() {
        let pool = library().await;
        exchange(&pool, &chat(1, 2, "q1"), "one").await;
        exchange(&pool, &chat(2, 12, "q1"), "two").await;
        threads::delete_thread(&pool, 1).await.unwrap();
        let left: Vec<i64> = sqlx::query_scalar("SELECT thread_id FROM tutor_side_messages")
            .fetch_all(&pool)
            .await
            .unwrap();
        assert_eq!(left, [2, 2]);
    }
}
