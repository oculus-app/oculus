use sqlx::{Row, SqlitePool};

#[derive(Debug)]
pub struct LectureRow {
    /// Echo360's media id; the CLI's handle.
    pub id: String,
    pub title: String,
    pub date: String,
    pub duration_seconds: i64,
    pub has_video: bool,
    pub has_transcript: bool,
    /// Its recording folder, data-dir-relative, once anything of it was
    /// written (`recording_folder`).
    pub folder: Option<String>,
}

/// Store a sync's lectures. A lecture with no file downloaded takes the
/// stated intro as its `intro_secs`, which a whole download will have; one
/// with a file keeps its own (`intro_needing_probe`). An intro that could not
/// be read leaves the known one standing. A changed `intro_secs` moves the
/// lecture's file-timeline rows with it ([`set_intro_secs`]).
pub async fn upsert_lectures(
    pool: &SqlitePool,
    subject_id: i64,
    lectures: &[crate::sources::echo360::Lecture],
) -> Result<(), String> {
    for l in lectures {
        let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
        let before = intro_secs_of(&mut tx, &l.id).await?;
        sqlx::query(
            r#"INSERT INTO lectures
                 (id, lesson_id, subject_id, title, date, duration_seconds, has_source2,
                  capture_secs, echo_intro_secs, intro_secs, restrict_download, synced_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?10, datetime('now'))
               ON CONFLICT(id) DO UPDATE SET
                 title            = excluded.title,
                 restrict_download = excluded.restrict_download,
                 date             = excluded.date,
                 duration_seconds = excluded.duration_seconds,
                 has_source2      = excluded.has_source2,
                 capture_secs     = COALESCE(excluded.capture_secs, lectures.capture_secs),
                 echo_intro_secs  = COALESCE(excluded.echo_intro_secs, lectures.echo_intro_secs),
                 intro_secs       = CASE
                   WHEN lectures.video_path IS NULL AND lectures.video2_path IS NULL
                   THEN COALESCE(excluded.echo_intro_secs, lectures.intro_secs)
                   ELSE lectures.intro_secs END,
                 synced_at        = datetime('now')"#,
        )
        .bind(&l.id)
        .bind(&l.lesson_id)
        .bind(subject_id)
        .bind(&l.title)
        .bind(&l.date)
        .bind(l.duration_seconds)
        .bind(l.has_second_source as i64)
        .bind(l.capture_secs)
        .bind(l.echo_intro_secs)
        .bind(l.restrict_download as i64)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
        if let Some(after) = intro_secs_of(&mut tx, &l.id).await? {
            shift_file_timeline(&mut tx, &l.id, before, after).await?;
        }
        tx.commit().await.map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// A lecture's `intro_secs`, None when NULL or no such lecture.
async fn intro_secs_of(conn: &mut sqlx::SqliteConnection, id: &str) -> Result<Option<f64>, String> {
    sqlx::query_scalar::<_, Option<f64>>("SELECT intro_secs FROM lectures WHERE id = ?1")
        .bind(id)
        .fetch_optional(conn)
        .await
        .map(Option::flatten)
        .map_err(|e| e.to_string())
}

/// Move a lecture's chapter starts, span stretches, found end and saved position, which are
/// stored on its file's timeline, by the change of intro from `from` to `to`
/// (`timeline::file_shift`), so their lecture times stand. Never below 0; a
/// lecture not started (position 0) stays at 0.
async fn shift_file_timeline(
    conn: &mut sqlx::SqliteConnection,
    id: &str,
    from: Option<f64>,
    to: f64,
) -> Result<(), String> {
    let shift = crate::sources::echo360::timeline::file_shift(from, to);
    if shift == 0 {
        return Ok(());
    }
    sqlx::query(
        "UPDATE lecture_chapters SET start_seconds = MAX(0, start_seconds + ?1)
          WHERE lecture_id = ?2",
    )
    .bind(shift)
    .bind(id)
    .execute(&mut *conn)
    .await
    .map_err(|e| e.to_string())?;
    sqlx::query(
        "UPDATE lecture_spans SET start_seconds = MAX(0, start_seconds + ?1),
                                  end_seconds   = MAX(0, end_seconds + ?1)
          WHERE lecture_id = ?2",
    )
    .bind(shift)
    .bind(id)
    .execute(&mut *conn)
    .await
    .map_err(|e| e.to_string())?;
    sqlx::query(
        "UPDATE lectures SET content_end_seconds = MAX(0, content_end_seconds + ?1)
          WHERE id = ?2 AND content_end_seconds IS NOT NULL",
    )
    .bind(shift)
    .bind(id)
    .execute(&mut *conn)
    .await
    .map_err(|e| e.to_string())?;
    sqlx::query(
        "UPDATE lectures SET progress_seconds = MAX(0, progress_seconds + ?1)
          WHERE id = ?2 AND progress_seconds > 0",
    )
    .bind(shift)
    .bind(id)
    .execute(&mut *conn)
    .await
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// A downloaded lecture whose `intro_secs` is not known yet.
#[derive(Debug, PartialEq)]
pub struct UnmeasuredIntro {
    pub id: String,
    pub folder: String,
    pub capture_secs: f64,
}

/// A subject's downloaded lectures with no `intro_secs`, which only a probe
/// of the file on disk can give (`echo360::store::measure_downloads`).
pub async fn intro_needing_probe(
    pool: &SqlitePool,
    subject_id: i64,
) -> Result<Vec<UnmeasuredIntro>, String> {
    let rows = sqlx::query(
        "SELECT id, folder_rel, capture_secs FROM lectures
          WHERE subject_id = ?1 AND intro_secs IS NULL
            AND folder_rel IS NOT NULL AND capture_secs IS NOT NULL
            AND (video_path IS NOT NULL OR video2_path IS NOT NULL)",
    )
    .bind(subject_id)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(rows
        .iter()
        .map(|r| UnmeasuredIntro {
            id: r.get("id"),
            folder: r.get("folder_rel"),
            capture_secs: r.get("capture_secs"),
        })
        .collect())
}

/// Whether the last sync found Echo360 turning this lecture's download off;
/// false for a lecture never synced.
pub async fn lecture_restricts_download(pool: &SqlitePool, id: &str) -> Result<bool, String> {
    sqlx::query_scalar::<_, i64>("SELECT restrict_download FROM lectures WHERE id = ?1")
        .bind(id)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())
        .map(|row| row.unwrap_or(0) != 0)
}

/// A lecture's capture length and stated intro, which a new download's
/// `intro_secs` is worked out from.
pub async fn intro_facts(
    pool: &SqlitePool,
    id: &str,
) -> Result<(Option<f64>, Option<f64>), String> {
    sqlx::query_as("SELECT capture_secs, echo_intro_secs FROM lectures WHERE id = ?1")
        .bind(id)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())
        .map(|row| row.unwrap_or((None, None)))
}

/// Record the intro in a lecture's file on disk. A download that replaces a
/// file with a different intro (an old keyframe-cut file downloaded again
/// whole) moves the chapter starts and found end in the same write, so they
/// still name the same moments; a first measurement of the same file moves
/// nothing.
pub async fn set_intro_secs(pool: &SqlitePool, id: &str, secs: f64) -> Result<(), String> {
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let before = intro_secs_of(&mut tx, id).await?;
    sqlx::query("UPDATE lectures SET intro_secs = ?1 WHERE id = ?2")
        .bind(secs)
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    shift_file_timeline(&mut tx, id, before, secs).await?;
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(())
}

/// A lecture's transcript on record, with the intro facts its timeline needs
/// (`echo360::timeline`).
#[derive(Debug, PartialEq)]
pub struct TranscriptOnRecord {
    pub id: String,
    pub path: String,
    pub intro_secs: Option<f64>,
    pub echo_intro_secs: Option<f64>,
}

pub async fn transcripts_on_record(pool: &SqlitePool) -> Result<Vec<TranscriptOnRecord>, String> {
    let rows = sqlx::query(
        "SELECT id, transcript_path, intro_secs, echo_intro_secs FROM lectures
          WHERE transcript_path IS NOT NULL",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(rows
        .iter()
        .map(|r| TranscriptOnRecord {
            id: r.get("id"),
            path: r.get("transcript_path"),
            intro_secs: r.get("intro_secs"),
            echo_intro_secs: r.get("echo_intro_secs"),
        })
        .collect())
}

/// A lecture's `intro_secs`, for readers that move its transcript onto the
/// file's timeline. A database without the column (the CLI runs against
/// unmigrated ones) has converted no transcript, so it reads as `None`.
pub async fn lecture_intro_secs(pool: &SqlitePool, id: &str) -> Result<Option<f64>, String> {
    match sqlx::query_scalar::<_, Option<f64>>("SELECT intro_secs FROM lectures WHERE id = ?1")
        .bind(id)
        .fetch_optional(pool)
        .await
    {
        Ok(secs) => Ok(secs.flatten()),
        Err(e) if e.to_string().contains("no such column") => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// A lecture's recording folder, data-dir-relative
/// (`courses/<code>/Course/Recordings/<date>-<slug>`). Chosen from the row's
/// date and title the first time it is asked for and stored on the row, so
/// a later title change never moves it: `layout::new_recording_rel` names
/// it, stepping past a name another lecture's row or a folder on disk holds.
pub async fn recording_folder(
    pool: &SqlitePool,
    data_dir: &std::path::Path,
    id: &str,
) -> Result<String, String> {
    let row = sqlx::query(
        "SELECT l.folder_rel, l.title, l.date, s.code
           FROM lectures l LEFT JOIN subjects s ON s.id = l.subject_id
          WHERE l.id = ?1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?
    .ok_or_else(|| format!("no lecture {id}"))?;
    if let Some(folder) = row.get::<Option<String>, _>("folder_rel") {
        return Ok(folder);
    }
    let code: String = row
        .get::<Option<String>, _>("code")
        .ok_or_else(|| format!("lecture {id} has no subject"))?;
    let title: String = row.get("title");
    let date: String = row.get("date");
    let taken: Vec<String> =
        sqlx::query_scalar("SELECT lower(folder_rel) FROM lectures WHERE folder_rel IS NOT NULL")
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;
    let rel = crate::library::layout::new_recording_rel(&code, &date, &title, |rel| {
        taken.contains(&rel.to_lowercase()) || data_dir.join(rel).exists()
    });
    // Only an unset row takes it, so a concurrent first call keeps its own
    // choice; the unique index refuses a name another row took meanwhile.
    sqlx::query("UPDATE lectures SET folder_rel = ?1 WHERE id = ?2 AND folder_rel IS NULL")
        .bind(&rel)
        .bind(id)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    sqlx::query_scalar::<_, Option<String>>("SELECT folder_rel FROM lectures WHERE id = ?1")
        .bind(id)
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("lecture {id} has no folder"))
}

/// `recording_folder` on disk.
pub async fn recording_dir(
    pool: &SqlitePool,
    data_dir: &std::path::Path,
    id: &str,
) -> Result<std::path::PathBuf, String> {
    let rel = recording_folder(pool, data_dir, id).await?;
    crate::library::layout::recording_dir(data_dir, &rel)
}

/// The recording folder already chosen for a lecture, if any; for readers
/// that must not choose one (deleting a download).
pub async fn recorded_folder(pool: &SqlitePool, id: &str) -> Result<Option<String>, String> {
    sqlx::query_scalar::<_, Option<String>>("SELECT folder_rel FROM lectures WHERE id = ?1")
        .bind(id)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())
        .map(Option::flatten)
}

/// Record where a downloaded artifact landed.
pub async fn set_lecture_path(
    pool: &SqlitePool,
    id: &str,
    column: &str,
    path: &str,
) -> Result<(), String> {
    // `column` is never user input — it is one of two literals below.
    let sql = match column {
        "video_path" => "UPDATE lectures SET video_path = ?1 WHERE id = ?2",
        "video2_path" => "UPDATE lectures SET video2_path = ?1 WHERE id = ?2",
        "transcript_path" => "UPDATE lectures SET transcript_path = ?1 WHERE id = ?2",
        other => return Err(format!("unknown lecture column {other}")),
    };
    sqlx::query(sql)
        .bind(path)
        .bind(id)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// The chaptering job's own three columns on `lectures`, written together.
///
/// Separate from [`set_lecture_path`] because these must clear to NULL.
/// `status` NULL means never chaptered; only a terminal status stamps
/// `chaptered_at`; `error` is cleared by any write that does not carry one.
pub async fn set_chapter_status(
    pool: &SqlitePool,
    lecture_id: &str,
    status: Option<&str>,
    error: Option<&str>,
) -> Result<(), String> {
    let terminal = matches!(status, Some("ready") | Some("error"));
    sqlx::query(
        "UPDATE lectures
            SET chapter_status = ?1,
                chapter_error  = ?2,
                chaptered_at   = CASE WHEN ?3 THEN datetime('now') ELSE NULL END
          WHERE id = ?4",
    )
    .bind(status)
    .bind(error)
    .bind(i64::from(terminal))
    .bind(lecture_id)
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// One named span of a recording. It ends where the next begins (the last at
/// the lecture's duration), so no end is stored.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Chapter {
    pub start_seconds: u32,
    pub title: String,
    pub summary: String,
}

/// Replace a lecture's chapters, and mark it chaptered.
///
/// One transaction, over a set `chapters::validate` already passed: a missing
/// chapter silently stretches the one before it, and a failed regenerate must
/// leave the old set standing.
pub async fn save_chapters(
    pool: &SqlitePool,
    lecture_id: &str,
    chapters: &[Chapter],
) -> Result<(), String> {
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    sqlx::query("DELETE FROM lecture_chapters WHERE lecture_id = ?1")
        .bind(lecture_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    for (idx, chapter) in chapters.iter().enumerate() {
        sqlx::query(
            "INSERT INTO lecture_chapters (lecture_id, idx, start_seconds, title, summary)
             VALUES (?1, ?2, ?3, ?4, ?5)",
        )
        .bind(lecture_id)
        .bind(idx as i64)
        .bind(i64::from(chapter.start_seconds))
        .bind(&chapter.title)
        .bind(&chapter.summary)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    }
    sqlx::query(
        "UPDATE lectures
            SET chapter_status = 'ready', chapter_error = NULL, chaptered_at = datetime('now')
          WHERE id = ?1",
    )
    .bind(lecture_id)
    .execute(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(())
}

/// A lecture's chapters in play order. Empty when it has never been chaptered.
pub async fn chapters(pool: &SqlitePool, lecture_id: &str) -> Result<Vec<Chapter>, String> {
    let rows = sqlx::query(
        "SELECT start_seconds, title, summary FROM lecture_chapters
          WHERE lecture_id = ?1 ORDER BY idx",
    )
    .bind(lecture_id)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(rows
        .iter()
        .map(|r| Chapter {
            start_seconds: r.get::<i64, _>("start_seconds").max(0) as u32,
            title: r.get("title"),
            summary: r.get("summary"),
        })
        .collect())
}

pub async fn lectures(pool: &SqlitePool, subject_id: i64) -> Result<Vec<LectureRow>, String> {
    let rows = sqlx::query(
        "SELECT id, title, date, duration_seconds, video_path, transcript_path, folder_rel
         FROM lectures WHERE subject_id = ?1 ORDER BY date ASC",
    )
    .bind(subject_id)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(rows
        .iter()
        .map(|r| LectureRow {
            id: r.get("id"),
            title: r.get("title"),
            date: r.get("date"),
            duration_seconds: r.get("duration_seconds"),
            has_video: r.get::<Option<String>, _>("video_path").is_some(),
            has_transcript: r.get::<Option<String>, _>("transcript_path").is_some(),
            folder: r.get("folder_rel"),
        })
        .collect())
}
