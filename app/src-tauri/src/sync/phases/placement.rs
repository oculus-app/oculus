//! Which library path each Canvas file takes. Two files of a subject can share
//! a name, so the plain path is one id's and any other takes `name-<id>.ext`.
//! `file-paths.json` records the choice (`docs/sync.md`), kept in memory behind
//! `CHOOSING` and flushed per course and after single-file video placements.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::SystemTime;

use unicode_normalization::UnicodeNormalization;

use crate::library::layout::{self, SyncedKind};
use crate::library::paths;
use crate::sync::render::file_name;
use crate::sync::{Engine, FileListing, Subject};

#[derive(Clone, Copy, PartialEq, Eq)]
struct FileStamp {
    modified: SystemTime,
    len: u64,
    #[cfg(unix)]
    ino: u64,
}

fn file_stamp(path: &Path) -> Option<FileStamp> {
    let meta = std::fs::metadata(path).ok()?;
    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt;
    Some(FileStamp {
        modified: meta.modified().ok()?,
        len: meta.len(),
        #[cfg(unix)]
        ino: meta.ino(),
    })
}

fn read_owners(record: &Path) -> BTreeMap<String, i64> {
    std::fs::read_to_string(record)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

struct DirCache {
    owners: BTreeMap<String, i64>,
    /// Entries added or updated in this process since the last flush.
    pending: BTreeMap<String, i64>,
    disk: Option<FileStamp>,
}

impl DirCache {
    fn load(record: &Path) -> Self {
        Self {
            owners: read_owners(record),
            pending: BTreeMap::new(),
            disk: file_stamp(record),
        }
    }

    /// Re-read `file-paths.json` when another process wrote or removed it,
    /// overlaying any unflushed choices made by this process.
    fn refresh(&mut self, record: &Path) {
        let now = file_stamp(record);
        if now == self.disk {
            return;
        }
        let mut owners = read_owners(record);
        for (key, &id) in &self.pending {
            owners.insert(key.clone(), id);
        }
        self.owners = owners;
        self.disk = now;
    }

    fn record(&mut self, key: String, id: i64) {
        if self.owners.get(&key) == Some(&id) {
            return;
        }
        self.owners.insert(key.clone(), id);
        self.pending.insert(key, id);
    }
}

/// A sync and the video downloads beside it choose paths one at a time, keyed
/// by data dir so concurrent processes reload on disk changes and tests stay
/// isolated.
static CHOOSING: Mutex<Option<HashMap<PathBuf, DirCache>>> = Mutex::new(None);

fn cache_for<'a>(
    guard: &'a mut Option<HashMap<PathBuf, DirCache>>,
    data_dir: &Path,
    record: &Path,
) -> &'a mut DirCache {
    let map = guard.get_or_insert_with(HashMap::new);
    if let Some(entry) = map.get_mut(data_dir) {
        entry.refresh(record);
        return map.get_mut(data_dir).unwrap();
    }
    map.entry(data_dir.to_path_buf())
        .or_insert_with(|| DirCache::load(record))
}

#[cfg(test)]
pub(crate) fn clear_cache(data_dir: &Path) {
    let mut guard = CHOOSING.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(map) = guard.as_mut() {
        map.remove(data_dir);
    }
}

/// A path as the disk compares it: macOS ignores case and Unicode form.
fn folded(rel: &str) -> String {
    rel.nfc().collect::<String>().to_lowercase()
}

/// `notes.pdf` → `notes-12.pdf`.
fn with_id(name: &str, id: i64) -> String {
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => format!("{stem}-{id}.{ext}"),
        _ => format!("{name}-{id}"),
    }
}

enum Probe {
    Owner(i64),
    Rivals { size: u64, ids: Vec<i64> },
}

enum AdoptPlan {
    Take { forget: bool },
    StepAside,
    CheckRivals { size: u64, ids: Vec<i64> },
}

impl Engine {
    /// Flush dirty in-memory path records for this data dir to `file-paths.json`.
    pub(in crate::sync) fn flush_file_paths(&self) -> Result<(), String> {
        let mut guard = CHOOSING.lock().unwrap_or_else(PoisonError::into_inner);
        let Some(entry) = guard.as_mut().and_then(|m| m.get_mut(&self.data_dir)) else {
            return Ok(());
        };
        if entry.pending.is_empty() {
            return Ok(());
        }
        let record = paths::file_paths_path(&self.data_dir);
        entry.refresh(&record);
        crate::runtime::atomic_write::json(&record, &entry.owners)?;
        entry.disk = file_stamp(&record);
        entry.pending.clear();
        Ok(())
    }

