//! Monotonic clock for the Canvas governor: real wall time in production,
//! virtual time under `cfg(test)` so tests never sleep.

#[cfg(test)]
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(test)]
use std::sync::Arc;
use std::sync::{Condvar, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use super::state::POLL_INTERVAL;

/// How the governor reads time and waits out time-based holds.
pub(super) enum Clock {
    System(Instant),
    #[cfg(test)]
    Fast(AtomicU64),
    #[cfg(test)]
    Manual(Arc<ManualClock>),
}

impl Clock {
    pub(super) fn system() -> Self {
        Clock::System(Instant::now())
    }

    #[cfg(test)]
    pub(super) fn fast() -> Self {
        Clock::Fast(AtomicU64::new(0))
    }

    #[cfg(test)]
    pub(super) fn manual(wake: Arc<Condvar>) -> (Self, Arc<ManualClock>) {
        let clock = Arc::new(ManualClock {
            now_ns: AtomicU64::new(0),
            wake,
        });
        (Clock::Manual(Arc::clone(&clock)), clock)
    }

    pub(super) fn now(&self) -> Duration {
        match self {
            Clock::System(epoch) => epoch.elapsed(),
            #[cfg(test)]
            Clock::Fast(ns) => Duration::from_nanos(ns.load(Ordering::SeqCst)),
            #[cfg(test)]
            Clock::Manual(c) => c.now(),
        }
    }

    /// Wait up to `delta` (capped at `POLL_INTERVAL`) for time to pass or a
    /// notification. `Fast` advances virtual time immediately without sleeping.
    pub(super) fn wait_time<'a, T>(
        &self,
        wake: &Condvar,
        guard: MutexGuard<'a, T>,
        delta: Duration,
    ) -> MutexGuard<'a, T> {
        match self {
            Clock::System(_) => {
                let step = delta.min(POLL_INTERVAL);
                wake.wait_timeout(guard, step)
                    .unwrap_or_else(PoisonError::into_inner)
                    .0
            }
            #[cfg(test)]
            Clock::Fast(ns) => {
                let step = u64::try_from(delta.as_nanos()).unwrap_or(u64::MAX).max(1);
                ns.fetch_add(step, Ordering::SeqCst);
                guard
            }
            #[cfg(test)]
            Clock::Manual(_) => {
                // Short timeout prevents a missed wakeup between `now()` and wait
                // while still polling the caller's stop check promptly.
                wake.wait_timeout(guard, Duration::from_millis(5))
                    .unwrap_or_else(PoisonError::into_inner)
                    .0
            }
        }
    }
}

/// Injectable virtual clock for deterministic bucket-refill tests.
#[cfg(test)]
pub(crate) struct ManualClock {
    now_ns: AtomicU64,
    wake: Arc<Condvar>,
}

#[cfg(test)]
impl ManualClock {
    pub fn advance(&self, delta: Duration) {
        let ns = u64::try_from(delta.as_nanos()).unwrap_or(u64::MAX);
        self.now_ns.fetch_add(ns, Ordering::SeqCst);
        self.wake.notify_all();
    }

    pub fn now(&self) -> Duration {
        Duration::from_nanos(self.now_ns.load(Ordering::SeqCst))
    }
}
