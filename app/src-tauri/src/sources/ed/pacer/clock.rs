//! The pacer's clock: wall time in production, virtual time under `cfg(test)`
//! so tests never sleep.

#[cfg(test)]
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(test)]
use std::sync::Arc;
use std::sync::{Condvar, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use super::POLL_INTERVAL;

pub(super) enum Clock {
    System(Instant),
    #[cfg(test)]
    Virtual(Arc<VirtualClock>),
}

impl Clock {
    pub(super) fn system() -> Self {
        Clock::System(Instant::now())
    }

    pub(super) fn now(&self) -> Duration {
        match self {
            Clock::System(epoch) => epoch.elapsed(),
            #[cfg(test)]
            Clock::Virtual(c) => c.now(),
        }
    }

    /// Wait up to `delta` for time to pass or a notification, at most
    /// [`POLL_INTERVAL`] so the caller's stop check is polled.
    pub(super) fn wait<'a, T>(
        &self,
        wake: &Condvar,
        guard: MutexGuard<'a, T>,
        delta: Duration,
    ) -> MutexGuard<'a, T> {
        match self {
            Clock::System(_) => {
                wake.wait_timeout(guard, delta.min(POLL_INTERVAL))
                    .unwrap_or_else(PoisonError::into_inner)
                    .0
            }
            #[cfg(test)]
            Clock::Virtual(c) if c.jumps => {
                c.advance_to(c.now() + delta);
                guard
            }
            #[cfg(test)]
            Clock::Virtual(_) => {
                // Short, so an `advance` between `now()` and the wait is not missed.
                wake.wait_timeout(guard, Duration::from_millis(5))
                    .unwrap_or_else(PoisonError::into_inner)
                    .0
            }
        }
    }
}

/// Virtual time. A jumping clock moves itself forward to the end of any wait;
/// a manual one moves only on [`VirtualClock::advance`].
#[cfg(test)]
pub(crate) struct VirtualClock {
    now_ns: AtomicU64,
    wake: Arc<Condvar>,
    jumps: bool,
}

#[cfg(test)]
impl VirtualClock {
    pub(super) fn new(wake: Arc<Condvar>, jumps: bool) -> Arc<Self> {
        Arc::new(VirtualClock {
            now_ns: AtomicU64::new(0),
            wake,
            jumps,
        })
    }

    pub fn now(&self) -> Duration {
        Duration::from_nanos(self.now_ns.load(Ordering::SeqCst))
    }

    pub fn advance(&self, delta: Duration) {
        let ns = u64::try_from(delta.as_nanos()).unwrap_or(u64::MAX);
        self.now_ns.fetch_add(ns, Ordering::SeqCst);
        self.wake.notify_all();
    }

    fn advance_to(&self, at: Duration) {
        let ns = u64::try_from(at.as_nanos()).unwrap_or(u64::MAX);
        self.now_ns.fetch_max(ns, Ordering::SeqCst);
        self.wake.notify_all();
    }
}