    /// The subject-relative path Canvas file `id`, named `name`, is stored at:
    /// the same one on every run. `None` when the name makes no path.
    pub(in crate::sync) fn place_file(
        &self,
        c: &Subject,
        id: i64,
        kind: SyncedKind,
        name: &str,
        files: &FileListing,
    ) -> Result<Option<String>, String> {
        let plain = layout::synced(kind, name);
        let Some(plain_rel) = paths::course_rel_path(&c.code, &plain) else {
            return Ok(None);
        };
        let safe_name = plain_rel.rsplit('/').next().unwrap_or(&plain_rel);
        let other = layout::synced(kind, &with_id(safe_name, id));
        let Some(other_rel) = paths::course_rel_path(&c.code, &other) else {
            return Ok(None);
        };
        let record = paths::file_paths_path(&self.data_dir);
        let (plain_key, other_key) = (folded(&plain_rel), folded(&other_rel));

        loop {
            let probe = {
                let mut guard = CHOOSING.lock().unwrap_or_else(PoisonError::into_inner);
                let entry = cache_for(&mut guard, &self.data_dir, &record);
                if entry.owners.get(&other_key) == Some(&id) {
                    return Ok(Some(other));
                }
                if entry.owners.get(&plain_key) == Some(&id) {
                    return Ok(Some(plain));
                }

                // Only this id is ever saved at its suffixed path.
                if self.data_dir.join(&other_rel).is_file() {
                    entry.record(other_key, id);
                    return Ok(Some(other));
                }
                if let Some(&owner) = entry.owners.get(&plain_key) {
                    Probe::Owner(owner)
                } else if self.data_dir.join(&plain_rel).is_file() {
                    match self.adopt_plan(id, &plain_rel)? {
                        AdoptPlan::Take { forget } => {
                            if forget {
                                self.forget_download(id);
                            }
                            entry.record(plain_key, id);
                            return Ok(Some(plain));
                        }
                        AdoptPlan::StepAside => {
                            entry.record(other_key, id);
                            return Ok(Some(other));
                        }
                        AdoptPlan::CheckRivals { size, ids } => Probe::Rivals { size, ids },
                    }
                } else {
                    entry.record(plain_key, id);
                    return Ok(Some(plain));
                }
            };

            // `CHOOSING` is dropped across Canvas lookups; re-verify under the
            // lock afterwards in case another thread or process changed state.
            match probe {
                Probe::Owner(owner) => {
                    let gone = !self.still_named(c, owner, kind, &plain_key, files)?;
                    let mut guard = CHOOSING.lock().unwrap_or_else(PoisonError::into_inner);
                    let entry = cache_for(&mut guard, &self.data_dir, &record);
                    if entry.owners.get(&other_key) == Some(&id) {
                        return Ok(Some(other));
                    }
                    if entry.owners.get(&plain_key) == Some(&id) {
                        return Ok(Some(plain));
                    }
                    if self.data_dir.join(&other_rel).is_file()
                        || entry.owners.get(&plain_key) != Some(&owner)
                    {
                        continue;
                    }
                    let occupied = self.data_dir.join(&plain_rel).is_file();
                    // The departed owner's bytes are there, whatever the manifest says.
                    if gone && occupied {
                        self.forget_download(id);
                    }
                    let (key, chosen) = if gone {
                        (plain_key, plain)
                    } else {
                        (other_key, other)
                    };
                    entry.record(key, id);
                    return Ok(Some(chosen));
                }
                Probe::Rivals { size, ids } => {
                    let mut rival_keeps = false;
                    for rival in ids {
                        if self.still_named(c, rival, kind, &plain_key, files)? {
                            rival_keeps = true;
                            break;
                        }
                    }
                    let mut guard = CHOOSING.lock().unwrap_or_else(PoisonError::into_inner);
                    let entry = cache_for(&mut guard, &self.data_dir, &record);
                    if entry.owners.get(&other_key) == Some(&id) {
                        return Ok(Some(other));
                    }
                    if entry.owners.get(&plain_key) == Some(&id) {
                        return Ok(Some(plain));
                    }
                    let same_file = std::fs::metadata(self.data_dir.join(&plain_rel))
                        .ok()
                        .filter(|m| m.is_file())
                        .map(|m| m.len())
                        == Some(size);
                    if entry.owners.contains_key(&plain_key)
                        || self.data_dir.join(&other_rel).is_file()
                        || !same_file
                    {
                        continue;
                    }
                    let (key, chosen) = if rival_keeps {
                        (other_key, other)
                    } else {
                        (plain_key, plain)
                    };
                    entry.record(key, id);
                    return Ok(Some(chosen));
                }
            }
        }
    }

