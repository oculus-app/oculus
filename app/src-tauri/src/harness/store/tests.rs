use sqlx::sqlite::SqlitePoolOptions;
use sqlx::{Row, SqlitePool};

use super::items::insert_item;
use super::*;
use crate::harness::event::{HarnessEvent, Provider, ToolKind};

async fn migrated_pool() -> SqlitePool {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    for migration in crate::db::migrations::all() {
        sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
    }
    pool
}

fn started(id: &str) -> HarnessEvent {
    HarnessEvent::ToolStarted {
        id: id.into(),
        kind: ToolKind::Bash,
        name: "Bash".into(),
        title: "ls".into(),
        input: serde_json::json!({ "command": "ls" }),
    }
}

async fn meta(pool: &SqlitePool, item_id: i64) -> serde_json::Value {
    let raw: String = sqlx::query("SELECT meta FROM harness_items WHERE id = ?1")
        .bind(item_id)
        .fetch_one(pool)
        .await
        .unwrap()
        .get("meta");
    serde_json::from_str(&raw).unwrap()
}

/// A library a Studio build used keeps its `studio_videos` and
/// `studio_exports` rows and its Studio chats' rows (a user row's
/// `meta.studio`, an `oculus studio new` tool): those chats read, take a tool
/// completion and delete like any other, and the video rows and the folders
/// they name are left alone.
#[tokio::test]
async fn a_library_with_studio_chats_and_videos_opens_and_lists_its_chats() {
    let pool = migrated_pool().await;
    let studio = create_thread(&pool, Provider::Claude, None, None, None, "a video")
        .await
        .unwrap();
    let plain = create_thread(&pool, Provider::Codex, None, None, None, "a chat")
        .await
        .unwrap();
    sqlx::raw_sql(&format!(
        r#"INSERT INTO harness_items (thread_id, kind, content, meta) VALUES ({studio}, 'user', 'make it',
             '{{"studio":{{"theme":null,"format":"video","lengthSecs":90}},"libraryChange":true}}');
           INSERT INTO studio_videos (slug, thread_id, length_secs) VALUES ('bayes', {studio}, 90), ('orphan', NULL, NULL);
           INSERT INTO subjects (id, code, name) VALUES (1, 'own', 'Own');
           INSERT INTO files (id, subject_id, filename, relative_path, file_type)
             VALUES (9, 1, 'bayes.mp4', 'Videos/bayes.mp4', 'mp4');
           INSERT INTO studio_exports (slug, preset, file_id, size, modified_ms) VALUES ('bayes', 'final', 9, 10, 1);"#
    ))
    .execute(&pool)
    .await
    .unwrap();

    let listed: Vec<i64> =
        sqlx::query_scalar("SELECT id FROM harness_threads ORDER BY updated_at DESC, id DESC")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(listed, [plain, studio]);
    for id in [studio, plain] {
        thread(&pool, id).await.unwrap();
    }

    let new = HarnessEvent::ToolStarted {
        id: "n".into(),
        kind: ToolKind::Bash,
        name: "Bash".into(),
        title: "oculus studio new other".into(),
        input: serde_json::json!({ "command": "oculus studio new other" }),
    };
    let item = apply(&pool, studio, &new, None).await.unwrap().unwrap();
    let finished = HarnessEvent::ToolFinished {
        id: "n".into(),
        ok: true,
        output: "/lib/.oculus/studio/videos/other".into(),
        title: None,
    };
    apply(&pool, studio, &finished, None).await.unwrap();
    assert_eq!(meta(&pool, item).await["ok"], serde_json::json!(true));

    delete_thread(&pool, studio).await.unwrap();
    let videos: Vec<String> = sqlx::query_scalar("SELECT slug FROM studio_videos ORDER BY slug")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert_eq!(
        videos,
        ["bayes", "orphan"],
        "no video is linked, none is dropped"
    );
    crate::db::store::delete_file_row(&pool, 9).await.unwrap();
    let exports: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM studio_exports")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        exports, 0,
        "a file's row still goes with its old export link"
    );
    thread(&pool, plain).await.unwrap();
}

