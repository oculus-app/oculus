use sqlx::sqlite::SqlitePoolOptions;
use sqlx::{Row, SqlitePool};

use super::*;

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

#[tokio::test]
async fn delete_settings_removes_only_the_named_rows() {
    let pool = migrated_pool().await;
    for key in ["first", "second", "embed"] {
        set_setting(&pool, key, "{}").await.unwrap();
    }
    delete_settings(&pool, &["first", "second", "absent"])
        .await
        .unwrap();
    assert_eq!(setting(&pool, "first").await.unwrap(), None);
    assert_eq!(setting(&pool, "second").await.unwrap(), None);
    assert_eq!(
        setting(&pool, "embed").await.unwrap().as_deref(),
        Some("{}")
    );
    delete_settings(&pool, &[]).await.unwrap();
}

#[tokio::test]
async fn setting_edits_keep_unknown_keys_and_transactions_can_roll_back() {
    let pool = migrated_pool().await;
    set_setting(
        &pool,
        "parse",
        r#"{"engineUrl":"http://old","unknown":{"enabled":true}}"#,
    )
    .await
    .unwrap();
    set_setting(&pool, "embed", r#"{"engine":"cloud"}"#)
        .await
        .unwrap();
    edit_setting(&pool, "parse", |object| {
        object.insert("engine".into(), "local".into());
        object.remove("engineUrl");
    })
    .await
    .unwrap();
    let raw = setting(&pool, "parse").await.unwrap().unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&raw).unwrap(),
        serde_json::json!({"engine":"local", "unknown":{"enabled":true}})
    );
    assert_eq!(
        setting(&pool, "embed").await.unwrap().as_deref(),
        Some(r#"{"engine":"cloud"}"#)
    );
    assert_eq!(setting(&pool, "missing").await.unwrap(), None);

    let mut tx = pool.begin().await.unwrap();
    set_setting(&mut *tx, "parse", "replacement").await.unwrap();
    assert_eq!(
        setting(&mut *tx, "parse").await.unwrap().as_deref(),
        Some("replacement")
    );
    tx.rollback().await.unwrap();
    assert_eq!(setting(&pool, "parse").await.unwrap(), Some(raw));

    for invalid in [
        None,
        Some("invalid json"),
        Some("{broken"),
        Some("null"),
        Some("[]"),
        Some("42"),
    ] {
        sqlx::query("DELETE FROM settings WHERE key = 'embed'")
            .execute(&pool)
            .await
            .unwrap();
        if let Some(raw) = invalid {
            set_setting(&pool, "embed", raw).await.unwrap();
        }
        edit_setting(&pool, "embed", |object| {
            object.insert("engine".into(), "cloud".into());
        })
        .await
        .unwrap();
        assert_eq!(
            setting(&pool, "embed").await.unwrap().as_deref(),
            Some(r#"{"engine":"cloud"}"#)
        );
    }
}

#[tokio::test]
async fn reconciling_parse_status_keeps_failures_and_skips_and_clears_stale_runs() {
    let pool = migrated_pool().await;
    let dir = crate::test_support::Scratch::new("reconcile-parse");
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'SUBJ', 'Subject')")
        .execute(&pool)
        .await
        .unwrap();
    let rows = [
        ("courses/SUBJ/Course/Files/failed.pdf", "error"),
        ("courses/SUBJ/Course/Files/skipped.pdf", "skipped"),
        ("courses/SUBJ/Course/Files/queued.pdf", "queued"),
        ("courses/SUBJ/Course/Files/running.pdf", "running"),
        ("courses/SUBJ/Course/Files/gone.pdf", "quality"),
        ("courses/SUBJ/Course/Files/done.pdf", "error"),
    ];
    for (rel, status) in rows {
        sqlx::query(
            "INSERT INTO files (subject_id, filename, relative_path, file_type, parse_status)
                 VALUES (1, ?1, ?2, 'pdf', ?3)",
        )
        .bind(rel.rsplit('/').next().unwrap())
        .bind(rel)
        .bind(status)
        .execute(&pool)
        .await
        .unwrap();
    }
    // Only `done.pdf` has a record on disk.
    let done = dir.join("courses/SUBJ/Course/Files/done.pdf");
    std::fs::create_dir_all(done.parent().unwrap()).unwrap();
    crate::test_support::write_creating(crate::parse::pages_path(&done), r#"{"mode":"quality"}"#);

    reconcile_parse_status(&pool, &dir).await.unwrap();

    let status = |rel: &'static str| {
        let pool = pool.clone();
        async move {
            sqlx::query_scalar::<_, Option<String>>(
                "SELECT parse_status FROM files WHERE relative_path = ?1",
            )
            .bind(rel)
            .fetch_one(&pool)
            .await
            .unwrap()
        }
    };
    assert_eq!(
        status("courses/SUBJ/Course/Files/failed.pdf")
            .await
            .as_deref(),
        Some("error")
    );
    assert_eq!(
        status("courses/SUBJ/Course/Files/skipped.pdf")
            .await
            .as_deref(),
        Some("skipped")
    );
    assert_eq!(status("courses/SUBJ/Course/Files/queued.pdf").await, None);
    assert_eq!(status("courses/SUBJ/Course/Files/running.pdf").await, None);
    assert_eq!(status("courses/SUBJ/Course/Files/gone.pdf").await, None);
    assert_eq!(
        status("courses/SUBJ/Course/Files/done.pdf")
            .await
            .as_deref(),
        Some("quality")
    );
}

#[tokio::test]
async fn file_upserts_preserve_content_time_unless_bytes_changed() {
    let pool = migrated_pool().await;
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'SUBJ', 'Subject')")
        .execute(&pool)
        .await
        .unwrap();
    let row = FileRow {
        subject_id: 1,
        relative_path: "courses/SUBJ/Course/Files/a.pdf",
        size_bytes: 4,
        category: "files",
        canvas_id: Some(7),
        source_url: None,
        source_created_at: None,
        source_updated_at: None,
        changed: false,
    };
    upsert_file(&pool, &row).await.unwrap();
    let id = file_id(&pool, 1, "courses/SUBJ/Course/Files/a.pdf")
        .await
        .unwrap()
        .unwrap();
    let stamp: Option<String> =
        sqlx::query_scalar("SELECT content_changed_at FROM files WHERE id = ?1")
            .bind(id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        stamp, None,
        "an unchanged insert has no content-change stamp"
    );
    sqlx::query(
        "UPDATE files SET first_seen_at = 'first', content_changed_at = 'content' WHERE id = ?1",
    )
    .bind(id)
    .execute(&pool)
    .await
    .unwrap();
    for changed in [false, true] {
        let row = FileRow {
            size_bytes: 8,
            canvas_id: Some(9),
            source_url: Some("https://source"),
            changed,
            ..row
        };
        upsert_file(&pool, &row).await.unwrap();
        let row = sqlx::query("SELECT first_seen_at, content_changed_at, size_bytes, canvas_id, source_url FROM files WHERE id = ?1")
                .bind(id).fetch_one(&pool).await.unwrap();
        assert_eq!(row.get::<String, _>("first_seen_at"), "first");
        assert_eq!(
            row.get::<String, _>("content_changed_at") == "content",
            !changed
        );
        assert_eq!(row.get::<i64, _>("size_bytes"), 8);
        assert_eq!(row.get::<i64, _>("canvas_id"), 9);
        assert_eq!(row.get::<String, _>("source_url"), "https://source");
    }
}

