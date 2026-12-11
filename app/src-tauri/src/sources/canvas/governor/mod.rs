//! Process-wide Canvas request governor: caps concurrent Canvas requests,
//! tracks Canvas's leaky bucket from `X-Rate-Limit-Remaining`, and holds all
//! Canvas callers during a shared throttle pause.

mod clock;
mod state;

use std::sync::{Arc, Condvar, Mutex, OnceLock, PoisonError};

use crate::providers::ratelimit::hold;

use clock::Clock;
#[cfg(test)]
pub(crate) use clock::ManualClock;
use state::GovernorState;
#[allow(unused_imports)]
pub(crate) use state::{
    BUCKET_CAPACITY, IN_FLIGHT_COST, MAX_IN_FLIGHT, POLL_INTERVAL, REFILL_PER_SEC, SAFETY_FLOOR,
};

static SHARED: OnceLock<Arc<Governor>> = OnceLock::new();

/// Returned when a governor wait ended because the caller's stop check fired.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Stopped;

/// One process-wide pacing gate shared by every `Canvas` client.
pub(crate) struct Governor {
    state: Mutex<GovernorState>,
    wake: Arc<Condvar>,
    clock: Clock,
}

impl Governor {
    /// The process-wide governor shared by sync, calendar, video downloads and
    /// LTI launches.
    pub(crate) fn shared() -> Arc<Self> {
        Arc::clone(SHARED.get_or_init(|| Arc::new(Self::new(Clock::system()))))
    }

    fn new(clock: Clock) -> Self {
        Self {
            state: Mutex::new(GovernorState::default()),
            wake: Arc::new(Condvar::new()),
            clock,
        }
    }

    /// Isolated governor for unit tests: enforces `MAX_IN_FLIGHT`, skips time
    /// sleeps by advancing a virtual clock.
    #[cfg(test)]
    pub(crate) fn for_tests() -> Arc<Self> {
        Arc::new(Self::new(Clock::fast()))
    }

    /// Isolated governor using real wall time, for testing interruptible waits.
    #[cfg(test)]
    pub(crate) fn with_system_clock() -> Arc<Self> {
        Arc::new(Self::new(Clock::system()))
    }

    /// Isolated governor driven by an injectable virtual clock.
    #[cfg(test)]
    pub(crate) fn with_manual_clock() -> (Arc<Self>, Arc<ManualClock>) {
        let wake = Arc::new(Condvar::new());
        let (clock, handle) = Clock::manual(Arc::clone(&wake));
        let gov = Arc::new(Self {
            state: Mutex::new(GovernorState::default()),
            wake,
            clock,
        });
        (gov, handle)
    }

    /// Wait until a Canvas slot is available, any shared pause has elapsed,
    /// and the bucket can absorb another in-flight request. Polls `stop` at
    /// least every [`POLL_INTERVAL`].
    pub(crate) fn acquire(self: &Arc<Self>, stop: &dyn Fn() -> bool) -> Result<Permit, Stopped> {
        let mut state = hold(&self.state);
        loop {
            if stop() {
                return Err(Stopped);
            }
            if state.in_flight >= MAX_IN_FLIGHT {
                state.waits += 1;
                state = self
                    .wake
                    .wait_timeout(state, POLL_INTERVAL)
                    .unwrap_or_else(PoisonError::into_inner)
                    .0;
                continue;
            }
            let now = self.clock.now();
            let pause = state.pause_wait(now);
            let bucket = state.bucket_wait(now);
            let wait = pause.max(bucket);
            if !wait.is_zero() {
                state.waits += 1;
                if pause.is_zero() && !bucket.is_zero() && !state.bucket_pause_logged {
                    state.bucket_pause_logged = true;
                    elog!(
                        "[oculus] canvas governor pausing {:.1}s for bucket refill",
                        bucket.as_secs_f64()
                    );
                }
                state = self.clock.wait_time(&self.wake, state, wait);
                continue;
            }
            state.bucket_pause_logged = false;
            state.in_flight += 1;
            state.in_flight_since_observed += 1;
            return Ok(Permit {
                governor: Arc::clone(self),
                active: true,
                observation: state.observation,
            });
        }
    }

    /// Wait out the current shared throttle pause without holding a permit.
    pub(crate) fn wait_pause(&self, stop: &dyn Fn() -> bool) -> Result<(), Stopped> {
        let mut state = hold(&self.state);
        loop {
            if stop() {
                return Err(Stopped);
            }
            let now = self.clock.now();
            let wait = state.pause_wait(now);
            if wait.is_zero() {
                return Ok(());
            }
            state.waits += 1;
            state = self.clock.wait_time(&self.wake, state, wait);
        }
    }

    /// Record an observed `X-Rate-Limit-Remaining` header directly.
    pub(crate) fn observe(&self, remaining: Option<f64>) {
        let mut state = hold(&self.state);
        let now = self.clock.now();
        state.observe(remaining, now);
        self.wake.notify_all();
    }

    #[cfg(test)]
    pub(crate) fn waits(&self) -> u64 {
        hold(&self.state).waits
    }

    #[cfg(test)]
    pub(crate) fn in_flight(&self) -> usize {
        hold(&self.state).in_flight
    }
}

/// RAII slot for one in-flight Canvas request; releases on completion, throttle
/// or drop so a failure or panic never leaks capacity.
pub(crate) struct Permit {
    governor: Arc<Governor>,
    active: bool,
    /// The observation current when it was let through.
    observation: u64,
}

impl Permit {
    fn release(&self, state: &mut GovernorState) {
        state.in_flight = state.in_flight.saturating_sub(1);
        state.ended(self.observation);
    }

    /// Report the response header while a streamed body is still being read.
    pub(crate) fn observe(&self, remaining: Option<f64>) {
        self.governor.observe(remaining);
    }

    /// Release the slot after a non-throttled response and record its header.
    pub(crate) fn complete(mut self, remaining: Option<f64>) {
        self.active = false;
        let mut state = hold(&self.governor.state);
        self.release(&mut state);
        let now = self.governor.clock.now();
        state.observe(remaining, now);
        drop(state);
        self.governor.wake.notify_all();
    }

    /// Release the slot after a throttled response and establish a shared pause.
    pub(crate) fn throttled(
        mut self,
        remaining: Option<f64>,
        retry_after: Option<&str>,
        attempt: u32,
    ) {
        self.active = false;
        let mut state = hold(&self.governor.state);
        self.release(&mut state);
        let now = self.governor.clock.now();
        let (wait, newly_paused) = state.record_throttle(remaining, retry_after, attempt, now);
        drop(state);
        if newly_paused {
            elog!(
                "[oculus] canvas governor pausing {:.1}s",
                wait.as_secs_f64()
            );
        }
        self.governor.wake.notify_all();
    }
}

impl Drop for Permit {
    fn drop(&mut self) {
        if !self.active {
            return;
        }
        let mut state = hold(&self.governor.state);
        self.release(&mut state);
        drop(state);
        self.governor.wake.notify_all();
    }
}
