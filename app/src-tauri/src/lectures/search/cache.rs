//! The app's search table, kept between searches. The whole library is
//! indexed once and a scope is filtered at query time, so one table serves
//! every subject. Nothing tells the cache a transcript changed: each search
//! first takes the library's [`Stamp`] (what the database says is on record
//! and what each file on disk is) and rebuilds when it differs from the
//! stamp the table was built under, so no writer of a transcript can forget
//! to invalidate it. A stamp costs one query and a `stat` per transcript.

use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::OnceLock;
use std::time::SystemTime;

use sqlx::SqlitePool;
use tokio::sync::Mutex;

use super::index::Index;
use super::library::{read, recordings, transcripts_on_record, Hit, Library, Recording};
use super::query::Words;
use super::words::tally;
use super::{passages, terms, RANKED};
use crate::db::store::TranscriptOnRecord;
use crate::sources::institution;

/// What the table was built from: every recording with a transcript, the
/// transcript rows, each file's modification time and size (`None` when it
/// cannot be read) and the voice-over words that decide how a file reads.
#[derive(Debug, PartialEq)]
struct Stamp {
    recordings: Vec<Recording>,
    on_record: Vec<TranscriptOnRecord>,
    files: Vec<Option<(SystemTime, u64)>>,
    voice_over: Vec<String>,
}

struct Built {
    stamp: Stamp,
    library: Library,
    index: Index,
    words: Vec<SaidWord>,
}

/// A word the lectures say twice or more: `(word, times said, a name)`.
pub type SaidWord = (String, u32, bool);

/// One search table. The mutex is held while the table is checked and built,
/// so searches that start together build it once, and the build runs on
/// the async runtime and a blocking thread, never the caller's.
pub struct Cache {
    built: Mutex<Option<Built>>,
    builds: AtomicUsize,
}

/// The app's cache, shared by every search.
pub fn shared() -> &'static Cache {
    static SHARED: OnceLock<Cache> = OnceLock::new();
    SHARED.get_or_init(Cache::new)
}

impl Cache {
    pub fn new() -> Self {
        Self {
            built: Mutex::new(None),
            builds: AtomicUsize::new(0),
        }
    }

    /// How many times the table was built.
    pub fn builds(&self) -> usize {
        self.builds.load(Ordering::SeqCst)
    }

    /// As [`find`](super::find), over this cache. A passage must say every
    /// word, unlike the CLI's search, which takes any.
    pub async fn find(
        &self,
        pool: &SqlitePool,
        data_dir: &Path,
        subject: Option<i64>,
        query: &str,
        n: usize,
    ) -> Result<Vec<Hit>, String> {
        let terms = terms(query);
        if terms.is_empty() {
            return Ok(Vec::new());
        }
        let mut slot = self.ready(pool, data_dir).await?;
        let Some(built) = slot.as_mut() else {
            return Ok(Vec::new());
        };
        let only: Option<Vec<usize>> = subject.map(|s| {
            let lib = &built.library;
            (0..lib.windows.len())
                .filter(|&at| lib.recordings[lib.windows[at].lecture].subject_id == Some(s))
                .collect()
        });
        if only.as_ref().is_some_and(Vec::is_empty) || built.library.windows.is_empty() {
            return Ok(Vec::new());
        }
        let ranked = built
            .index
            .rank(&terms, Words::Every, RANKED, only.as_deref())
            .await?;
        let mut found = passages(&built.library.windows, &ranked);
        found.truncate(n);
        Ok(built.library.hits(found))
    }

    /// The words the lectures say, and how many times the table was built
    /// when they were read: it changes with them.
    pub async fn words(
        &self,
        pool: &SqlitePool,
        data_dir: &Path,
    ) -> Result<(Vec<SaidWord>, usize), String> {
        let slot = self.ready(pool, data_dir).await?;
        let words = slot.as_ref().map(|b| b.words.clone()).unwrap_or_default();
        Ok((words, self.builds()))
    }

    /// The table, rebuilt first when the library's stamp has moved.
    async fn ready(
        &self,
        pool: &SqlitePool,
        data_dir: &Path,
    ) -> Result<tokio::sync::MutexGuard<'_, Option<Built>>, String> {
        let mut slot = self.built.lock().await;
        let recs = recordings(pool, None).await?;
        let on_record = transcripts_on_record(pool).await?;
        let stamp = stamp_of(recs, on_record, data_dir).await?;
        if slot.as_ref().is_none_or(|b| b.stamp != stamp) {
            *slot = Some(self.build(stamp, data_dir).await?);
        }
        Ok(slot)
    }

    async fn build(&self, stamp: Stamp, data_dir: &Path) -> Result<Built, String> {
        self.builds.fetch_add(1, Ordering::SeqCst);
        let library = read(
            stamp.recordings.clone(),
            clone_rows(&stamp.on_record),
            data_dir,
        )
        .await?;
        let index = Index::build(&library.windows).await?;
        let words = tally(library.windows.iter().map(|w| w.text.as_str()))
            .into_iter()
            .filter(|(_, t)| t.count >= 2)
            .map(|(word, t)| (word, t.count, t.is_proper()))
            .collect();
        Ok(Built {
            stamp,
            library,
            index,
            words,
        })
    }
}

impl Default for Cache {
    fn default() -> Self {
        Self::new()
    }
}

fn clone_rows(rows: &[TranscriptOnRecord]) -> Vec<TranscriptOnRecord> {
    rows.iter()
        .map(|r| TranscriptOnRecord {
            id: r.id.clone(),
            path: r.path.clone(),
            intro_secs: r.intro_secs,
            echo_intro_secs: r.echo_intro_secs,
        })
        .collect()
}

/// The stamp of `recordings` and `on_record`: the files are `stat`ed on a
/// blocking thread.
async fn stamp_of(
    recordings: Vec<Recording>,
    on_record: Vec<TranscriptOnRecord>,
    data_dir: &Path,
) -> Result<Stamp, String> {
    let data_dir = data_dir.to_path_buf();
    crate::runtime::blocking::run(move || {
        let files = on_record
            .iter()
            .map(|r| {
                let meta = std::fs::metadata(&r.path).ok()?;
                Some((meta.modified().ok()?, meta.len()))
            })
            .collect();
        let voice_over = institution::load(&data_dir)
            .map(|i| i.echo360_intro_words)
            .unwrap_or_default();
        Ok(Stamp {
            recordings,
            on_record,
            files,
            voice_over,
        })
    })
    .await
}
