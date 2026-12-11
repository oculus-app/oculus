use super::*;

#[test]
fn a_loud_run_is_one_change_and_a_change_within_8_s_joins_the_span_before() {
    // 100-101 is one dissolve; 145 comes 5 s after 140, so it joins 140's span.
    let diffs = [
        (0, 40.0),
        (50, 1.0),
        (100, 30.0),
        (101, 25.0),
        (140, 20.0),
        (145, 20.0),
        (300, 9.0),
    ];
    assert_eq!(slide_starts(&diffs, 600), vec![0, 100, 140, 300]);
}

#[test]
fn quiet_seconds_and_seconds_past_the_end_start_nothing() {
    let diffs = [(30, 5.9), (90, 6.0), (700, 50.0)];
    assert_eq!(slide_starts(&diffs, 600), vec![0, 90]);
}

#[test]
fn pauses_cut_only_once_a_span_has_run_a_minute() {
    // (cue start, silence before it)
    let gaps = [(20, 3.0), (70, 1.0), (75, 2.5), (100, 4.0), (200, 2.0)];
    assert_eq!(pause_starts(&gaps, 600), vec![0, 75, 200]);
}

#[test]
fn each_span_runs_to_the_next_start_and_the_last_to_the_end() {
    assert_eq!(
        spans(&[0, 100, 140], 600),
        vec![
            Span { start: 0, end: 100 },
            Span {
                start: 100,
                end: 140
            },
            Span {
                start: 140,
                end: 600
            },
        ]
    );
    assert_eq!(spans(&[0], 0), vec![Span { start: 0, end: 0 }]);
}

mod background {
    use std::path::{Path, PathBuf};

    use sqlx::SqlitePool;

    use super::super::auto::{cut_one, queue_uncut, uncut, CutQueue, Done, Push};
    use crate::db::store::{
        clear_span_error, reconcile_span_status, save_spans, set_span_status, NewSpan,
    };
    use crate::test_support::Scratch;

    #[test]
    fn a_lecture_is_queued_once_and_the_queue_runs_in_download_order() {
        let queue = CutQueue::new();
        assert_eq!(queue.push("a"), Push::Start);
        assert_eq!(queue.push("a"), Push::Already);
        assert_eq!(queue.push("b"), Push::Queued);
        assert_eq!(queue.push("b"), Push::Already);
        let mut ran = Vec::new();
        queue.drain("a".into(), |id| {
            ran.push(id.to_string());
            // Downloaded while the first cut runs.
            if id == "a" {
                assert_eq!(queue.push("c"), Push::Queued);
            }
        });
        assert_eq!(ran, ["a", "b", "c"]);
        // Idle again: the next download starts a worker.
        assert_eq!(queue.push("a"), Push::Start);
        assert_eq!(queue.push("b"), Push::Queued);
        assert_eq!(queue.len(), 2);
    }

    fn rt() -> tokio::runtime::Runtime {
        tokio::runtime::Runtime::new().unwrap()
    }

