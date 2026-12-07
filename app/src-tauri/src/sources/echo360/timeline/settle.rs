//! The file, database and profile work around `kind::plan`: which saved
//! transcripts are unmarked, the institution's voice-over, and rewriting the
//! files that move.

use std::collections::BTreeSet;
use std::io::Read;
use std::path::{Path, PathBuf};

use sqlx::SqlitePool;

use super::kind::{plan, writer_of, Action, Pending, Writer};
use super::vtt::{is_lecture_time, to_lecture_time};
use crate::db::store::{self, TranscriptOnRecord};
use crate::sources::institution;

/// Enough of a VTT for its header and the marker after it.
pub(super) const MARK_BYTES: u64 = 1024;

/// Enough of a VTT for the cues of any intro, with Echo360's `NOTE CONF`
/// block after each.
pub(super) const HEAD_BYTES: u64 = 64 * 1024;

/// Save a transcript fetched from Echo360 as the lecture's `transcript.vtt`
/// in `dir`, record it on the row, and bring it to lecture time.
pub async fn save_transcript(
    pool: &SqlitePool,
    data_dir: &Path,
    lecture_id: &str,
    dir: &Path,
    vtt: String,
) -> Result<PathBuf, String> {
    let path = dir.join("transcript.vtt");
    let (dir, target) = (dir.to_path_buf(), path.clone());
    crate::runtime::blocking::run(move || {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        std::fs::write(&target, vtt.as_bytes()).map_err(|e| e.to_string())
    })
    .await?;
    record_transcript(pool, data_dir, lecture_id, &path).await?;
    Ok(path)
}

/// Record `path` as a lecture's transcript and bring it to lecture time:
/// Echo360's `transcript.vtt`, or our own transcription of its `source1.mp4`.
pub async fn record_transcript(
    pool: &SqlitePool,
    data_dir: &Path,
    lecture_id: &str,
    path: &Path,
) -> Result<(), String> {
    store::set_lecture_path(pool, lecture_id, "transcript_path", &path.to_string_lossy()).await?;
    // The file is on record either way; an undecided one reads as lecture time.
    if let Err(e) = settle_transcripts(pool, data_dir).await {
        elog!("[oculus] warn: transcripts not brought to lecture time: {e}");
    }
    Ok(())
}

/// Bring every unmarked transcript on record to lecture time, or leave it
/// for a later sync when it cannot be decided yet (docs/sync.md).
pub async fn settle_transcripts(pool: &SqlitePool, data_dir: &Path) -> Result<(), String> {
    let rows = store::transcripts_on_record(pool).await?;
    if rows.is_empty() {
        return Ok(());
    }
    let data_dir = data_dir.to_path_buf();
    crate::runtime::blocking::run(move || {
        settle(&data_dir, rows);
        Ok(())
    })
    .await
}

fn settle(data_dir: &Path, rows: Vec<TranscriptOnRecord>) {
    let mut paths = Vec::new();
    let mut pending = Vec::new();
    for row in &rows {
        if let Some(p) = unmarked_on_disk(row) {
            paths.push(PathBuf::from(&row.path));
            pending.push(p);
        }
    }
    if pending.is_empty() {
        return;
    }

    let saved = saved_voice_over(data_dir);
    let (actions, learned) = plan(&pending, saved.as_ref());
    if let Some(words) = learned {
        let count = words.len();
        if institution::learn(data_dir, |i| {
            i.echo360_intro_words = words.into_iter().collect()
        }) {
            elog!("[oculus] echo360: learned the intro's voice-over ({count} words)");
        }
    }

    let (mut moved, mut marked, mut waiting) = (0, 0, 0);
    for (path, action) in paths.iter().zip(actions) {
        let Action::Convert(secs) = action else {
            waiting += 1;
            continue;
        };
        match convert(path, secs) {
            Ok(()) if secs > 0.0 => moved += 1,
            Ok(()) => marked += 1,
            Err(e) => elog!(
                "[oculus] warn: {} not brought to lecture time: {e}",
                path.display()
            ),
        }
    }
    elog!(
        "[oculus] transcripts: {moved} moved to lecture time, {marked} already in it, \
         {waiting} not decidable yet"
    );
}

/// A transcript on record that is on disk, unmarked and named by a writer,
/// as `plan` takes it; `None` for one with nothing to convert. Most are
/// marked, so only the first KB of those is read.
pub(super) fn unmarked_on_disk(row: &TranscriptOnRecord) -> Option<Pending> {
    let path = Path::new(&row.path);
    let writer = writer_of(path)?;
    if prefix(path, MARK_BYTES).is_ok_and(|start| is_lecture_time(&start)) {
        return None;
    }
    let head = prefix(path, HEAD_BYTES).ok()?;
    unmarked(row, writer, head)
}

/// `head` (the file's first [`HEAD_BYTES`] in whole blocks) as `plan` takes
/// it, unless it is marked: a header longer than the first KB still has its
/// marker here.
pub(super) fn unmarked(row: &TranscriptOnRecord, writer: Writer, head: String) -> Option<Pending> {
    if is_lecture_time(&head) {
        return None;
    }
    Some(Pending {
        writer,
        intro_secs: row.intro_secs,
        echo_intro_secs: row.echo_intro_secs,
        head,
    })
}

/// The institution's voice-over, once a sync has learned it.
pub(super) fn saved_voice_over(data_dir: &Path) -> Option<BTreeSet<String>> {
    institution::load(data_dir)
        .map(|i| i.echo360_intro_words.into_iter().collect::<BTreeSet<_>>())
        .filter(|words| !words.is_empty())
}

/// The file's first `limit` bytes in whole blocks.
fn prefix(path: &Path, limit: u64) -> std::io::Result<String> {
    let mut bytes = Vec::new();
    std::fs::File::open(path)?
        .take(limit)
        .read_to_end(&mut bytes)?;
    Ok(cut(&bytes, limit))
}

/// `bytes`, at most `limit` of them, in whole blocks: a block cut off at the
/// limit could misread its timing.
pub(super) fn cut(bytes: &[u8], limit: u64) -> String {
    let bytes = &bytes[..bytes.len().min(limit as usize)];
    let text = String::from_utf8_lossy(bytes).replace("\r\n", "\n");
    if (bytes.len() as u64) < limit {
        return text;
    }
    match text.rfind("\n\n") {
        Some(at) => text[..at].to_string(),
        None => text,
    }
}

/// Rewrite one file in lecture time, through a sibling temporary file so a
/// reader never sees half of it, and two syncs at once both write the same.
fn convert(path: &Path, secs: f64) -> Result<(), String> {
    let vtt = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let out = to_lecture_time(&vtt, secs);
    if out == vtt {
        return Ok(());
    }
    let tmp = path.with_extension(format!(
        "vtt.tmp-{}-{}",
        std::process::id(),
        crate::runtime::clock::now_nanos()
    ));
    crate::runtime::atomic_write::write(path, &tmp, out.as_bytes())
}