#[tokio::test]
async fn content_end_claims_saves_backfills_done_and_reconciles() {
    let pool = migrated_pool().await;
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'SUBJ', 'Subject')")
        .execute(&pool)
        .await
        .unwrap();
    for (id, progress) in [("watched", 1910), ("early", 1000)] {
        sqlx::query(
                "INSERT INTO lectures (id, lesson_id, subject_id, title, date, duration_seconds, progress_seconds)
                 VALUES (?1, ?1, 1, ?1, '2026-01-01', 2400, ?2)",
            )
            .bind(id).bind(progress).execute(&pool).await.unwrap();
    }
    let row = |id: &'static str| {
        let pool = pool.clone();
        async move {
            sqlx::query(
                    "SELECT content_end_seconds, content_end_quote, content_end_status, content_end_error, completed
                       FROM lectures WHERE id = ?1",
                )
                .bind(id).fetch_one(&pool).await.unwrap()
        }
    };

    let claim = |id: &'static str, force: bool| {
        let pool = pool.clone();
        async move { claim_content_end(&pool, id, force).await.unwrap() }
    };
    assert_eq!(claim("watched", false).await, EndClaim::Claimed);
    assert_eq!(
        claim("watched", true).await,
        EndClaim::Running,
        "force never takes a running claim"
    );
    assert!(
        save_content_end(&pool, "watched", Some((1915, "see you tomorrow")))
            .await
            .unwrap(),
        "1910 s watched is within 10 s of a 1915 s end"
    );
    let saved = row("watched").await;
    assert_eq!(saved.get::<i64, _>("content_end_seconds"), 1915);
    assert_eq!(
        saved.get::<String, _>("content_end_quote"),
        "see you tomorrow"
    );
    assert_eq!(saved.get::<String, _>("content_end_status"), "ready");
    assert_eq!(saved.get::<i64, _>("completed"), 1);
    assert_eq!(claim("watched", false).await, EndClaim::Found);
    assert_eq!(claim("watched", true).await, EndClaim::Claimed);
    assert_eq!(reconcile_content_end_status(&pool).await.unwrap(), 1);
    let swept = row("watched").await;
    assert_eq!(swept.get::<Option<String>, _>("content_end_status"), None);
    assert_eq!(
        swept.get::<i64, _>("content_end_seconds"),
        1915,
        "the found end survives a sweep"
    );

    assert_eq!(claim("early", false).await, EndClaim::Claimed);
    assert!(!save_content_end(&pool, "early", Some((1915, "that's it")))
        .await
        .unwrap());
    assert_eq!(row("early").await.get::<i64, _>("completed"), 0);
    assert_eq!(claim("early", true).await, EndClaim::Claimed);
    set_content_end_error(&pool, "early", "bad reply")
        .await
        .unwrap();
    let failed = row("early").await;
    assert_eq!(failed.get::<String, _>("content_end_status"), "error");
    assert_eq!(failed.get::<String, _>("content_end_error"), "bad reply");
    assert_eq!(
        failed.get::<i64, _>("content_end_seconds"),
        1915,
        "a failed re-run keeps the end"
    );
    assert_eq!(
        claim("early", false).await,
        EndClaim::Claimed,
        "an error re-runs without force"
    );
    assert!(!save_content_end(&pool, "early", None).await.unwrap());
    let none = row("early").await;
    assert_eq!(none.get::<String, _>("content_end_status"), "none");
    assert_eq!(none.get::<Option<i64>, _>("content_end_seconds"), None);
    assert_eq!(claim("missing", false).await, EndClaim::NoLecture);
}

async fn pages_pool() -> SqlitePool {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .expect("in-memory sqlite");
    // The shape migration 12 created, embedding columns included.
    sqlx::query(
        "CREATE TABLE pages (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                file_id     INTEGER NOT NULL,
                page_no     INTEGER NOT NULL,
                markdown    TEXT    NOT NULL DEFAULT '',
                embedding   BLOB,
                embed_model TEXT,
                embed_dim   INTEGER,
                embedded_at TEXT,
                UNIQUE(file_id, page_no)
             )",
    )
    .execute(&pool)
    .await
    .expect("pages schema");
    pool
}

fn page(page_no: u32, markdown: &str) -> crate::parse::ParsePage {
    crate::parse::ParsePage {
        page_no,
        markdown: markdown.to_string(),
        blocks: Vec::new(),
    }
}

#[tokio::test]
async fn a_reparse_never_blanks_markdown_it_already_had() {
    let pool = pages_pool().await;

    let with_text = upsert_pages(&pool, 7, &[page(1, "one"), page(2, "two"), page(3, "")])
        .await
        .expect("first parse");
    assert_eq!(with_text, 2);

    // Pretend the embedder has been over it; re-parsing must not disturb that.
    sqlx::query("UPDATE pages SET embedding = X'00', embed_model = 'qwen' WHERE page_no = 1")
        .execute(&pool)
        .await
        .expect("fake embedding");

    // A thinner second parse: the empty page 2 must leave the good text standing.
    upsert_pages(&pool, 7, &[page(1, "one, better"), page(2, "")])
        .await
        .expect("second parse");

    let rows = sqlx::query("SELECT page_no, markdown, embed_model FROM pages ORDER BY page_no")
        .fetch_all(&pool)
        .await
        .expect("read back");
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0].get::<String, _>("markdown"), "one, better");
    assert_eq!(rows[1].get::<String, _>("markdown"), "two");
    assert_eq!(rows[2].get::<String, _>("markdown"), "");
    assert_eq!(
        rows[0].get::<Option<String>, _>("embed_model").as_deref(),
        Some("qwen")
    );
}

