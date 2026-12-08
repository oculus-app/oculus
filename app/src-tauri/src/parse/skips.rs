//! Skipping a file's parse.

use super::ParseError;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

type Waker = Arc<dyn Fn() + Send + Sync>;

#[derive(Default)]
struct SkipState {
    marked: BTreeSet<PathBuf>,
    next_id: u64,
    waiters: BTreeMap<PathBuf, Vec<(u64, Waker)>>,
}

/// PDFs the user skipped this session, keyed like `InFlight`. Memory only:
/// across restarts the frontend's `files.parse_status = 'skipped'` holds it.
/// Engines check `is_marked` or register a waiter via [`Skips::watch`] and end
/// the parse as `ParseError::Cancelled`.
pub struct Skips {
    state: Mutex<SkipState>,
}

/// Removes a registered skip waiter when dropped.
pub struct SkipWatch<'a> {
    skips: &'a Skips,
    pdf: PathBuf,
    id: u64,
}

impl Drop for SkipWatch<'_> {
    fn drop(&mut self) {
        let mut state = self.skips.state.lock().unwrap_or_else(|p| p.into_inner());
        let remove_key = match state.waiters.get_mut(&self.pdf) {
            Some(list) => {
                list.retain(|(id, _)| *id != self.id);
                list.is_empty()
            }
            None => false,
        };
        if remove_key {
            state.waiters.remove(&self.pdf);
        }
    }
}

impl Default for Skips {
    fn default() -> Self {
        Self::new()
    }
}

impl Skips {
    pub const fn new() -> Self {
        Self {
            state: Mutex::new(SkipState {
                marked: BTreeSet::new(),
                next_id: 0,
                waiters: BTreeMap::new(),
            }),
        }
    }

    pub fn shared() -> &'static Skips {
        static SHARED: Skips = Skips::new();
        &SHARED
    }

    /// Mark `pdf` as skipped and wake every caller waiting on it.
    pub fn mark(&self, pdf: &Path) {
        let wakers: Vec<Waker> = {
            let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
            state.marked.insert(pdf.to_path_buf());
            state
                .waiters
                .get(pdf)
                .map(|list| list.iter().map(|(_, wake)| Arc::clone(wake)).collect())
                .unwrap_or_default()
        };
        // Woken outside the lock so a waiter's mutex never nests with ours.
        for wake in wakers {
            wake();
        }
    }

    pub fn clear(&self, pdf: &Path) {
        self.state
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .marked
            .remove(pdf);
    }

    pub fn is_marked(&self, pdf: &Path) -> bool {
        self.state
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .marked
            .contains(pdf)
    }

    /// Invoke `wake` whenever `pdf` is marked skipped until the guard drops.
    pub fn watch(&self, pdf: &Path, wake: Waker) -> SkipWatch<'_> {
        let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
        let id = state.next_id;
        state.next_id += 1;
        state
            .waiters
            .entry(pdf.to_path_buf())
            .or_default()
            .push((id, wake));
        SkipWatch {
            skips: self,
            pdf: pdf.to_path_buf(),
            id,
        }
    }
}

/// `Err(Cancelled)` when the user skipped this PDF.
pub fn check_skipped(pdf: &Path) -> Result<(), ParseError> {
    if Skips::shared().is_marked(pdf) {
        return Err(ParseError::Cancelled);
    }
    Ok(())
}
