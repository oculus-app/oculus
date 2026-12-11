use std::collections::HashMap;

use sqlx::{Row, SqlitePool};

/// A subject's lecture that a synced one replaces: Echo360 re-issued the
/// recording under a new id and title at the same start.
#[derive(Debug, PartialEq)]
pub struct Superseded {
    pub old_id: String,
    pub new_id: String,
}

/// The files a lecture's row points at.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct LectureFiles {
    pub folder_rel: Option<String>,
    pub video_path: Option<String>,
    pub video2_path: Option<String>,
    pub transcript_path: Option<String>,
}

impl LectureFiles {
    pub fn has_video(&self) -> bool {
        self.video_path.is_some() || self.video2_path.is_some()
    }

    pub fn is_empty(&self) -> bool {
        self.folder_rel.is_none() && !self.has_video() && self.transcript_path.is_none()
    }
}

/// Pair each stored lecture the sync no longer lists with the one listed at
/// the same start (`date` holds the date and the start time). Only a 1:1
/// slot pairs: two listed lectures in a slot are two lecturers, and a stale
/// row beside them could belong to either, so it is left alone.
/// `listed` is the sync's `(id, date)` for the subject.
pub async fn superseded_lectures(
    pool: &SqlitePool,
    subject_id: i64,
    listed: &[(String, String)],
) -> Result<Vec<Superseded>, String> {
    let rows = sqlx::query("SELECT id, date FROM lectures WHERE subject_id = ?1")
        .bind(subject_id)
        .fetch_all(pool)
        .await
        .map_err(|e| e.to_string())?;
    let mut live: HashMap<&str, Vec<&str>> = HashMap::new();
    for (id, date) in listed {
        live.entry(date).or_default().push(id);
    }
    let mut stale: HashMap<String, Vec<String>> = HashMap::new();
    for r in &rows {
        let id: String = r.get("id");
        if !listed.iter().any(|(l, _)| *l == id) {
            stale.entry(r.get("date")).or_default().push(id);
        }
    }
    let mut pairs = Vec::new();
    for (date, olds) in stale {
        if let (Some(news), [old]) = (live.get(date.as_str()), olds.as_slice()) {
            if let [new] = news.as_slice() {
                pairs.push(Superseded {
                    old_id: old.clone(),
                    new_id: (*new).to_string(),
                });
            }
        }
    }
    pairs.sort_by(|a, b| a.old_id.cmp(&b.old_id));
    Ok(pairs)
}

pub async fn lecture_files(pool: &SqlitePool, id: &str) -> Result<LectureFiles, String> {
    let row = sqlx::query(
        "SELECT folder_rel, video_path, video2_path, transcript_path FROM lectures WHERE id = ?1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(row
        .map(|r| LectureFiles {
            folder_rel: r.get("folder_rel"),
            video_path: r.get("video_path"),
            video2_path: r.get("video2_path"),
            transcript_path: r.get("transcript_path"),
        })
        .unwrap_or_default())
}