#[tokio::test]
async fn reconcile_follows_the_disk_in_both_directions() {
    let data_dir = crate::test_support::Scratch::new("reconcile");
    let course = data_dir.join("courses/SUBJ/Course/Files");
    std::fs::create_dir_all(&course).expect("scratch library");

    let parsed = course.join("done.pdf");
    std::fs::write(&parsed, b"%PDF").unwrap();
    crate::test_support::write_creating(
        crate::parse::pages_path(&parsed),
        r#"{"mode":"quality","parser_version":2,"page_count":1,"pages":[]}"#,
    );
    std::fs::write(course.join("gone.pdf"), b"%PDF").unwrap();

    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .expect("in-memory sqlite");
    sqlx::query(
        "CREATE TABLE files (
                relative_path TEXT PRIMARY KEY,
                parse_status  TEXT,
                parsed_at     TEXT
             )",
    )
    .execute(&pool)
    .await
    .expect("files schema");
    sqlx::query(
        "INSERT INTO files (relative_path, parse_status) VALUES
               ('courses/SUBJ/Course/Files/done.pdf', NULL),
               -- Left behind by a run that was killed mid-parse: only a live
               -- process could ever have cleared this.
               ('courses/SUBJ/Course/Files/gone.pdf', 'running')",
    )
    .execute(&pool)
    .await
    .expect("rows");

    let updated = reconcile_parse_status(&pool, &data_dir)
        .await
        .expect("reconcile");
    assert_eq!(updated, 2);

    let status = |rel: &'static str| {
        let pool = pool.clone();
        async move {
            sqlx::query_scalar::<_, Option<String>>(
                "SELECT parse_status FROM files WHERE relative_path = ?1",
            )
            .bind(rel)
            .fetch_one(&pool)
            .await
            .unwrap()
        }
    };
    assert_eq!(
        status("courses/SUBJ/Course/Files/done.pdf")
            .await
            .as_deref(),
        Some("quality")
    );
    assert_eq!(status("courses/SUBJ/Course/Files/gone.pdf").await, None);
}

#[tokio::test]
async fn an_echo_embed_refresh_keeps_its_file_and_poster_and_cascades_with_the_subject() {
    let pool = migrated_pool().await;
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'SUBJ', 'Subject')")
        .execute(&pool)
        .await
        .unwrap();
    let mut embed = EchoEmbed {
        link_id: "link-a".into(),
        subject_id: 1,
        media_id: "media-1".into(),
        secure_link_id: "sl-1".into(),
        name: "Week 1.mp4".into(),
        duration_s: Some(1358.393),
        restrict_download: false,
        has_captions: true,
        poster_rel: Some("courses/SUBJ/Course/Images/echo-media-1.jpg".into()),
        file_rel: None,
        extra_sources: 0,
    };
    upsert_echo_embed(&pool, &embed).await.unwrap();
    assert_eq!(
        echo_embed(&pool, "link-a").await.unwrap(),
        Some(embed.clone())
    );

    set_echo_embed_file(
        &pool,
        "link-a",
        Some("courses/SUBJ/Course/Files/Week_1.mp4"),
    )
    .await
    .unwrap();
    embed.name = "Week 1 (renamed).mp4".into();
    embed.poster_rel = None;
    upsert_echo_embed(&pool, &embed).await.unwrap();
    let stored = echo_embed(&pool, "link-a").await.unwrap().unwrap();
    assert_eq!(stored.name, "Week 1 (renamed).mp4");
    assert_eq!(
        stored.file_rel.as_deref(),
        Some("courses/SUBJ/Course/Files/Week_1.mp4")
    );
    assert_eq!(
        stored.poster_rel.as_deref(),
        Some("courses/SUBJ/Course/Images/echo-media-1.jpg")
    );
    assert_eq!(
        echo_embed_file_of_media(&pool, 1, "media-1").await.unwrap(),
        vec!["courses/SUBJ/Course/Files/Week_1.mp4".to_string()]
    );
    assert!(echo_embed_file_of_media(&pool, 1, "media-2")
        .await
        .unwrap()
        .is_empty());

    sqlx::query("DELETE FROM subjects WHERE id = 1")
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(echo_embed(&pool, "link-a").await.unwrap(), None);
}

#[tokio::test]
async fn a_studio_video_links_to_its_thread_and_survives_the_thread() {
    let pool = migrated_pool().await;
    let thread = |pool: SqlitePool| async move {
        sqlx::query("INSERT INTO harness_threads (provider, status) VALUES ('claude', 'idle')")
            .execute(&pool)
            .await
            .unwrap()
            .last_insert_rowid()
    };
    let (first, second) = (thread(pool.clone()).await, thread(pool.clone()).await);

    assert_eq!(studio_link_of_thread(&pool, first).await.unwrap(), None);
    sqlx::query("INSERT INTO studio_videos (slug, thread_id, length_secs) VALUES ('gradient-descent', ?1, 60)")
        .bind(second)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(studio_link_of_thread(&pool, first).await.unwrap(), None);
    let link = studio_link_of_thread(&pool, second).await.unwrap().unwrap();
    assert_eq!(link.slug, "gradient-descent");
    assert_eq!(link.length_secs, Some(60));
    let links = studio_links(&pool).await.unwrap();
    assert_eq!(links.len(), 1);
    assert_eq!(links["gradient-descent"].thread_id, Some(second));

    // Deleting the thread keeps the video, unlinked.
    sqlx::query("DELETE FROM harness_threads WHERE id = ?1")
        .bind(second)
        .execute(&pool)
        .await
        .unwrap();
    let links = studio_links(&pool).await.unwrap();
    assert_eq!(links["gradient-descent"].thread_id, None);
}

#[tokio::test]
async fn deleting_a_studio_video_link_frees_its_thread_for_another_video() {
    let pool = migrated_pool().await;
    sqlx::raw_sql(
        "INSERT INTO harness_threads (id, provider, status) VALUES (7, 'claude', 'idle');
         INSERT INTO studio_videos (slug, thread_id) VALUES ('first', 7), ('unlinked', NULL);",
    )
    .execute(&pool)
    .await
    .unwrap();

    delete_studio_link(&pool, "first").await.unwrap();
    assert_eq!(studio_link_of_thread(&pool, 7).await.unwrap(), None);
    let links = studio_links(&pool).await.unwrap();
    assert_eq!(links.len(), 1);
    assert!(links.contains_key("unlinked"));
    sqlx::query("INSERT INTO studio_videos (slug, thread_id) VALUES ('second', 7)")
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(
        studio_link_of_thread(&pool, 7).await.unwrap().unwrap().slug,
        "second"
    );
}

