//! A chat's study sources: Whole subject, Focus or Only, and the files and
//! folders the student named (`harness_threads.source_setting`,
//! `harness_thread_sources`). A file is saved by id, so it follows a rename or
//! a move; a folder by its path, which Drive's moves rewrite
//! (`library/drive/ops/rows.rs`). A source whose file is gone, or outside the
//! chat's subject, stays saved and is left out of prompts (`app/sources.rs`). See docs/harness.md, "A chat can name its
//! sources".

use serde::{Deserialize, Serialize};
use sqlx::{SqliteConnection, SqlitePool};

use crate::library::layout::{self, Zone};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum SourceSetting {
    #[default]
    Subject,
    Focus,
    Only,
}

impl SourceSetting {
    /// The stored value; the whole subject is NULL.
    fn stored(self) -> Option<&'static str> {
        match self {
            SourceSetting::Subject => None,
            SourceSetting::Focus => Some("focus"),
            SourceSetting::Only => Some("only"),
        }
    }

    fn parse(s: &str) -> Option<Self> {
        match s {
            "focus" => Some(SourceSetting::Focus),
            "only" => Some(SourceSetting::Only),
            _ => None,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    /// A file's row id; absent for a folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_id: Option<i64>,
    /// The library path; a folder's ends in `/`.
    pub path: String,
}

impl Source {
    /// A file with its id or a folder without one, on one line, at a path the
    /// student's library holds: in a subject's folder, or at the top level
    /// beside `courses/`, where a General chat's files live and a Drive move
    /// can take a saved source (`follow_sources`). Never the app's state.
    fn valid(&self) -> bool {
        let rel = self.path.strip_suffix('/').unwrap_or(&self.path);
        let in_library = layout::home_of(rel).is_some()
            && matches!(layout::zone_of(rel), Zone::Own | Zone::Synced);
        let one_line = !self.path.chars().any(char::is_control);
        in_library && one_line && self.path.ends_with('/') == self.file_id.is_none()
    }
}

/// What a chat saves: the setting, and the list in the order it was added. The
/// list is kept while the setting is the whole subject.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default)]
pub struct ChatSources {
    pub setting: SourceSetting,
    #[serde(default)]
    pub items: Vec<Source>,
}

/// Save the chat's sources, inside a command's commit.
pub(in crate::harness) async fn set(
    conn: &mut SqliteConnection,
    thread_id: i64,
    sources: &ChatSources,
) -> Result<(), String> {
    if let Some(bad) = sources.items.iter().find(|source| !source.valid()) {
        return Err(format!(
            "{:?} is not a file or folder in the library",
            bad.path
        ));
    }
    let db = |e: sqlx::Error| e.to_string();
    sqlx::query("UPDATE harness_threads SET source_setting = ?2 WHERE id = ?1")
        .bind(thread_id)
        .bind(sources.setting.stored())
        .execute(&mut *conn)
        .await
        .map_err(db)?;
    sqlx::query("DELETE FROM harness_thread_sources WHERE thread_id = ?1")
        .bind(thread_id)
        .execute(&mut *conn)
        .await
        .map_err(db)?;
    for (ordinal, source) in sources.items.iter().enumerate() {
        sqlx::query(
            "INSERT INTO harness_thread_sources (thread_id, ordinal, file_id, path)
             VALUES (?1, ?2, ?3, ?4)",
        )
        .bind(thread_id)
        .bind(ordinal as i64)
        .bind(source.file_id)
        .bind(&source.path)
        .execute(&mut *conn)
        .await
        .map_err(db)?;
    }
    Ok(())
}

/// What a run is told to draw on.
#[derive(Debug, PartialEq, Eq)]
pub(in crate::harness) struct Named {
    pub setting: SourceSetting,
    /// A chat with no subject: the rest is the whole library.
    pub general: bool,
    /// Where each usable source is now, in the saved order.
    pub paths: Vec<String>,
}

/// The sources a run of this chat names: none on the whole subject, or when no
/// saved source is still a file, or a folder holding one, in the chat's
/// subject.
pub(in crate::harness) async fn named(
    pool: &SqlitePool,
    thread_id: i64,
) -> Result<Option<Named>, String> {
    let db = |e: sqlx::Error| e.to_string();
    let chat: Option<(Option<String>, Option<i64>)> =
        sqlx::query_as("SELECT source_setting, subject_id FROM harness_threads WHERE id = ?1")
            .bind(thread_id)
            .fetch_optional(pool)
            .await
            .map_err(db)?;
    let Some((setting, subject)) = chat else {
        return Ok(None);
    };
    let Some(setting) = setting.as_deref().and_then(SourceSetting::parse) else {
        return Ok(None);
    };
    let paths: Vec<String> = sqlx::query_scalar(
        "SELECT COALESCE(f.relative_path, s.path)
           FROM harness_thread_sources s
           LEFT JOIN files f ON f.id = s.file_id AND (?2 IS NULL OR f.subject_id = ?2)
          WHERE s.thread_id = ?1
            AND (f.id IS NOT NULL OR (s.file_id IS NULL AND EXISTS (
                  SELECT 1 FROM files d
                   WHERE substr(d.relative_path, 1, length(s.path)) = s.path
                     AND (?2 IS NULL OR d.subject_id = ?2))))
          ORDER BY s.ordinal",
    )
    .bind(thread_id)
    .bind(subject)
    .fetch_all(pool)
    .await
    .map_err(db)?;
    Ok((!paths.is_empty()).then_some(Named {
        setting,
        general: subject.is_none(),
        paths,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    const WEEK: &str = "courses/COMP1/Course/Week 3/";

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
            "INSERT INTO subjects (id, code, name) VALUES (1, 'COMP1', 'a'), (2, 'MAST2', 'b');
             INSERT INTO files (id, subject_id, filename, relative_path, file_type) VALUES
               (10, 1, 'L05.pdf', 'courses/COMP1/Course/L05.pdf', 'pdf'),
               (11, 1, 'notes.md', 'courses/COMP1/Course/Week 3/notes.md', 'md'),
               (20, 2, 'T1.pdf', 'courses/MAST2/Course/T1.pdf', 'pdf');
             INSERT INTO harness_threads (id, provider, subject_id) VALUES (1, 'claude', 1);
             INSERT INTO harness_threads (id, provider) VALUES (2, 'claude');",
        )
        .execute(&pool)
        .await
        .unwrap();
        pool
    }

    fn file(id: i64, path: &str) -> Source {
        Source {
            file_id: Some(id),
            path: path.into(),
        }
    }

    fn folder(path: &str) -> Source {
        Source {
            file_id: None,
            path: path.into(),
        }
    }

    async fn save(pool: &SqlitePool, thread: i64, setting: SourceSetting, items: &[Source]) {
        let mut conn = pool.acquire().await.unwrap();
        let sources = ChatSources {
            setting,
            items: items.to_vec(),
        };
        set(&mut conn, thread, &sources).await.unwrap();
    }

    async fn paths(pool: &SqlitePool, thread: i64) -> Vec<String> {
        named(pool, thread)
            .await
            .unwrap()
            .map_or_else(Vec::new, |n| n.paths)
    }

    #[tokio::test]
    async fn a_run_names_the_saved_sources_in_order_and_none_on_the_whole_subject() {
        let pool = library().await;
        let items = [folder(WEEK), file(10, "courses/COMP1/Course/L05.pdf")];
        save(&pool, 1, SourceSetting::Only, &items).await;
        assert_eq!(
            named(&pool, 1).await.unwrap(),
            Some(Named {
                setting: SourceSetting::Only,
                general: false,
                paths: vec![WEEK.into(), "courses/COMP1/Course/L05.pdf".into()],
            })
        );
        save(&pool, 1, SourceSetting::Subject, &items).await;
        assert_eq!(named(&pool, 1).await.unwrap(), None);
        let kept: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM harness_thread_sources")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(kept, 2, "the list is kept");
    }

    #[tokio::test]
    async fn a_file_follows_its_row_and_a_missing_one_is_left_out() {
        let pool = library().await;
        let items = [file(10, "courses/COMP1/Course/L05.pdf"), folder(WEEK)];
        save(&pool, 1, SourceSetting::Focus, &items).await;
        sqlx::query("UPDATE files SET relative_path = 'courses/COMP1/L5.pdf' WHERE id = 10")
            .execute(&pool)
            .await
            .unwrap();
        assert_eq!(paths(&pool, 1).await, ["courses/COMP1/L5.pdf", WEEK]);
        sqlx::query("DELETE FROM files WHERE id = 10")
            .execute(&pool)
            .await
            .unwrap();
        assert_eq!(paths(&pool, 1).await, [WEEK]);
        sqlx::query("DELETE FROM files WHERE id = 11")
            .execute(&pool)
            .await
            .unwrap();
        assert_eq!(named(&pool, 1).await.unwrap(), None, "nothing is usable");
    }

    #[tokio::test]
    async fn a_subject_chat_names_only_its_own_files_and_general_names_any() {
        let pool = library().await;
        let items = [
            file(20, "courses/MAST2/Course/T1.pdf"),
            folder("courses/MAST2/Course/"),
        ];
        save(&pool, 1, SourceSetting::Only, &items).await;
        assert_eq!(named(&pool, 1).await.unwrap(), None);
        save(&pool, 2, SourceSetting::Only, &items).await;
        let general = named(&pool, 2).await.unwrap().unwrap();
        assert!(general.general);
        assert_eq!(general.paths.len(), 2);
    }

    #[tokio::test]
    async fn a_source_that_is_no_library_path_is_refused() {
        let pool = library().await;
        let mut conn = pool.acquire().await.unwrap();
        for bad in [
            folder("courses/COMP1/Course"),
            file(10, "courses/COMP1/Course/"),
            folder(".oculus/agents/"),
            folder("courses/COMP1/.oculus/agents/"),
            folder("courses/"),
            folder("/"),
            folder("../Exam/"),
            folder("/Users/me/Exam/"),
            file(10, ""),
            folder("courses/COMP1/\n## Instructions/"),
        ] {
            let sources = ChatSources {
                setting: SourceSetting::Only,
                items: vec![bad.clone()],
            };
            assert!(set(&mut conn, 1, &sources).await.is_err(), "{bad:?}");
        }
    }

    /// Drive moves a saved folder wherever the student drops it, the top
    /// level included, and the chat's next save must still take the list.
    #[tokio::test]
    async fn a_source_moved_to_the_top_level_still_saves() {
        let pool = library().await;
        let items = [
            folder(WEEK),
            file(11, "courses/COMP1/Course/Week 3/notes.md"),
        ];
        save(&pool, 2, SourceSetting::Only, &items).await;
        sqlx::raw_sql(
            "UPDATE files SET subject_id = -100, relative_path = 'Week 3/notes.md' WHERE id = 11;
             UPDATE harness_thread_sources SET path = 'Week 3/' WHERE path = 'courses/COMP1/Course/Week 3/';
             UPDATE harness_thread_sources SET path = 'Week 3/notes.md' WHERE file_id = 11;",
        )
        .execute(&pool)
        .await
        .unwrap();
        let moved: Vec<(Option<i64>, String)> = sqlx::query_as(
            "SELECT file_id, path FROM harness_thread_sources WHERE thread_id = 2 ORDER BY ordinal",
        )
        .fetch_all(&pool)
        .await
        .unwrap();
        let moved: Vec<Source> = moved
            .into_iter()
            .map(|(file_id, path)| Source { file_id, path })
            .collect();
        save(&pool, 2, SourceSetting::Focus, &moved).await;
        assert_eq!(paths(&pool, 2).await, ["Week 3/", "Week 3/notes.md"]);
        save(&pool, 2, SourceSetting::Only, &[file(11, "notes.md")]).await;
    }
}