    /// Decide without network whether a file on disk at an unrecorded plain
    /// path belongs to `id`, or list the manifest rivals to check on Canvas.
    fn adopt_plan(&self, id: i64, rel: &str) -> Result<AdoptPlan, String> {
        let size = std::fs::metadata(self.data_dir.join(rel))
            .map_err(|e| e.to_string())?
            .len();
        let (mine, rivals) = {
            let manifest = self.manifest.borrow();
            let mine = manifest.get(&id.to_string()).map(|(_, s)| *s);
            let rivals: Vec<i64> = manifest
                .iter()
                .filter(|(_, (_, s))| *s == size)
                .filter_map(|(key, _)| key.parse().ok())
                .filter(|other| *other != id)
                .collect();
            (mine, rivals)
        };
        Ok(match mine {
            Some(s) if s == size => AdoptPlan::Take {
                forget: !rivals.is_empty(),
            },
            // Downloaded once, and another id's size is what is there now.
            Some(_) if !rivals.is_empty() => AdoptPlan::StepAside,
            Some(_) => AdoptPlan::Take { forget: true },
            // A file new to this library replaces only one Canvas has dropped.
            None if rivals.is_empty() => AdoptPlan::Take { forget: false },
            None => AdoptPlan::CheckRivals { size, ids: rivals },
        })
    }