#[tokio::test]
async fn term_sort_backfill_reads_names_and_keeps_stamped_keys() {
    let pool = migrated_pool().await;
    sqlx::raw_sql(
        "INSERT INTO subjects (id, code, name, term_name, term_sort) VALUES
           (1, 'A', 'Alpha', 'UGRD Semester 2 2026 (2650)', NULL),
           (2, 'B', 'Beta', 'UGRD Semester 1 2026 (2610)', NULL),
           (3, 'C', 'Gamma', 'STEM Program', NULL),
           (4, 'D', 'Delta', 'UGRD Semester 2 2026 (2650)', '2026-08'),
           (5, 'E', 'Empty', NULL, NULL);",
    )
    .execute(&pool)
    .await
    .unwrap();

    assert_eq!(backfill_term_sort(&pool, true).await.unwrap(), 2);
    let sorts: Vec<Option<String>> =
        sqlx::query_scalar("SELECT term_sort FROM subjects WHERE kind = 'subject' ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(
        sorts,
        [
            Some("2026-07"),
            Some("2026-03"),
            None,
            Some("2026-08"),
            None
        ]
        .map(|s| s.map(str::to_string))
    );
    assert_eq!(backfill_term_sort(&pool, true).await.unwrap(), 0);
}

#[tokio::test]
async fn file_rows_follow_touch_rename_and_delete() {
    let pool = migrated_pool().await;
    sqlx::raw_sql(
        "INSERT INTO subjects (id, code, name) VALUES (1, 'A', 'Alpha');
         INSERT INTO files (id, subject_id, filename, relative_path, file_type, size_bytes)
           VALUES (9, 1, 'Plan.whiteboard', 'courses/A/Plan.whiteboard', 'whiteboard', 10);
         INSERT INTO pages (file_id, page_no) VALUES (9, 1);
         INSERT INTO document_versions (file_id, kind, text, hash) VALUES (9, 'auto', '', '');",
    )
    .execute(&pool)
    .await
    .unwrap();
    let row = |pool: SqlitePool| async move {
        sqlx::query(
            "SELECT size_bytes, filename, relative_path, modified_at IS NOT NULL AS modified,
                    content_changed_at IS NOT NULL AS changed, last_accessed_at IS NOT NULL AS seen
             FROM files WHERE id = 9",
        )
        .fetch_optional(&pool)
        .await
        .unwrap()
        .map(|r| {
            (
                r.get::<i64, _>(0),
                r.get::<String, _>(1),
                r.get::<String, _>(2),
                (
                    r.get::<bool, _>(3),
                    r.get::<bool, _>(4),
                    r.get::<bool, _>(5),
                ),
            )
        })
    };

    touch_file_row(&pool, 9, 42, false).await.unwrap();
    assert_eq!(row(pool.clone()).await.unwrap().3, (true, true, false));
    touch_file_row(&pool, 9, 43, true).await.unwrap();
    let (size, _, _, flags) = row(pool.clone()).await.unwrap();
    assert_eq!((size, flags), (43, (true, true, true)));

    rename_file_row(&pool, 9, "Next.whiteboard", "courses/A/Next.whiteboard")
        .await
        .unwrap();
    let (_, filename, rel, _) = row(pool.clone()).await.unwrap();
    assert_eq!(
        (filename.as_str(), rel.as_str()),
        ("Next.whiteboard", "courses/A/Next.whiteboard")
    );

    delete_file_row(&pool, 9).await.unwrap();
    assert!(row(pool.clone()).await.is_none());
    for table in ["pages", "document_versions"] {
        let left: i64 =
            sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {table} WHERE file_id = 9"))
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(left, 0, "{table}");
    }
}

#[tokio::test]
async fn a_recordings_folder_is_chosen_once_and_kept() {
    let pool = migrated_pool().await;
    let data_dir = crate::test_support::Scratch::new("recording-folder");
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'MULT20015_2026_SM2', 'M')")
        .execute(&pool)
        .await
        .unwrap();
    for (id, lesson, date) in [
        ("a", "la", "2026-07-27T11:05:00.000"),
        ("b", "lb", "2026-07-27T14:05:00.000"),
        ("c", "lc", "2026-07-28T11:05:00.000"),
    ] {
        sqlx::query(
            "INSERT INTO lectures (id, lesson_id, subject_id, title, date)
             VALUES (?1, ?2, 1, 'MULT20015_2026_SM2 MO L105', ?3)",
        )
        .bind(id)
        .bind(lesson)
        .bind(date)
        .execute(&pool)
        .await
        .unwrap();
    }
    let base = "courses/MULT20015_2026_SM2/Course/Recordings";

    assert_eq!(recorded_folder(&pool, "a").await.unwrap(), None);
    let a = recording_folder(&pool, &data_dir, "a").await.unwrap();
    assert_eq!(a, format!("{base}/2026-07-27-mo-l105"));
    // Same day, same title: the second steps aside.
    let b = recording_folder(&pool, &data_dir, "b").await.unwrap();
    assert_eq!(b, format!("{base}/2026-07-27-mo-l105-2"));
    // A folder already on disk is someone's too.
    std::fs::create_dir_all(data_dir.join(base).join("2026-07-28-mo-l105")).unwrap();
    let c = recording_folder(&pool, &data_dir, "c").await.unwrap();
    assert_eq!(c, format!("{base}/2026-07-28-mo-l105-2"));

    // A later title change never moves it.
    sqlx::query("UPDATE lectures SET title = 'Renamed' WHERE id = 'a'")
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(recording_folder(&pool, &data_dir, "a").await.unwrap(), a);
    assert_eq!(recorded_folder(&pool, "a").await.unwrap(), Some(a.clone()));
    assert_eq!(
        recording_dir(&pool, &data_dir, "a").await.unwrap(),
        data_dir.join(&a)
    );
    assert!(recording_folder(&pool, &data_dir, "missing").await.is_err());
}