    /// One synced lecture, `l`, in subject `SUBJ`.
    fn library(rt: &tokio::runtime::Runtime) -> SqlitePool {
        rt.block_on(async {
            let pool = sqlx::sqlite::SqlitePoolOptions::new()
                .max_connections(1)
                .connect("sqlite::memory:")
                .await
                .unwrap();
            for migration in crate::db::migrations::all() {
                sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
            }
            sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'SUBJ', 'S')")
                .execute(&pool)
                .await
                .unwrap();
            let lecture = crate::sources::echo360::Lecture {
                id: "l".into(),
                lesson_id: "lesson-l".into(),
                title: "Lecture".into(),
                date: "2026-07-27T11:05:00.000".into(),
                duration_seconds: 600,
                capture_secs: Some(600.0),
                echo_intro_secs: None,
                has_second_source: true,
                restrict_download: false,
            };
            crate::db::store::upsert_lectures(&pool, 1, &[lecture])
                .await
                .unwrap();
            pool
        })
    }

    /// Write a stream's file into the recording folder and record it as the
    /// download command does.
    fn download(rt: &tokio::runtime::Runtime, pool: &SqlitePool, data: &Path, source: u8) {
        download_of(rt, pool, data, "l", source);
    }

    fn download_of(
        rt: &tokio::runtime::Runtime,
        pool: &SqlitePool,
        data: &Path,
        id: &str,
        source: u8,
    ) -> PathBuf {
        rt.block_on(async {
            let dir = crate::db::store::recording_dir(pool, data, id)
                .await
                .unwrap();
            let file = crate::sources::echo360::source_path(&dir, source);
            crate::test_support::write_creating(&file, "not a video");
            crate::lectures::commands::record_download(
                pool,
                id,
                source,
                &file.to_string_lossy(),
                None,
            )
            .await
            .unwrap();
            file
        })
    }

    /// More synced lectures beside `l`, a day apart in the order given.
    fn more_lectures(rt: &tokio::runtime::Runtime, pool: &SqlitePool, ids: &[&str]) {
        let lectures: Vec<_> = ids
            .iter()
            .enumerate()
            .map(|(i, id)| crate::sources::echo360::Lecture {
                id: (*id).into(),
                lesson_id: format!("lesson-{id}"),
                title: format!("Lecture {id}"),
                date: format!("2026-08-{:02}T11:05:00.000", i + 1),
                duration_seconds: 600,
                capture_secs: Some(600.0),
                echo_intro_secs: None,
                has_second_source: false,
                restrict_download: false,
            })
            .collect();
        rt.block_on(crate::db::store::upsert_lectures(pool, 1, &lectures))
            .unwrap();
    }

    fn status(rt: &tokio::runtime::Runtime, pool: &SqlitePool) -> (Option<String>, Option<String>) {
        rt.block_on(
            sqlx::query_as("SELECT span_status, span_error FROM lectures WHERE id = 'l'")
                .fetch_one(pool),
        )
        .unwrap()
    }

    /// An ffmpeg that cannot start, so a cut that gets as far as decoding fails.
    fn no_ffmpeg(data: &Path) -> PathBuf {
        data.join("no-ffmpeg")
    }

    #[test]
    fn a_finished_download_is_cut_and_a_failed_cut_is_recorded() {
        let rt = rt();
        let pool = library(&rt);
        let data = Scratch::new("spans-auto-fail");
        download(&rt, &pool, &data, 1);
        let done = cut_one(rt.handle(), &pool, &data, &no_ffmpeg(&data), "l");
        let Done::Failed(why) = done else {
            panic!("{done:?}");
        };
        let (state, error) = status(&rt, &pool);
        assert_eq!(state.as_deref(), Some("error"));
        assert_eq!(error.as_deref(), Some(why.as_str()));
    }

    #[test]
    fn a_lecture_without_its_slide_video_is_never_cut() {
        let rt = rt();
        let pool = library(&rt);
        let data = Scratch::new("spans-auto-novideo");
        let ffmpeg = no_ffmpeg(&data);
        assert_eq!(
            cut_one(rt.handle(), &pool, &data, &ffmpeg, "l"),
            Done::NoVideo
        );
        // The camera alone is not enough: the cut reads source 1.
        download(&rt, &pool, &data, 2);
        assert_eq!(
            cut_one(rt.handle(), &pool, &data, &ffmpeg, "l"),
            Done::NoVideo
        );
        assert_eq!(status(&rt, &pool), (None, None));
    }

    #[test]
    fn a_lecture_already_cut_is_skipped_and_a_save_clears_an_old_failure() {
        let rt = rt();
        let pool = library(&rt);
        let data = Scratch::new("spans-auto-cut");
        download(&rt, &pool, &data, 1);
        rt.block_on(async {
            set_span_status(&pool, "l", "error", Some("old"))
                .await
                .unwrap();
            let span = NewSpan {
                start: 0,
                end: 600,
                cut: "pause",
                frame: None,
            };
            save_spans(&pool, "l", &[span]).await.unwrap();
        });
        assert_eq!(status(&rt, &pool), (Some("ready".into()), None));
        let done = cut_one(rt.handle(), &pool, &data, &no_ffmpeg(&data), "l");
        assert_eq!(done, Done::AlreadyCut);
        assert_eq!(status(&rt, &pool).0.as_deref(), Some("ready"));
    }

    #[test]
    fn a_cut_killed_with_the_app_is_cleared_at_startup() {
        let rt = rt();
        let pool = library(&rt);
        rt.block_on(set_span_status(&pool, "l", "running", None))
            .unwrap();
        assert_eq!(rt.block_on(reconcile_span_status(&pool)).unwrap(), 1);
        assert_eq!(status(&rt, &pool), (None, None));
    }

    /// One lecture of each kind: only `uncut` and `older` are on the list, in
    /// date order (`l`, with nothing downloaded, is not).
    fn older_library(rt: &tokio::runtime::Runtime, data: &Path) -> SqlitePool {
        let pool = library(rt);
        more_lectures(
            rt,
            &pool,
            &["older", "uncut", "cut", "failed", "gone", "camera"],
        );
        for id in ["older", "uncut", "cut", "failed", "gone"] {
            download_of(rt, &pool, data, id, 1);
        }
        download_of(rt, &pool, data, "camera", 2);
        let gone = rt
            .block_on(crate::db::store::recording_dir(&pool, data, "gone"))
            .unwrap();
        std::fs::remove_file(crate::sources::echo360::source_path(&gone, 1)).unwrap();
        rt.block_on(async {
            let span = NewSpan {
                start: 0,
                end: 600,
                cut: "pause",
                frame: None,
            };
            save_spans(&pool, "cut", &[span]).await.unwrap();
            set_span_status(&pool, "failed", "error", Some("ffmpeg died"))
                .await
                .unwrap();
        });
        pool
    }

    #[test]
    fn settings_lists_downloaded_lectures_never_cut_and_leaves_out_the_rest() {
        let rt = rt();
        let data = Scratch::new("spans-auto-uncut");
        let pool = older_library(&rt, &data);
        // Cut, failed, deleted from disk, and camera only are all left out.
        assert_eq!(rt.block_on(uncut(&pool)).unwrap(), ["older", "uncut"]);
        // A cut the app was killed in is cleared at startup and listed again.
        rt.block_on(set_span_status(&pool, "older", "running", None))
            .unwrap();
        assert_eq!(rt.block_on(uncut(&pool)).unwrap(), ["uncut"]);
        rt.block_on(reconcile_span_status(&pool)).unwrap();
        assert_eq!(rt.block_on(uncut(&pool)).unwrap(), ["older", "uncut"]);
    }

    #[test]
    fn the_settings_button_queues_every_uncut_lecture_once() {
        let rt = rt();
        let data = Scratch::new("spans-auto-queue");
        let pool = older_library(&rt, &data);
        let queue = CutQueue::new();
        let mut pushed = Vec::new();
        let n = rt
            .block_on(queue_uncut(&pool, |id| {
                pushed.push((id.to_string(), queue.push(id)))
            }))
            .unwrap();
        assert_eq!(n, 2);
        assert_eq!(
            pushed,
            [
                ("older".into(), Push::Start),
                ("uncut".into(), Push::Queued)
            ]
        );
        // A second press while they wait adds nothing to the queue.
        let again = rt
            .block_on(queue_uncut(&pool, |id| {
                assert_eq!(queue.push(id), Push::Already)
            }))
            .unwrap();
        assert_eq!(again, 2);
        assert_eq!(queue.len(), 2);
    }

    #[test]
    fn a_retry_clears_only_a_failed_cut() {
        let rt = rt();
        let data = Scratch::new("spans-auto-retry");
        let pool = older_library(&rt, &data);
        rt.block_on(async {
            clear_span_error(&pool, "failed").await.unwrap();
            clear_span_error(&pool, "cut").await.unwrap();
        });
        let state = |id: &str| -> (Option<String>, Option<String>) {
            rt.block_on(
                sqlx::query_as("SELECT span_status, span_error FROM lectures WHERE id = ?1")
                    .bind(id)
                    .fetch_one(&pool),
            )
            .unwrap()
        };
        assert_eq!(state("failed"), (None, None));
        assert_eq!(state("cut").0.as_deref(), Some("ready"));
        // Cleared, it is on Settings' list again.
        assert_eq!(
            rt.block_on(uncut(&pool)).unwrap(),
            ["older", "uncut", "failed"]
        );
    }
}