    /// Whether Canvas still has file `id` under the name that makes the path
    /// `key`. A deleted or replaced file does not; one we may not read does.
    fn still_named(
        &self,
        c: &Subject,
        id: i64,
        kind: SyncedKind,
        key: &str,
        files: &FileListing,
    ) -> Result<bool, String> {
        let fetched;
        let info = if let Some(entry) = files.complete_get(id) {
            entry
        } else {
            let r = self.canvas.get(&format!("/api/v1/files/{id}"))?;
            match r.status {
                401 | 403 => return Ok(true),
                404 => return Ok(false),
                _ if !r.ok() => {
                    return Err(format!("Canvas answered HTTP {} for file {id}", r.status))
                }
                _ => {}
            }
            fetched = r.json()?;
            &fetched
        };
        if info["id"].as_i64().is_some_and(|answered| answered != id) {
            return Ok(false);
        }
        let inner = layout::synced(kind, &file_name(info, None));
        Ok(paths::course_rel_path(&c.code, &inner).is_some_and(|rel| folded(&rel) == key))
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::sync::{mpsc, Arc, Mutex};
    use std::time::Instant;

    use crate::library::layout::SyncedKind;
    use crate::library::paths;
    use crate::sync::{Engine, FileListing, Silent, Subject};
    use crate::test_support::{FakeKeyd, Scratch};

    #[test]
    fn two_scratch_dirs_in_one_process_do_not_share_records() {
        let dir_a = Scratch::new("place-iso-a");
        let dir_b = Scratch::new("place-iso-b");
        paths::ensure_state_dir(&dir_a).unwrap();
        paths::ensure_state_dir(&dir_b).unwrap();

        let eng_a = Engine::new(&dir_a, Box::new(Silent));
        let eng_b = Engine::new(&dir_b, Box::new(Silent));
        let subject = Subject {
            id: 1,
            code: "SUBJ".into(),
        };

        let a_path = eng_a
            .place_file(
                &subject,
                10,
                SyncedKind::Files,
                "notes.pdf",
                &FileListing::Unfetched,
            )
            .unwrap()
            .unwrap();
        let b_path = eng_b
            .place_file(
                &subject,
                20,
                SyncedKind::Files,
                "notes.pdf",
                &FileListing::Unfetched,
            )
            .unwrap()
            .unwrap();
        assert_eq!(a_path, "Course/Files/notes.pdf");
        assert_eq!(b_path, "Course/Files/notes.pdf");

        eng_a.flush_file_paths().unwrap();
        eng_b.flush_file_paths().unwrap();

        let saved_a = std::fs::read_to_string(paths::file_paths_path(&dir_a)).unwrap();
        let saved_b = std::fs::read_to_string(paths::file_paths_path(&dir_b)).unwrap();
        assert!(
            saved_a.contains("10") && !saved_a.contains("20"),
            "{saved_a}"
        );
        assert!(
            saved_b.contains("20") && !saved_b.contains("10"),
            "{saved_b}"
        );
    }

    #[test]
    fn external_write_is_merged_on_flush() {
        let dir = Scratch::new("place-merge");
        paths::ensure_state_dir(&dir).unwrap();
        let engine = Engine::new(&dir, Box::new(Silent));
        let subject = Subject {
            id: 1,
            code: "SUBJ".into(),
        };

        engine
            .place_file(
                &subject,
                10,
                SyncedKind::Files,
                "local.pdf",
                &FileListing::Unfetched,
            )
            .unwrap();

        // Simulate another process (e.g. CLI) writing a different entry to disk.
        let mut external = BTreeMap::new();
        external.insert("courses/subj/course/files/other.pdf".to_string(), 99i64);
        crate::runtime::atomic_write::json(&paths::file_paths_path(&dir), &external).unwrap();

        engine.flush_file_paths().unwrap();
        let saved: BTreeMap<String, i64> =
            serde_json::from_str(&std::fs::read_to_string(paths::file_paths_path(&dir)).unwrap())
                .unwrap();
        assert_eq!(saved.get("courses/subj/course/files/local.pdf"), Some(&10));
        assert_eq!(saved.get("courses/subj/course/files/other.pdf"), Some(&99));
    }

    #[test]
    fn choosing_lock_is_released_during_still_named_and_rechecks_owner() {
        let dir = Scratch::new("place-unlock");
        let other_dir = Scratch::new("place-unlock-other");
        paths::ensure_state_dir(&dir).unwrap();
        paths::ensure_state_dir(&other_dir).unwrap();
        crate::sources::institution::save(&dir, &crate::sources::institution::unimelb()).unwrap();

        let mut initial = BTreeMap::new();
        initial.insert("courses/subj/course/files/notes.pdf".to_string(), 11i64);
        crate::runtime::atomic_write::json(&paths::file_paths_path(&dir), &initial).unwrap();

        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let entered_tx = Mutex::new(Some(entered_tx));
        let release_rx = Arc::new(Mutex::new(release_rx));

        let _keyd = FakeKeyd::start(&dir, move |header, _| {
            let path = header["path"].as_str().unwrap_or("");
            if path == "/api/v1/files/11" {
                if let Some(tx) = entered_tx.lock().unwrap().take() {
                    let _ = tx.send(());
                }
                let _ = release_rx.lock().unwrap().recv();
                // File 11 is gone (404).
                return (
                    serde_json::json!({"status": 404, "headers": []}),
                    b"{}".to_vec(),
                );
            }
            if path == "/api/v1/files/33" {
                // File 33 still exists under notes.pdf.
                let body = serde_json::json!({"id": 33, "filename": "notes.pdf"});
                return (
                    serde_json::json!({"status": 200, "headers": [["content-type", "application/json"]]}),
                    serde_json::to_vec(&body).unwrap(),
                );
            }
            (
                serde_json::json!({"status": 404, "headers": []}),
                b"{}".to_vec(),
            )
        });

        let dir_path = dir.to_path_buf();
        let t1 = std::thread::spawn(move || {
            let eng = Engine::new(&dir_path, Box::new(Silent));
            let subject = Subject {
                id: 1,
                code: "SUBJ".into(),
            };
            let chosen = eng
                .place_file(
                    &subject,
                    22,
                    SyncedKind::Files,
                    "notes.pdf",
                    &FileListing::Unfetched,
                )
                .unwrap()
                .unwrap();
            eng.flush_file_paths().unwrap();
            chosen
        });

        // Wait until t1 is inside `still_named(11)`.
        entered_rx.recv().unwrap();

        // While t1 is in flight on the network, CHOOSING must be free for other callers.
        let other_eng = Engine::new(&other_dir, Box::new(Silent));
        let other_sub = Subject {
            id: 2,
            code: "OTHER".into(),
        };
        assert_eq!(
            other_eng
                .place_file(
                    &other_sub,
                    1,
                    SyncedKind::Files,
                    "a.pdf",
                    &FileListing::Unfetched
                )
                .unwrap()
                .as_deref(),
            Some("Course/Files/a.pdf")
        );

        // Meanwhile another process claims notes.pdf for id 33.
        let mut updated = BTreeMap::new();
        updated.insert("courses/subj/course/files/notes.pdf".to_string(), 33i64);
        crate::runtime::atomic_write::json(&paths::file_paths_path(&dir), &updated).unwrap();

        release_tx.send(()).unwrap();
        let chosen = t1.join().unwrap();
        // Because id 33 took notes.pdf while t1 waited on 11, t1 re-checked and
        // stepped aside to its suffixed path instead of clobbering 33.
        assert_eq!(chosen, "Course/Files/notes-22.pdf");
    }

    #[test]
    #[ignore]
    fn place_file_500_files_overhead() {
        let dir = Scratch::new("place-bench");
        paths::ensure_state_dir(&dir).unwrap();
        let engine = Engine::new(&dir, Box::new(Silent));
        let subject = Subject {
            id: 1,
            code: "BENCH10001".into(),
        };
        let n = 500;
        let started = Instant::now();
        for i in 0..n {
            let name = format!("lecture_{i:04}.pdf");
            let placed = engine
                .place_file(
                    &subject,
                    i as i64 + 1,
                    SyncedKind::Files,
                    &name,
                    &FileListing::Unfetched,
                )
                .unwrap();
            assert!(placed.is_some());
        }
        engine.flush_file_paths().unwrap();
        let elapsed = started.elapsed();
        let total_ms = elapsed.as_secs_f64() * 1000.0;
        let mean_ms = total_ms / n as f64;
        println!(
            "place_file_500_files_overhead: {n} files in {total_ms:.2} ms (mean {mean_ms:.3} ms/file)"
        );
    }
}