/// Migration 68's reserved row: the constants the code reads it by, and the
/// ways it must stay out of sight and in place.
#[tokio::test]
async fn the_top_level_row_is_reserved_hidden_and_cannot_be_deleted() {
    let pool = migrated_pool().await;
    let (id, code, kind): (i64, String, String) =
        sqlx::query_as("SELECT id, code, kind FROM subjects WHERE kind != 'subject'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(id, TOP_LEVEL_SUBJECT_ID);
    assert_ne!(id, 0, "callers test `if (!subjectId)`");
    assert_eq!(code, crate::library::layout::TOP_LEVEL_CODE);
    assert_eq!(kind, "top");
    assert_eq!(top_level_id(&pool).await.unwrap(), Some(id));

    assert!(
        subjects(&pool).await.unwrap().is_empty(),
        "no subject list shows it"
    );
    let topics: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM revision_topics WHERE subject_id = ?1")
            .bind(id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(topics, 0, "Revision has no topic for it");

    sqlx::query(
        "INSERT INTO files (subject_id, filename, relative_path, file_type) VALUES (?1, 'a', 'a', '')",
    )
    .bind(id)
    .execute(&pool)
    .await
    .unwrap();
    let refused = sqlx::query("DELETE FROM subjects WHERE id = ?1")
        .bind(id)
        .execute(&pool)
        .await;
    assert!(refused.is_err(), "its files would cascade");
    assert!(sqlx::query("DELETE FROM subjects")
        .execute(&pool)
        .await
        .is_err());
    assert_eq!(top_level_id(&pool).await.unwrap(), Some(id));
}

#[tokio::test]
async fn a_sync_never_lists_or_rewrites_the_top_level_row() {
    let pool = migrated_pool().await;
    let course = crate::sync::Course {
        id: 7,
        code: "COMP30026_2026_SM2".into(),
        name: "Models".into(),
        term: Some("2026 Semester 2".into()),
        term_sort: Some("2026-2".into()),
        is_current: true,
        workflow_state: "available".into(),
    };
    upsert_subjects(&pool, &[course]).await.unwrap();
    let listed = subjects(&pool).await.unwrap();
    assert_eq!(listed.iter().map(|s| s.id).collect::<Vec<_>>(), [7]);
    let topics: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM revision_topics WHERE subject_id = 7")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(topics, 1, "a real subject still gets its Unsorted topic");
    assert_eq!(backfill_term_sort(&pool, true).await.unwrap(), 0);
    let (name, state, selected): (String, String, i64) =
        sqlx::query_as("SELECT name, workflow_state, selected FROM subjects WHERE id = ?1")
            .bind(TOP_LEVEL_SUBJECT_ID)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        (name.as_str(), state.as_str(), selected),
        ("My Drive", "reserved", 0)
    );
}

fn synced(id: &str, intro: Option<f64>) -> crate::sources::echo360::Lecture {
    crate::sources::echo360::Lecture {
        id: id.into(),
        lesson_id: format!("lesson-{id}"),
        title: "Lecture".into(),
        date: "2026-07-27T11:05:00.000".into(),
        duration_seconds: 3064,
        capture_secs: Some(3064.105),
        echo_intro_secs: intro,
        has_second_source: false,
        restrict_download: false,
    }
}

async fn intros(pool: &SqlitePool, id: &str) -> (Option<f64>, Option<f64>, Option<f64>) {
    sqlx::query_as("SELECT intro_secs, echo_intro_secs, capture_secs FROM lectures WHERE id = ?1")
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_lecture_without_a_file_takes_the_stated_intro_and_one_with_a_file_keeps_its_own() {
    let pool = migrated_pool().await;
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'SUBJ', 'S')")
        .execute(&pool)
        .await
        .unwrap();
    upsert_lectures(
        &pool,
        1,
        &[synced("new", Some(14.08)), synced("cut", Some(14.08))],
    )
    .await
    .unwrap();
    assert_eq!(
        intros(&pool, "new").await,
        (Some(14.08), Some(14.08), Some(3064.105))
    );

    // "cut" was downloaded before downloads were kept whole: only a probe
    // of its file can say what is left of the intro.
    sqlx::query(
        "UPDATE lectures SET intro_secs = NULL, video_path = '/v.mp4',
                folder_rel = 'courses/SUBJ/Course/Recordings/x' WHERE id = 'cut'",
    )
    .execute(&pool)
    .await
    .unwrap();
    upsert_lectures(&pool, 1, &[synced("new", None), synced("cut", Some(14.08))])
        .await
        .unwrap();
    // An unreadable classroom page leaves what was known.
    assert_eq!(intros(&pool, "new").await.0, Some(14.08));
    assert_eq!(intros(&pool, "cut").await.0, None);
    let pending = intro_needing_probe(&pool, 1).await.unwrap();
    assert_eq!(
        pending,
        [UnmeasuredIntro {
            id: "cut".into(),
            folder: "courses/SUBJ/Course/Recordings/x".into(),
            capture_secs: 3064.105,
        }]
    );

    set_intro_secs(&pool, "cut", 4.07).await.unwrap();
    upsert_lectures(&pool, 1, &[synced("cut", Some(14.08))])
        .await
        .unwrap();
    assert_eq!(intros(&pool, "cut").await.0, Some(4.07));
    assert!(intro_needing_probe(&pool, 1).await.unwrap().is_empty());
    assert_eq!(
        intro_facts(&pool, "cut").await.unwrap(),
        (Some(3064.105), Some(14.08))
    );
    assert_eq!(intro_facts(&pool, "missing").await.unwrap(), (None, None));
}

async fn file_timeline(pool: &SqlitePool, id: &str) -> (Vec<u32>, Option<i64>) {
    let starts = chapters(pool, id)
        .await
        .unwrap()
        .iter()
        .map(|c| c.start_seconds)
        .collect();
    let end = sqlx::query_scalar("SELECT content_end_seconds FROM lectures WHERE id = ?1")
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap();
    (starts, end)
}

async fn position(pool: &SqlitePool, id: &str) -> i64 {
    sqlx::query_scalar("SELECT progress_seconds FROM lectures WHERE id = ?1")
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_changed_intro_moves_the_chapters_the_end_and_the_position_with_it() {
    let pool = migrated_pool().await;
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'SUBJ', 'S')")
        .execute(&pool)
        .await
        .unwrap();
    upsert_lectures(&pool, 1, &[synced("cut", Some(14.08))])
        .await
        .unwrap();
    // Downloaded cut on a keyframe: 4.07 s of intro left, measured once.
    sqlx::query("UPDATE lectures SET intro_secs = NULL, video_path = '/v.mp4' WHERE id = 'cut'")
        .execute(&pool)
        .await
        .unwrap();
    let chapter = |start_seconds: u32| Chapter {
        start_seconds,
        title: format!("at {start_seconds}"),
        summary: String::new(),
    };
    save_chapters(&pool, "cut", &[chapter(0), chapter(734), chapter(1900)])
        .await
        .unwrap();
    save_content_end(&pool, "cut", Some((2950, "see you next week")))
        .await
        .unwrap();
    sqlx::query("UPDATE lectures SET progress_seconds = 600 WHERE id = 'cut'")
        .execute(&pool)
        .await
        .unwrap();
    set_intro_secs(&pool, "cut", 4.07).await.unwrap();
    assert_eq!(position(&pool, "cut").await, 600);
    assert_eq!(
        file_timeline(&pool, "cut").await,
        (vec![0, 734, 1900], Some(2950)),
        "a first measurement of the same file moves nothing"
    );

    // Deleted and downloaded again whole: the rows keep their lecture times.
    set_intro_secs(&pool, "cut", 14.08).await.unwrap();
    assert_eq!(
        file_timeline(&pool, "cut").await,
        (vec![10, 744, 1910], Some(2960))
    );
    assert_eq!(position(&pool, "cut").await, 610);
    set_intro_secs(&pool, "cut", 14.08).await.unwrap();
    assert_eq!(
        file_timeline(&pool, "cut").await,
        (vec![10, 744, 1910], Some(2960)),
        "the same intro again moves nothing"
    );

    // Back to a cut file: never below 0.
    set_intro_secs(&pool, "cut", 0.0).await.unwrap();
    assert_eq!(
        file_timeline(&pool, "cut").await,
        (vec![0, 730, 1896], Some(2946))
    );
    assert_eq!(position(&pool, "cut").await, 596);

    // With the file deleted, a sync takes the stated intro, and the rows
    // move with it, so the download that follows has nothing to move.
    sqlx::query("UPDATE lectures SET video_path = NULL WHERE id = 'cut'")
        .execute(&pool)
        .await
        .unwrap();
    upsert_lectures(&pool, 1, &[synced("cut", Some(14.08))])
        .await
        .unwrap();
    assert_eq!(intros(&pool, "cut").await.0, Some(14.08));
    assert_eq!(
        file_timeline(&pool, "cut").await,
        (vec![14, 744, 1910], Some(2960))
    );
    assert_eq!(position(&pool, "cut").await, 610);

    // A lecture not started stays at 0.
    sqlx::query("UPDATE lectures SET progress_seconds = 0 WHERE id = 'cut'")
        .execute(&pool)
        .await
        .unwrap();
    set_intro_secs(&pool, "cut", 4.07).await.unwrap();
    assert_eq!(position(&pool, "cut").await, 0);
}

/// Spans are on the file's timeline too, and two that a shift folds onto
/// second 0 are both kept rather than failing the intro write.
#[tokio::test]
async fn a_changed_intro_moves_the_spans_and_folds_early_ones_onto_zero() {
    let pool = migrated_pool().await;
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'SUBJ', 'S')")
        .execute(&pool)
        .await
        .unwrap();
    upsert_lectures(&pool, 1, &[synced("whole", Some(14.08))])
        .await
        .unwrap();
    sqlx::query("UPDATE lectures SET video_path = '/v.mp4' WHERE id = 'whole'")
        .execute(&pool)
        .await
        .unwrap();
    let span = |start: u32, end: u32| NewSpan {
        start,
        end,
        cut: "slide",
        frame: Some(format!("f/{start}.jpg")),
    };
    save_spans(&pool, "whole", &[span(0, 8), span(8, 100), span(100, 400)])
        .await
        .unwrap();
    // Deleted and downloaded again cut: 10 s less intro.
    set_intro_secs(&pool, "whole", 4.07).await.unwrap();
    let spans: Vec<(i64, i64)> = sqlx::query_as(
        "SELECT start_seconds, end_seconds FROM lecture_spans
          WHERE lecture_id = 'whole' ORDER BY id",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(spans, vec![(0, 0), (0, 90), (90, 390)]);
}

async fn calendar(pool: &SqlitePool, name: &str) -> i64 {
    sqlx::query("INSERT INTO external_calendars (source, name, color, role) VALUES ('link', ?1, 'indigo', 'import')")
        .bind(name)
        .execute(pool)
        .await
        .unwrap()
        .last_insert_rowid()
}

fn ext(calendar: i64, n: u32, title: &str) -> ExternalEvent {
    ExternalEvent {
        id: format!("ext_{calendar}_{n}"),
        title: title.into(),
        start_at: format!("2026-10-{:02}T01:00:00Z", n),
        end_at: Some(format!("2026-10-{:02}T02:00:00Z", n)),
        all_day: false,
        location: Some("Room".into()),
        description: None,
        url: None,
    }
}

#[tokio::test]
async fn replacing_external_events_swaps_one_calendar_and_stamps_it() {
    let pool = migrated_pool().await;
    let (a, b) = (calendar(&pool, "A").await, calendar(&pool, "B").await);
    replace_external_events(&pool, a, &[ext(a, 1, "old"), ext(a, 2, "kept")])
        .await
        .unwrap();
    replace_external_events(&pool, b, &[ext(b, 1, "other")])
        .await
        .unwrap();
    set_external_calendar_error(&pool, a, "offline")
        .await
        .unwrap();
    let (error, events): (Option<String>, i64) = sqlx::query_as(
        "SELECT last_error, (SELECT COUNT(*) FROM external_events WHERE calendar_id = ?1) FROM external_calendars WHERE id = ?1",
    )
    .bind(a)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        (error.as_deref(), events),
        (Some("offline"), 2),
        "an error keeps the events"
    );

    let mut again = ext(a, 2, "kept");
    again.title = "first wins".into();
    replace_external_events(&pool, a, &[again, ext(a, 2, "duplicate"), ext(a, 3, "new")])
        .await
        .unwrap();
    let rows = sqlx::query("SELECT id, title FROM external_events ORDER BY id")
        .fetch_all(&pool)
        .await
        .unwrap();
    let rows: Vec<(String, String)> = rows.iter().map(|r| (r.get("id"), r.get("title"))).collect();
    assert_eq!(
        rows,
        vec![
            (format!("ext_{a}_2"), "first wins".into()),
            (format!("ext_{a}_3"), "new".into()),
            (format!("ext_{b}_1"), "other".into()),
        ]
    );
    let (synced, error): (Option<String>, Option<String>) =
        sqlx::query_as("SELECT synced_at, last_error FROM external_calendars WHERE id = ?1")
            .bind(a)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(synced.is_some());
    assert_eq!(error, None, "a good refresh clears the error");
}