/// Fold the superseded lecture `old` into `new` and delete it, in one
/// transaction. `adopt` is what `new` takes of `old`'s files where it has
/// none of its own.
///
/// - Played position and finished flag: the larger; last watched: the later.
/// - Chapters, their status and the found end: `new`'s own when it has any,
///   else `old`'s. The intro goes with a video `new` adopts.
/// - Chat threads, and a lecture's id written in saved chat text or a
///   revision note or artifact's source, are repointed at `new`.
pub async fn merge_lecture(
    pool: &SqlitePool,
    old: &str,
    new: &str,
    adopt: &LectureFiles,
) -> Result<(), String> {
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let e = |e: sqlx::Error| e.to_string();
    // The folder is unique: let go of it before `new` takes it.
    sqlx::query("UPDATE lectures SET folder_rel = NULL WHERE id = ?1")
        .bind(old)
        .execute(&mut *tx)
        .await
        .map_err(e)?;
    let adopts_video = adopt.has_video()
        && sqlx::query_scalar::<_, i64>(
            "SELECT video_path IS NULL AND video2_path IS NULL FROM lectures WHERE id = ?1",
        )
        .bind(new)
        .fetch_one(&mut *tx)
        .await
        .map_err(e)?
            != 0;
    let chapters_kept: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM lecture_chapters WHERE lecture_id = ?1")
            .bind(new)
            .fetch_one(&mut *tx)
            .await
            .map_err(e)?;
    if chapters_kept == 0 {
        sqlx::query("UPDATE lecture_chapters SET lecture_id = ?1 WHERE lecture_id = ?2")
            .bind(new)
            .bind(old)
            .execute(&mut *tx)
            .await
            .map_err(e)?;
    }
    sqlx::query("DELETE FROM lecture_chapters WHERE lecture_id = ?1")
        .bind(old)
        .execute(&mut *tx)
        .await
        .map_err(e)?;
    sqlx::query(
        r#"UPDATE lectures SET
             folder_rel      = COALESCE(lectures.folder_rel, ?3),
             video_path      = COALESCE(lectures.video_path, ?4),
             video2_path     = COALESCE(lectures.video2_path, ?5),
             transcript_path = COALESCE(lectures.transcript_path, ?6),
             intro_secs      = CASE WHEN ?7 THEN COALESCE(o.intro_secs, lectures.intro_secs)
                                    ELSE lectures.intro_secs END,
             progress_seconds = MAX(lectures.progress_seconds, o.progress_seconds),
             completed        = MAX(lectures.completed, o.completed),
             last_watched_at  = NULLIF(MAX(COALESCE(lectures.last_watched_at, ''),
                                           COALESCE(o.last_watched_at, '')), ''),
             chapter_status  = CASE WHEN lectures.chapter_status IS NULL
                                    THEN o.chapter_status ELSE lectures.chapter_status END,
             chaptered_at    = CASE WHEN lectures.chapter_status IS NULL
                                    THEN o.chaptered_at ELSE lectures.chaptered_at END,
             chapter_error   = CASE WHEN lectures.chapter_status IS NULL
                                    THEN o.chapter_error ELSE lectures.chapter_error END,
             content_end_seconds = CASE WHEN lectures.content_end_status IS NULL
                                    THEN o.content_end_seconds ELSE lectures.content_end_seconds END,
             content_end_quote   = CASE WHEN lectures.content_end_status IS NULL
                                    THEN o.content_end_quote ELSE lectures.content_end_quote END,
             content_end_status  = CASE WHEN lectures.content_end_status IS NULL
                                    THEN o.content_end_status ELSE lectures.content_end_status END,
             content_end_error   = CASE WHEN lectures.content_end_status IS NULL
                                    THEN o.content_end_error ELSE lectures.content_end_error END
           FROM lectures o
          WHERE lectures.id = ?1 AND o.id = ?2"#,
    )
    .bind(new)
    .bind(old)
    .bind(&adopt.folder_rel)
    .bind(&adopt.video_path)
    .bind(&adopt.video2_path)
    .bind(&adopt.transcript_path)
    .bind(adopts_video)
    .execute(&mut *tx)
    .await
    .map_err(e)?;
    for sql in [
        "UPDATE harness_threads SET lecture_id = ?1 WHERE lecture_id = ?2",
        "UPDATE harness_items SET content = REPLACE(content, ?2, ?1) WHERE content LIKE '%' || ?2 || '%'",
        "UPDATE harness_items SET meta = REPLACE(meta, ?2, ?1) WHERE meta LIKE '%' || ?2 || '%'",
        "UPDATE revision_notes SET source_ref = REPLACE(source_ref, ?2, ?1)
          WHERE source_ref LIKE '%' || ?2 || '%'",
        "UPDATE revision_artifacts SET source_ref = REPLACE(source_ref, ?2, ?1)
          WHERE source_ref LIKE '%' || ?2 || '%'",
    ] {
        // The CLI runs against databases the app has not migrated yet.
        match sqlx::query(sql)
            .bind(new)
            .bind(old)
            .execute(&mut *tx)
            .await
        {
            Err(err) if err.to_string().contains("no such") => {}
            other => {
                other.map_err(e)?;
            }
        }
    }
    sqlx::query("DELETE FROM lectures WHERE id = ?1")
        .bind(old)
        .execute(&mut *tx)
        .await
        .map_err(e)?;
    tx.commit().await.map_err(e)
}

/// A stored lecture the sync no longer lists.
#[derive(Debug, PartialEq)]
pub struct StaleLecture {
    pub id: String,
    pub folder_rel: Option<String>,
    /// Anything of the user's or the app's work is on the row: a file path,
    /// progress, a finished flag, chapters, a found end, a chat thread, or
    /// its id in saved chat text or a revision note's or artifact's source.
    pub attached: bool,
}

/// The subject's stored lectures that `listed` (ids) does not hold.
pub async fn stale_lectures(
    pool: &SqlitePool,
    subject_id: i64,
    listed: &[String],
) -> Result<Vec<StaleLecture>, String> {
    let rows = sqlx::query(
        r#"SELECT id, folder_rel,
                  (video_path IS NOT NULL OR video2_path IS NOT NULL
                   OR transcript_path IS NOT NULL OR progress_seconds <> 0
                   OR completed <> 0 OR last_watched_at IS NOT NULL
                   OR chapter_status IS NOT NULL OR content_end_status IS NOT NULL
                   OR content_end_seconds IS NOT NULL
                   OR EXISTS (SELECT 1 FROM lecture_chapters c WHERE c.lecture_id = lectures.id)
                   OR EXISTS (SELECT 1 FROM harness_threads t WHERE t.lecture_id = lectures.id)
                  ) AS attached
             FROM lectures WHERE subject_id = ?1"#,
    )
    .bind(subject_id)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;
    let mut stale = Vec::new();
    for r in rows {
        let id: String = r.get("id");
        if listed.contains(&id) {
            continue;
        }
        let attached = r.get::<i64, _>("attached") != 0 || mentioned(pool, &id).await?;
        stale.push(StaleLecture {
            id,
            folder_rel: r.get("folder_rel"),
            attached,
        });
    }
    Ok(stale)
}

/// Whether a lecture's id is written in saved chat text or in a revision
/// note's or artifact's source. A table the database lacks holds nothing.
async fn mentioned(pool: &SqlitePool, id: &str) -> Result<bool, String> {
    for sql in [
        "SELECT 1 FROM harness_items WHERE content LIKE '%' || ?1 || '%'
            OR meta LIKE '%' || ?1 || '%' LIMIT 1",
        "SELECT 1 FROM revision_notes WHERE source_ref LIKE '%' || ?1 || '%' LIMIT 1",
        "SELECT 1 FROM revision_artifacts WHERE source_ref LIKE '%' || ?1 || '%' LIMIT 1",
    ] {
        match sqlx::query(sql).bind(id).fetch_optional(pool).await {
            Ok(Some(_)) => return Ok(true),
            Ok(None) => {}
            Err(e) if e.to_string().contains("no such") => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(false)
}

pub async fn delete_lecture(pool: &SqlitePool, id: &str) -> Result<(), String> {
    sqlx::query("DELETE FROM lectures WHERE id = ?1")
        .bind(id)
        .execute(pool)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}
