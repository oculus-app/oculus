//! Saved transcripts read in lecture time without writing anything, for
//! readers that cite a moment from the text and may run where the library is
//! read-only (an agent's sandbox). A marked file is read as it is; an unmarked
//! one as the next settle would leave it (`settle`, `kind::plan`); one that
//! settle cannot decide yet as saved, which is how the player reads it.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use super::kind::{plan, writer_of, Action};
use super::settle::{cut, saved_voice_over, unmarked, unmarked_on_disk, HEAD_BYTES};
use super::vtt::to_lecture_time;
use crate::db::store::TranscriptOnRecord;

/// The text of each transcript in `wanted` (lecture ids), in lecture time,
/// or why it could not be read. `on_record` is every transcript on record:
/// with no voice-over saved, settle learns one from all of them, so the
/// decision here does too.
pub fn read_in_lecture_time(
    data_dir: &Path,
    on_record: &[TranscriptOnRecord],
    wanted: &HashSet<&str>,
) -> HashMap<String, Result<String, String>> {
    let mut out = HashMap::new();
    let saved = saved_voice_over(data_dir);
    let mut pending = Vec::new();
    // Wanted texts waiting on the plan, with their place in `pending`.
    let mut waiting: Vec<(String, String, usize)> = Vec::new();
    for row in on_record {
        if !wanted.contains(row.id.as_str()) {
            if saved.is_none() {
                pending.extend(unmarked_on_disk(row));
            }
            continue;
        }
        let path = Path::new(&row.path);
        let bytes = match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(e) => {
                out.insert(row.id.clone(), Err(format!("{}: {e}", path.display())));
                continue;
            }
        };
        let text = String::from_utf8_lossy(&bytes).into_owned();
        let head = writer_of(path).and_then(|w| unmarked(row, w, cut(&bytes, HEAD_BYTES)));
        match head {
            Some(p) => {
                waiting.push((row.id.clone(), text, pending.len()));
                pending.push(p);
            }
            None => {
                out.insert(row.id.clone(), Ok(text));
            }
        }
    }
    if waiting.is_empty() {
        return out;
    }
    let (actions, _) = plan(&pending, saved.as_ref());
    for (id, text, at) in waiting {
        let text = match actions[at] {
            Action::Convert(secs) => to_lecture_time(&text, secs),
            Action::Leave => text,
        };
        out.insert(id, Ok(text));
    }
    out
}