#[tokio::test]
async fn replacing_unchanged_external_events_writes_nothing() {
    let pool = migrated_pool().await;
    let a = calendar(&pool, "A").await;
    let events = [ext(a, 1, "Shift"), ext(a, 2, "Lecture")];
    assert!(replace_external_events(&pool, a, &events).await.unwrap());
    sqlx::query("UPDATE external_calendars SET synced_at = 'before' WHERE id = ?1")
        .bind(a)
        .execute(&pool)
        .await
        .unwrap();
    let synced = || async {
        sqlx::query_scalar::<_, Option<String>>(
            "SELECT synced_at FROM external_calendars WHERE id = ?1",
        )
        .bind(a)
        .fetch_one(&pool)
        .await
        .unwrap()
    };

    // The same events in another order, with a repeated id, are no change.
    let reordered = [ext(a, 2, "Lecture"), ext(a, 1, "Shift"), ext(a, 2, "dup")];
    assert!(!replace_external_events(&pool, a, &reordered).await.unwrap());
    assert_eq!(synced().await.as_deref(), Some("before"), "nothing stamped");

    let mut moved = ext(a, 2, "Lecture");
    moved.end_at = None;
    assert!(
        replace_external_events(&pool, a, &[ext(a, 1, "Shift"), moved.clone()])
            .await
            .unwrap(),
        "a changed field writes"
    );
    assert_ne!(synced().await.as_deref(), Some("before"));

    set_external_calendar_error(&pool, a, "offline")
        .await
        .unwrap();
    assert!(
        replace_external_events(&pool, a, &[ext(a, 1, "Shift"), moved.clone()])
            .await
            .unwrap(),
        "an error to clear writes"
    );
    let error: Option<String> =
        sqlx::query_scalar("SELECT last_error FROM external_calendars WHERE id = ?1")
            .bind(a)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(error, None);

    assert!(
        replace_external_events(&pool, a, &[ext(a, 1, "Shift")])
            .await
            .unwrap(),
        "a removed event writes"
    );
    assert!(!replace_external_events(&pool, a, &[ext(a, 1, "Shift")])
        .await
        .unwrap());
    let b = calendar(&pool, "B").await;
    assert!(
        !replace_external_events(&pool, b, &[]).await.unwrap(),
        "an empty calendar staying empty is no change"
    );
}

