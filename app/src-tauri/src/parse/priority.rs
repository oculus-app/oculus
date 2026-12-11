//! Moving a waiting parse ahead of the others.
//!
//! Two tiers sit ahead of normal arrival order:
//! 1. **Manual** (`prioritise`): explicit student presses, kept in press order.
//! 2. **Viewed** (`set_viewed`): a single replaceable slot for the PDF-backed
//!    file the student currently has open, so browsing never accumulates a queue
//!    or buries manual presses.
//!
//! A parse already running is never interrupted: rank only decides who is picked
//! *next* — by the cloud batcher (`mineru::batch`), its upload order
//! (`client::run_batch`) and the local server's gate (`mineru::local::gate`).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Two-tier priority rank: manual presses sort before the single viewed slot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Rank {
    Manual(u64),
    Viewed,
}

#[derive(Default)]
struct Ranks {
    next: u64,
    by_pdf: BTreeMap<PathBuf, u64>,
    viewed: Option<PathBuf>,
}

/// PDFs prioritised this session, keyed like `InFlight` and `Skips`. Memory
/// only: a restart re-queues work in its own order.
pub struct Priority {
    ranks: Mutex<Ranks>,
}

impl Default for Priority {
    fn default() -> Self {
        Self::new()
    }
}

impl Priority {
    pub const fn new() -> Self {
        Self {
            ranks: Mutex::new(Ranks {
                next: 0,
                by_pdf: BTreeMap::new(),
                viewed: None,
            }),
        }
    }

    pub fn shared() -> &'static Priority {
        static SHARED: Priority = Priority::new();
        &SHARED
    }

    /// Take the next manual rank for `pdf`, behind every file prioritised before
    /// it. Pressing again moves the file to the back of the manual ones.
    pub fn prioritise(&self, pdf: &Path) {
        let mut ranks = self.ranks.lock().unwrap_or_else(|p| p.into_inner());
        let rank = ranks.next;
        ranks.next += 1;
        ranks.by_pdf.insert(pdf.to_path_buf(), rank);
    }

    /// Set or clear the single currently viewed file slot. Replaces any
    /// previous viewed file without affecting manual presses.
    pub fn set_viewed(&self, pdf: Option<&Path>) {
        let mut ranks = self.ranks.lock().unwrap_or_else(|p| p.into_inner());
        ranks.viewed = pdf.map(Path::to_path_buf);
    }

    pub fn rank(&self, pdf: &Path) -> Option<Rank> {
        let ranks = self.ranks.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(&manual) = ranks.by_pdf.get(pdf) {
            return Some(Rank::Manual(manual));
        }
        if ranks.viewed.as_deref() == Some(pdf) {
            return Some(Rank::Viewed);
        }
        None
    }

    /// Forget `pdf`'s rank once its parse has ended, so a later re-parse of
    /// the same file does not jump the queue on a press that was spent.
    pub fn clear(&self, pdf: &Path) {
        let mut ranks = self.ranks.lock().unwrap_or_else(|p| p.into_inner());
        ranks.by_pdf.remove(pdf);
        if ranks.viewed.as_deref() == Some(pdf) {
            ranks.viewed = None;
        }
    }
}

/// `Option<Rank>` as a sort key: manual presses by order, then the currently
/// viewed file, then unranked files.
pub fn sort_key(rank: Option<Rank>) -> (u8, u64) {
    match rank {
        Some(Rank::Manual(n)) => (0, n),
        Some(Rank::Viewed) => (1, 0),
        None => (2, u64::MAX),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presses_rank_in_the_order_they_were_made() {
        let priority = Priority::new();
        priority.prioritise(Path::new("/a.pdf"));
        priority.prioritise(Path::new("/b.pdf"));
        assert!(
            sort_key(priority.rank(Path::new("/a.pdf")))
                < sort_key(priority.rank(Path::new("/b.pdf")))
        );
    }

    #[test]
    fn a_file_never_pressed_sorts_after_every_pressed_one() {
        let priority = Priority::new();
        priority.prioritise(Path::new("/a.pdf"));
        assert_eq!(priority.rank(Path::new("/other.pdf")), None);
        assert!(sort_key(priority.rank(Path::new("/a.pdf"))) < sort_key(None));
    }

    #[test]
    fn pressing_again_moves_a_file_behind_the_others() {
        let priority = Priority::new();
        priority.prioritise(Path::new("/a.pdf"));
        priority.prioritise(Path::new("/b.pdf"));
        priority.prioritise(Path::new("/a.pdf"));
        assert!(
            sort_key(priority.rank(Path::new("/b.pdf")))
                < sort_key(priority.rank(Path::new("/a.pdf")))
        );
    }

    #[test]
    fn a_cleared_rank_is_spent() {
        let priority = Priority::new();
        priority.prioritise(Path::new("/a.pdf"));
        priority.clear(Path::new("/a.pdf"));
        assert_eq!(priority.rank(Path::new("/a.pdf")), None);
    }

    #[test]
    fn viewed_sorts_between_manual_and_background_and_replaces_previous_viewed() {
        let priority = Priority::new();
        priority.prioritise(Path::new("/manual.pdf"));
        priority.set_viewed(Some(Path::new("/first-open.pdf")));
        priority.set_viewed(Some(Path::new("/second-open.pdf")));

        // Browsing replaced the first viewed file instead of accumulating.
        assert_eq!(priority.rank(Path::new("/first-open.pdf")), None);
        assert_eq!(
            priority.rank(Path::new("/second-open.pdf")),
            Some(Rank::Viewed)
        );
        // Manual > Viewed > Background.
        assert!(
            sort_key(priority.rank(Path::new("/manual.pdf")))
                < sort_key(priority.rank(Path::new("/second-open.pdf")))
        );
        assert!(
            sort_key(priority.rank(Path::new("/second-open.pdf")))
                < sort_key(priority.rank(Path::new("/bg.pdf")))
        );
        // Opening a manually prioritised file preserves its manual tier.
        priority.set_viewed(Some(Path::new("/manual.pdf")));
        assert!(matches!(
            priority.rank(Path::new("/manual.pdf")),
            Some(Rank::Manual(_))
        ));
        // Clearing drops the viewed slot too.
        priority.set_viewed(Some(Path::new("/second-open.pdf")));
        priority.clear(Path::new("/second-open.pdf"));
        assert_eq!(priority.rank(Path::new("/second-open.pdf")), None);
    }
}
