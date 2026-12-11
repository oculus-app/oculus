//! A recording Echo360 re-issues under a new id and title keeps its start, so
//! the lecture it replaces is found by subject and start and folded into it.

use std::path::{Path, PathBuf};

use sqlx::SqlitePool;

use super::Lecture;
use crate::db::store::{self, LectureFiles};

/// Fold every stored lecture of the subject that the sync no longer lists
/// into the listed one at the same start (`store::superseded_lectures`),
/// whatever is attached to it going with it, then delete the unlisted rows
/// with nothing on them (`prune_stale`). A pair whose two rows both hold
/// a video is left as it is and logged: neither file may be dropped.
/// Returns how many lectures were folded.
pub async fn merge_superseded(
    pool: &SqlitePool,
    data_dir: &Path,
    subject_id: i64,
    lectures: &[Lecture],
) -> Result<usize, String> {
    let listed: Vec<(String, String)> = lectures
        .iter()
        .map(|l| (l.id.clone(), l.date.clone()))
        .collect();
    let mut merged = 0;
    if lectures.is_empty() {
        return Ok(0);
    }
    for pair in store::superseded_lectures(pool, subject_id, &listed).await? {
        let old = store::lecture_files(pool, &pair.old_id).await?;
        let new = store::lecture_files(pool, &pair.new_id).await?;
        let Some(adopt) = plan(data_dir, &old, &new) else {
            elog!(
                "[oculus] echo360: {} and {} are the same lecture but both hold a video; left as is",
                pair.old_id,
                pair.new_id
            );
            continue;
        };
        store::merge_lecture(pool, &pair.old_id, &pair.new_id, &adopt).await?;
        elog!(
            "[oculus] echo360: lecture {} was re-issued as {}; folded",
            pair.old_id,
            pair.new_id
        );
        merged += 1;
    }
    prune_stale(pool, data_dir, subject_id, lectures).await?;
    Ok(merged)
}

/// Delete the subject's stored lectures that the sync no longer lists, were
/// not folded into a renamed one, and have nothing attached (`StaleLecture`)
/// nor a file in their recording folder. One with anything attached is kept
/// and logged. An empty listing prunes nothing (the caller never saves a
/// failed listing), and when the rows to delete are more than half of what
/// the subject holds the sync is more likely wrong than the library, so
/// none is deleted and it is logged.
async fn prune_stale(
    pool: &SqlitePool,
    data_dir: &Path,
    subject_id: i64,
    lectures: &[Lecture],
) -> Result<(), String> {
    let listed: Vec<String> = lectures.iter().map(|l| l.id.clone()).collect();
    let held: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM lectures WHERE subject_id = ?1")
        .bind(subject_id)
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;
    let mut empty = Vec::new();
    for row in store::stale_lectures(pool, subject_id, &listed).await? {
        let has_files = row.folder_rel.as_ref().is_some_and(|rel| {
            std::fs::read_dir(data_dir.join(rel)).is_ok_and(|mut d| d.next().is_some())
        });
        if row.attached || has_files {
            elog!(
                "[oculus] echo360: lecture {} is no longer listed but has work on it; kept",
                row.id
            );
        } else {
            empty.push(row.id);
        }
    }
    if empty.len() as i64 * 2 > held {
        elog!(
            "[oculus] echo360: {} of {held} stored lectures are unlisted and empty; none deleted",
            empty.len()
        );
        return Ok(());
    }
    for id in &empty {
        store::delete_lecture(pool, id).await?;
    }
    if !empty.is_empty() {
        elog!(
            "[oculus] echo360: deleted {} unlisted lecture(s) with nothing on them",
            empty.len()
        );
    }
    Ok(())
}

/// What `new` takes of `old`'s files, moving them on disk when `new` has a
/// folder of its own; `None` when both hold a video.
fn plan(data_dir: &Path, old: &LectureFiles, new: &LectureFiles) -> Option<LectureFiles> {
    if old.has_video() && new.has_video() {
        return None;
    }
    let Some(old_rel) = &old.folder_rel else {
        return Some(old.clone());
    };
    let Some(new_rel) = &new.folder_rel else {
        return Some(old.clone());
    };
    let (old_dir, new_dir) = (data_dir.join(old_rel), data_dir.join(new_rel));
    let moved = move_into(&old_dir, &new_dir);
    let rewrite = |p: &Option<String>| {
        p.as_ref()
            .map(|p| match Path::new(p).strip_prefix(&old_dir) {
                Ok(name) if moved.iter().any(|m| Path::new(m) == name) => {
                    new_dir.join(name).to_string_lossy().into_owned()
                }
                _ => p.clone(),
            })
    };
    Some(LectureFiles {
        folder_rel: None,
        video_path: rewrite(&old.video_path),
        video2_path: rewrite(&old.video2_path),
        transcript_path: rewrite(&old.transcript_path),
    })
}

/// Move what is in `from` and not in `to` into it, never overwriting; the
/// names moved. A file in both stays in `from`, which stays when it is not
/// empty.
fn move_into(from: &Path, to: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(from) else {
        return Vec::new();
    };
    let mut moved = Vec::new();
    for entry in entries.flatten() {
        let name = PathBuf::from(entry.file_name());
        let target = to.join(&name);
        if !target.exists() && std::fs::rename(entry.path(), &target).is_ok() {
            moved.push(name);
        }
    }
    let _ = std::fs::remove_dir(from);
    moved
}