#[tokio::test]
async fn replacing_external_events_refuses_another_calendars_ids_and_unknown_calendars() {
    let pool = migrated_pool().await;
    let (a, b) = (calendar(&pool, "A").await, calendar(&pool, "B").await);
    replace_external_events(&pool, a, &[ext(a, 1, "mine")])
        .await
        .unwrap();
    assert!(replace_external_events(&pool, a, &[ext(b, 1, "theirs")])
        .await
        .is_err());
    assert!(replace_external_events(&pool, 99, &[]).await.is_err());
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM external_events")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 1, "a refused replace leaves the old rows");
}

#[tokio::test]
async fn link_calendars_returns_only_imported_links() {
    let pool = migrated_pool().await;
    let imported_link = calendar(&pool, "Timetable").await;
    sqlx::query("INSERT INTO external_calendars (source, name, color, role) VALUES ('link', 'Paused', 'slate', 'off')")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO external_calendars (source, external_id, name, color, role) VALUES ('mac', 'EK-1', 'Personal', 'green', 'import')")
        .execute(&pool)
        .await
        .unwrap();
    let list = link_calendars(&pool).await.unwrap();
    assert_eq!(
        list,
        vec![ExternalCalendarRef {
            id: imported_link,
            name: "Timetable".into(),
        }]
    );
}

#[tokio::test]
async fn export_mapping_writes_land_together_or_not_at_all() {
    let pool = migrated_pool().await;
    sqlx::query(
        "INSERT INTO external_calendars (id, source, external_id, name, color, role)
         VALUES (1, 'mac', 'cal', 'Oculus', 'indigo', 'export')",
    )
    .execute(&pool)
    .await
    .unwrap();
    let row = |id: &str, ext: &str| CalendarExport {
        oculus_id: id.into(),
        external_id: ext.into(),
        fingerprint: format!("fp-{id}"),
        remote_modified_at: None,
    };
    let ids = |pool: SqlitePool| async move {
        sqlx::query("SELECT oculus_id, external_id FROM calendar_exports ORDER BY oculus_id")
            .fetch_all(&pool)
            .await
            .unwrap()
            .into_iter()
            .map(|r| (r.get::<String, _>(0), r.get::<String, _>(1)))
            .collect::<Vec<_>>()
    };
    write_calendar_exports(&pool, 1, &[row("a", "item-a"), row("b", "")], &[])
        .await
        .unwrap();
    write_calendar_exports(&pool, 1, &[row("b", "item-b")], &["a".into()])
        .await
        .unwrap();
    assert_eq!(ids(pool.clone()).await, [("b".into(), "item-b".into())]);
    assert!(
        write_calendar_exports(&pool, 2, &[row("c", "item-c")], &["b".into()])
            .await
            .is_err()
    );
    assert_eq!(ids(pool.clone()).await, [("b".into(), "item-b".into())]);
}

fn class(id: &str) -> crate::sources::calendar::CalendarEvent {
    crate::sources::calendar::CalendarEvent {
        id: id.into(),
        kind: "class".into(),
        title: format!("Class {id}"),
        start_at: "2026-03-02T23:00:00Z".into(),
        end_at: Some("2026-03-03T00:00:00Z".into()),
        all_day: false,
        location: None,
        url: None,
        description: None,
    }
}

