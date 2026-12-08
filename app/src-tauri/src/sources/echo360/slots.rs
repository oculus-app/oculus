//! The cap on Echo360 requests a lecture sync has in flight, shared by every
//! course syncing in this process: the launch, the syllabus, the classroom
//! page, the intro clip and the second-source probes each hold a slot.

use std::sync::LazyLock;

use crate::providers::ratelimit::Permits;

/// Echo360 publishes no rate limit; four at once lets a course's probes overlap
/// without one sync of several courses bursting at a university's region.
pub(super) const MAX_IN_FLIGHT: usize = 4;

static SLOTS: LazyLock<Permits> = LazyLock::new(|| Permits::new(MAX_IN_FLIGHT));

/// One request's turn, given back on drop.
pub(super) struct Slot(());

impl Drop for Slot {
    fn drop(&mut self) {
        SLOTS.release();
    }
}

/// Wait for a free slot.
pub(super) fn slot() -> Slot {
    SLOTS.acquire();
    Slot(())
}
