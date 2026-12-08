//! Process-wide pacing for Ed's API: every request through oculus-keyd's `ed`
//! route takes a token from one bucket and one of a few in-flight slots, and a
//! 429 pauses every caller at once. Ed publishes no limit; what a recorded
//! sync measured is in `docs/sync.md` ("Ed requests are paced").

mod clock;
mod state;

#[cfg(test)]
mod tests;

use std::sync::{Arc, Condvar, Mutex, OnceLock, PoisonError};
use std::time::Duration;

use crate::providers::ratelimit::hold;

use clock::Clock;
#[cfg(test)]
pub(crate) use clock::VirtualClock;
use state::PacerState;

/// A recorded sync was refused after ~294 requests in ~13.7 s, then let 9 or
/// 10 through per 2.35 s: a bucket of about 240 refilling at about 4.0/s. The
/// burst stays under it; a refusal halves it, so a lower limit costs one pause.
pub(crate) const BURST: f64 = 220.0;
pub(crate) const REFILL_PER_SEC: f64 = 4.0;
/// Concurrent Ed requests from one student, whatever runs at once.
pub(crate) const MAX_IN_FLIGHT: usize = 4;
/// The pause after a 429 without `Retry-After` before refilling from empty.
pub(crate) const REFUSED_PAUSE: Duration = Duration::from_millis(1500);
/// Each refusal halves the burst, never below this.
pub(crate) const MIN_BURST: f64 = 20.0;
const RETRY_AFTER_MAX: Duration = Duration::from_secs(60);
/// The longest a wait goes without polling the caller's stop check.
const POLL_INTERVAL: Duration = Duration::from_millis(100);

static SHARED: OnceLock<Arc<Pacer>> = OnceLock::new();

/// A pacer wait ended because the caller's stop check fired.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Stopped;

/// What one refusal did to the pacer, for the log.
pub(crate) struct Refusal {
    pub pause: Duration,
    pub burst: f64,
}

pub(crate) struct Pacer {
    state: Mutex<PacerState>,
    wake: Arc<Condvar>,
    clock: Clock,
}

impl Pacer {
    /// The one pacer every `Ed` in the process shares.
    pub(crate) fn shared() -> Arc<Self> {
        Arc::clone(SHARED.get_or_init(|| {
            Arc::new(Pacer {
                state: Mutex::default(),
                wake: Arc::new(Condvar::new()),
                clock: Clock::system(),
            })
        }))
    }

    /// An isolated pacer on wall time.
    #[cfg(test)]
    pub(crate) fn on_wall_time() -> Arc<Self> {
        Arc::new(Pacer {
            state: Mutex::default(),
            wake: Arc::new(Condvar::new()),
            clock: Clock::system(),
        })
    }

    /// An isolated pacer on virtual time that jumps to the end of each wait.
    #[cfg(test)]
    pub(crate) fn for_tests() -> Arc<Self> {
        Self::on_virtual_time(BURST, true).0
    }

    /// An isolated pacer with a burst of `burst`, on virtual time that moves
    /// itself (`jumps`) or only when the test advances it.
    #[cfg(test)]
    pub(crate) fn on_virtual_time(burst: f64, jumps: bool) -> (Arc<Self>, Arc<VirtualClock>) {
        let wake = Arc::new(Condvar::new());
        let clock = VirtualClock::new(Arc::clone(&wake), jumps);
        let pacer = Arc::new(Pacer {
            state: Mutex::new(PacerState::new(burst)),
            wake,
            clock: Clock::Virtual(Arc::clone(&clock)),
        });
        (pacer, clock)
    }

    /// Wait for a slot, any shared pause and a token, polling `stop`.
    pub(crate) fn acquire(self: &Arc<Self>, stop: &dyn Fn() -> bool) -> Result<Permit, Stopped> {
        let mut state = hold(&self.state);
        loop {
            if stop() {
                return Err(Stopped);
            }
            if state.in_flight >= MAX_IN_FLIGHT {
                state = self
                    .wake
                    .wait_timeout(state, POLL_INTERVAL)
                    .unwrap_or_else(PoisonError::into_inner)
                    .0;
                continue;
            }
            let wait = state.wait(self.clock.now());
            if !wait.is_zero() {
                state = self.clock.wait(&self.wake, state, wait);
                continue;
            }
            let admitted = state.take();
            return Ok(Permit {
                pacer: Arc::clone(self),
                admitted,
                active: true,
            });
        }
    }

    /// Wait out the shared pause without holding a slot.
    pub(crate) fn wait_pause(&self, stop: &dyn Fn() -> bool) -> Result<(), Stopped> {
        let mut state = hold(&self.state);
        loop {
            if stop() {
                return Err(Stopped);
            }
            let wait = state.pause_wait(self.clock.now());
            if wait.is_zero() {
                return Ok(());
            }
            state = self.clock.wait(&self.wake, state, wait);
        }
    }

    #[cfg(test)]
    pub(crate) fn burst(&self) -> f64 {
        hold(&self.state).burst
    }

    #[cfg(test)]
    pub(crate) fn in_flight(&self) -> usize {
        hold(&self.state).in_flight
    }

    #[cfg(test)]
    pub(crate) fn admitted(&self) -> u64 {
        hold(&self.state).admitted
    }

    fn release(&self) {
        let mut state = hold(&self.state);
        state.in_flight = state.in_flight.saturating_sub(1);
        drop(state);
        self.wake.notify_all();
    }
}

/// One in-flight Ed request; the slot frees on drop, so an error or a panic
/// never leaks it.
pub(crate) struct Permit {
    pacer: Arc<Pacer>,
    /// The pacer's overshoot count when this request was let through.
    admitted: u64,
    active: bool,
}

impl Permit {
    /// Ed answered 429: free the slot and pause every caller.
    pub(crate) fn refused(mut self, retry_after: Option<&str>) -> Refusal {
        self.active = false;
        let mut state = hold(&self.pacer.state);
        state.in_flight = state.in_flight.saturating_sub(1);
        let pause = state.refused(self.pacer.clock.now(), retry_after, self.admitted);
        let burst = state.burst;
        drop(state);
        self.pacer.wake.notify_all();
        Refusal { pause, burst }
    }
}

impl Drop for Permit {
    fn drop(&mut self) {
        if self.active {
            self.pacer.release();
        }
    }
}