async fn calendar_ids(pool: &SqlitePool, subject: i64) -> Vec<String> {
    sqlx::query_scalar("SELECT id FROM calendar_events WHERE subject_id = ?1 ORDER BY id")
        .bind(subject)
        .fetch_all(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_subjects_calendar_is_replaced_whole_or_not_at_all() {
    let pool = migrated_pool().await;
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'A', 'A'), (2, 'B', 'B')")
        .execute(&pool)
        .await
        .unwrap();
    replace_calendar_events(&pool, 1, &[class("event_1"), class("event_2")])
        .await
        .unwrap();
    replace_calendar_events(&pool, 2, &[class("event_9")])
        .await
        .unwrap();
    replace_calendar_events(&pool, 1, &[class("event_2"), class("event_3")])
        .await
        .unwrap();
    assert_eq!(calendar_ids(&pool, 1).await, ["event_2", "event_3"]);
    assert_eq!(calendar_ids(&pool, 2).await, ["event_9"]);

    // An insert that fails part-way leaves the calendar as it was.
    sqlx::query(
        "CREATE TRIGGER refuse BEFORE INSERT ON calendar_events WHEN NEW.id = 'event_bad'
         BEGIN SELECT RAISE(ABORT, 'refused'); END",
    )
    .execute(&pool)
    .await
    .unwrap();
    let failed = replace_calendar_events(&pool, 1, &[class("event_4"), class("event_bad")]).await;
    assert!(failed.is_err());
    assert_eq!(calendar_ids(&pool, 1).await, ["event_2", "event_3"]);
}

fn file_event(
    subject_id: i64,
    path: &str,
    action: &'static str,
    size_bytes: u64,
) -> crate::sync::FileEvent {
    crate::sync::FileEvent {
        subject_id,
        code: "SUBJ".into(),
        relative_path: path.into(),
        size_bytes,
        category: "file".into(),
        canvas_id: Some(10),
        source_url: None,
        source_dates: Default::default(),
        action,
    }
}

#[tokio::test]
async fn upsert_files_batch_handles_new_updated_unchanged_removed_and_sync_run_files() {
    let pool = migrated_pool().await;
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'SUBJ', 'Subject')")
        .execute(&pool)
        .await
        .unwrap();
    let run_id = start_run(&pool, &["SUBJ".into()]).await.unwrap();

    // Seed two files, one PDF with existing pages + parse/embed statuses, one to remove.
    let pdf = "courses/SUBJ/Course/Files/slides.pdf";
    let gone = "courses/SUBJ/Course/Lessons/1/old.txt";
    let kept = "courses/SUBJ/Course/Pages/intro.md";
    upsert_files_batch(
        &pool,
        Some(run_id),
        &[
            file_event(1, pdf, "new", 100),
            file_event(1, gone, "new", 50),
            file_event(1, kept, "new", 80),
        ],
    )
    .await
    .unwrap();
    let pdf_id = file_id(&pool, 1, pdf).await.unwrap().unwrap();
    let gone_id = file_id(&pool, 1, gone).await.unwrap().unwrap();
    upsert_pages(
        &pool,
        pdf_id,
        &[crate::parse::ParsePage {
            page_no: 1,
            markdown: "stale text".into(),
            blocks: Vec::new(),
        }],
    )
    .await
    .unwrap();
    sqlx::query("UPDATE files SET parse_status = 'quality', embed_status = 'done' WHERE id = ?1")
        .bind(pdf_id)
        .execute(&pool)
        .await
        .unwrap();

    // Second batch: update the PDF (resets pages & statuses), keep intro unchanged, remove old.txt.
    let removed = upsert_files_batch(
        &pool,
        Some(run_id),
        &[
            file_event(1, pdf, "updated", 200),
            file_event(1, kept, "unchanged", 80),
            file_event(1, gone, "removed", 0),
        ],
    )
    .await
    .unwrap();

    assert_eq!(removed, vec![(gone.to_string(), gone_id)]);
    assert_eq!(file_id(&pool, 1, gone).await.unwrap(), None);
    assert_eq!(page_count(&pool, pdf_id).await.unwrap(), 0);
    let statuses: (Option<String>, Option<String>, i64) =
        sqlx::query_as("SELECT parse_status, embed_status, size_bytes FROM files WHERE id = ?1")
            .bind(pdf_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(statuses, (None, None, 200));

    let run_rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sync_run_files WHERE run_id = ?1")
        .bind(run_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    // 3 from batch 1 + 2 non-removed from batch 2.
    assert_eq!(run_rows, 5);
}

#[tokio::test]
async fn upsert_files_batch_beats_unbatched_autocommits_on_disk() {
    use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode};
    use std::time::Instant;

    let scratch = crate::test_support::Scratch::new("batch-bench");
    let open_wal = |name: &str| {
        let path = scratch.join(name);
        async move {
            let opts = SqliteConnectOptions::new()
                .filename(&path)
                .create_if_missing(true)
                .journal_mode(SqliteJournalMode::Wal);
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(opts)
                .await
                .unwrap();
            for migration in crate::db::migrations::all() {
                sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
            }
            sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'SUBJ', 'Subject')")
                .execute(&pool)
                .await
                .unwrap();
            pool
        }
    };

    const COUNT: usize = 1_288;
    let events: Vec<crate::sync::FileEvent> = (0..COUNT)
        .map(|i| {
            file_event(
                1,
                &format!("courses/SUBJ/Course/Files/f-{i:04}.pdf"),
                "new",
                1024,
            )
        })
        .collect();

    let single_pool = open_wal("single.db").await;
    let single_run = start_run(&single_pool, &["SUBJ".into()]).await.unwrap();
    let t0 = Instant::now();
    for f in &events {
        let row = FileRow {
            subject_id: f.subject_id,
            relative_path: &f.relative_path,
            size_bytes: f.size_bytes,
            category: &f.category,
            canvas_id: f.canvas_id,
            source_url: None,
            source_created_at: None,
            source_updated_at: None,
            changed: true,
        };
        upsert_file(&single_pool, &row).await.unwrap();
        sqlx::query(
            "INSERT INTO sync_run_files (run_id, subject_id, relative_path, action, size_bytes)
             VALUES (?1, ?2, ?3, ?4, ?5)",
        )
        .bind(single_run)
        .bind(f.subject_id)
        .bind(&f.relative_path)
        .bind(f.action)
        .bind(f.size_bytes as i64)
        .execute(&single_pool)
        .await
        .unwrap();
    }
    let unbatched = t0.elapsed();

    let batch_pool = open_wal("batch.db").await;
    let batch_run = start_run(&batch_pool, &["SUBJ".into()]).await.unwrap();
    let t1 = Instant::now();
    for chunk in events.chunks(crate::sync::scrape::db_batch::BATCH_MAX_FILES) {
        upsert_files_batch(&batch_pool, Some(batch_run), chunk)
            .await
            .unwrap();
    }
    let batched = t1.elapsed();

    let single_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM files")
        .fetch_one(&single_pool)
        .await
        .unwrap();
    let batch_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM files")
        .fetch_one(&batch_pool)
        .await
        .unwrap();
    assert_eq!(single_count, COUNT as i64);
    assert_eq!(batch_count, COUNT as i64);
    println!(
        "[bench] 1,288 files WAL SQLite: unbatched={:.1}ms, batched(32)={:.1}ms ({:.1}x faster)",
        unbatched.as_secs_f64() * 1000.0,
        batched.as_secs_f64() * 1000.0,
        unbatched.as_secs_f64() / batched.as_secs_f64().max(0.0001)
    );
    assert!(
        batched < unbatched,
        "batched ({batched:?}) should beat unbatched ({unbatched:?})"
    );
}

#[tokio::test]
async fn each_sync_records_whether_echo360_turns_a_lectures_download_off() {
    let pool = migrated_pool().await;
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'SUBJ', 'S')")
        .execute(&pool)
        .await
        .unwrap();
    let restricted = |on: bool| crate::sources::echo360::Lecture {
        restrict_download: on,
        ..synced("locked", None)
    };
    upsert_lectures(&pool, 1, &[restricted(true), synced("open", None)])
        .await
        .unwrap();
    assert!(lecture_restricts_download(&pool, "locked").await.unwrap());
    assert!(!lecture_restricts_download(&pool, "open").await.unwrap());
    assert!(!lecture_restricts_download(&pool, "never-synced")
        .await
        .unwrap());

    // A lecturer who turns download back on is followed on the next sync.
    upsert_lectures(&pool, 1, &[restricted(false)])
        .await
        .unwrap();
    assert!(!lecture_restricts_download(&pool, "locked").await.unwrap());
}