#[tokio::test]
async fn reconcile_idles_running_threads_and_closes_open_tool_rows() {
    let pool = migrated_pool().await;
    let thread = create_thread(&pool, Provider::Claude, None, None, None, "hi")
        .await
        .unwrap();
    sqlx::query("UPDATE harness_threads SET status = 'running' WHERE id = ?1")
        .bind(thread)
        .execute(&pool)
        .await
        .unwrap();
    let open = apply(&pool, thread, &started("a"), None)
        .await
        .unwrap()
        .unwrap();
    let done = apply(&pool, thread, &started("b"), None)
        .await
        .unwrap()
        .unwrap();
    apply(
        &pool,
        thread,
        &HarnessEvent::ToolFinished {
            id: "b".into(),
            ok: true,
            output: "file.txt".into(),
            title: None,
        },
        None,
    )
    .await
    .unwrap();
    let garbled = insert_item(
        &mut pool.acquire().await.unwrap(),
        thread,
        "tool",
        Some("c"),
        None,
        Some("{oops".into()),
        None,
    )
    .await
    .unwrap();

    let r = reconcile(&pool).await.unwrap();
    assert_eq!((r.threads, r.tools), (1, 1));

    let status: String = sqlx::query("SELECT status FROM harness_threads WHERE id = ?1")
        .bind(thread)
        .fetch_one(&pool)
        .await
        .unwrap()
        .get("status");
    assert_eq!(status, "idle");

    let closed = meta(&pool, open).await;
    assert_eq!(closed["ok"], serde_json::json!(false));
    assert_eq!(closed["output"], "the session ended before this finished");
    assert_eq!(closed["name"], "Bash");
    assert_eq!(closed["input"]["command"], "ls");

    let untouched = meta(&pool, done).await;
    assert_eq!(untouched["ok"], serde_json::json!(true));
    assert_eq!(untouched["output"], "file.txt");

    let raw: String = sqlx::query("SELECT meta FROM harness_items WHERE id = ?1")
        .bind(garbled)
        .fetch_one(&pool)
        .await
        .unwrap()
        .get("meta");
    assert_eq!(raw, "{oops");

    let again = reconcile(&pool).await.unwrap();
    assert_eq!((again.threads, again.tools), (0, 0));
}

#[tokio::test]
async fn pruning_removes_cards_with_foreign_keys_off_but_preserves_the_journal() {
    let pool = migrated_pool().await;
    sqlx::query("PRAGMA foreign_keys=OFF")
        .execute(&pool)
        .await
        .unwrap();
    let thread = create_thread(&pool, Provider::Claude, None, None, None, "test")
        .await
        .unwrap();
    let (early, later) = {
        let mut conn = pool.acquire().await.unwrap();
        let mut card = async || {
            insert_item(
                &mut conn,
                thread,
                "assistant",
                None,
                Some("card"),
                None,
                None,
            )
            .await
            .unwrap()
        };
        (card().await, card().await)
    };
    for item in [early, later] {
        sqlx::query("INSERT INTO chat_proposals(item_id,block,thread_id,kind,status,state,initial_state) VALUES(?1,0,?2,'NewTasks','created','{}','{}')").bind(item).bind(thread).execute(&pool).await.unwrap();
    }
    sqlx::query("INSERT INTO agent_changes(thread_id,proposal_id,entity,entity_id,op,after) VALUES(?1,?2,'task','42','create','{}')").bind(thread).bind(format!("{later}.0")).execute(&pool).await.unwrap();
    assert_eq!(truncate_from(&pool, thread, later).await.unwrap(), 1);
    let cards: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM chat_proposals")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(cards, 1);
    delete_thread(&pool, thread).await.unwrap();
    for table in ["chat_proposals", "harness_items", "harness_threads"] {
        assert_eq!(
            sqlx::query_scalar::<_, i64>(&format!("SELECT COUNT(*) FROM {table}"))
                .fetch_one(&pool)
                .await
                .unwrap(),
            0
        );
    }
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM agent_changes")
            .fetch_one(&pool)
            .await
            .unwrap(),
        1
    );
}

#[tokio::test]
async fn a_timed_thought_keeps_its_duration() {
    let pool = migrated_pool().await;
    let thread = create_thread(&pool, Provider::Claude, None, None, None, "hi")
        .await
        .unwrap();
    let thought = |ms| HarnessEvent::Thinking {
        text: "hmm".into(),
        ms,
        source: None,
    };
    let timed = apply(&pool, thread, &thought(Some(1200)), None)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(meta(&pool, timed).await["ms"], 1200);
    let untimed = apply(&pool, thread, &thought(None), None)
        .await
        .unwrap()
        .unwrap();
    let raw: Option<String> = sqlx::query("SELECT meta FROM harness_items WHERE id = ?1")
        .bind(untimed)
        .fetch_one(&pool)
        .await
        .unwrap()
        .get("meta");
    assert_eq!(raw, None);
}

#[tokio::test]
async fn an_error_row_keeps_its_sign_in_and_limit_marks() {
    let pool = migrated_pool().await;
    let thread = create_thread(&pool, Provider::Claude, None, None, None, "hi")
        .await
        .unwrap();
    let error = |auth: Option<Provider>, limit: bool| HarnessEvent::Error {
        message: "x".into(),
        auth,
        limit,
    };
    let plain = apply(&pool, thread, &error(None, false), None)
        .await
        .unwrap()
        .unwrap();
    let signed_out = apply(&pool, thread, &error(Some(Provider::Claude), false), None)
        .await
        .unwrap()
        .unwrap();
    let limited = apply(&pool, thread, &error(None, true), None)
        .await
        .unwrap()
        .unwrap();
    let raw: Option<String> = sqlx::query_scalar("SELECT meta FROM harness_items WHERE id = ?1")
        .bind(plain)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(raw, None);
    assert_eq!(
        meta(&pool, signed_out).await,
        serde_json::json!({ "auth": "claude" })
    );
    assert_eq!(
        meta(&pool, limited).await,
        serde_json::json!({ "limit": true })
    );
}
