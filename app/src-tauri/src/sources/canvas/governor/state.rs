//! Leaky-bucket and shared-pause state for the Canvas governor.

use std::time::Duration;

/// Canvas's leaky bucket holds 700 units and reserves 50 per in-flight
/// request (14 max from full); capping at 8 reserves at most 400 units,
/// leaving 300 of headroom above the 100-unit floor.
pub(crate) const MAX_IN_FLIGHT: usize = 8;

/// Canvas's default bucket high-water mark (`X-Rate-Limit-Remaining`).
pub(crate) const BUCKET_CAPACITY: f64 = 700.0;

/// Canvas's default bucket refill rate, in units per second.
pub(crate) const REFILL_PER_SEC: f64 = 10.0;

/// Up-front units Canvas reserves while each request is in flight.
pub(crate) const IN_FLIGHT_COST: f64 = 50.0;

/// Minimum projected headroom before admitting another Canvas request: the
/// estimate, less 50 for it and for each request admitted since the estimate
/// was observed.
pub(crate) const SAFETY_FLOOR: f64 = 100.0;

/// Maximum interval between cancellation/expiry polls while waiting.
pub(crate) const POLL_INTERVAL: Duration = Duration::from_millis(100);

const FALLBACK_BASE_SECS: f64 = 2.0;
const FALLBACK_MAX_SECS: f64 = 30.0;
const RETRY_AFTER_MAX_SECS: f64 = 60.0;

struct Observed {
    remaining: f64,
    at: Duration,
}

#[derive(Default)]
pub(super) struct GovernorState {
    pub in_flight: usize,
    /// Requests let through since `observed` and still in flight: Canvas's
    /// figure already holds the reservation of every request it had in
    /// flight when it answered. One that ends is charged to the figure
    /// instead ([`GovernorState::ended`]), so the charge refills away.
    pub in_flight_since_observed: usize,
    /// Which observation `in_flight_since_observed` counts from.
    pub observation: u64,
    observed: Option<Observed>,
    pause_until: Option<Duration>,
    pub bucket_pause_logged: bool,
    pub waits: u64,
}

impl GovernorState {
    /// Refilled estimate from the last observed `X-Rate-Limit-Remaining`, or
    /// full capacity when no header has been seen yet.
    pub(super) fn estimated_remaining(&self, now: Duration) -> f64 {
        match &self.observed {
            None => BUCKET_CAPACITY,
            Some(obs) => {
                let elapsed = now.saturating_sub(obs.at).as_secs_f64();
                let ceiling = BUCKET_CAPACITY.max(obs.remaining);
                (obs.remaining + elapsed * REFILL_PER_SEC).min(ceiling)
            }
        }
    }

    /// Wait needed before one more request keeps the bucket above
    /// [`SAFETY_FLOOR`]. Always zero when no rate headers
    /// have ever been observed, so headerless deployments use only the
    /// in-flight cap.
    pub(super) fn bucket_wait(&self, now: Duration) -> Duration {
        if self.observed.is_none() {
            return Duration::ZERO;
        }
        let estimated = self.estimated_remaining(now);
        let needed = SAFETY_FLOOR + IN_FLIGHT_COST * (self.in_flight_since_observed + 1) as f64;
        let deficit = needed - estimated;
        if deficit > 1e-9 {
            Duration::from_secs_f64(deficit / REFILL_PER_SEC).max(Duration::from_micros(1))
        } else {
            Duration::ZERO
        }
    }

    /// A request let through under `observation` has ended: without a new
    /// figure from Canvas, its 50 units stay spent until the bucket refills.
    pub(super) fn ended(&mut self, observation: u64) {
        if self.observation != observation {
            return;
        }
        self.in_flight_since_observed = self.in_flight_since_observed.saturating_sub(1);
        if let Some(observed) = &mut self.observed {
            observed.remaining -= IN_FLIGHT_COST;
        }
    }

    /// Remaining duration of any shared throttle pause.
    pub(super) fn pause_wait(&self, now: Duration) -> Duration {
        self.pause_until
            .map_or(Duration::ZERO, |until| until.saturating_sub(now))
    }

    /// Replace the bucket estimate with an observed `X-Rate-Limit-Remaining`.
    pub(super) fn observe(&mut self, remaining: Option<f64>, now: Duration) {
        if let Some(remaining) = remaining.filter(|v| v.is_finite()) {
            self.observed = Some(Observed { remaining, at: now });
            self.in_flight_since_observed = 0;
            self.observation += 1;
        }
    }

    /// Record a throttled answer (after releasing the caller's permit) and
    /// extend the shared pause across the process. Returns `(wait, newly_paused)`.
    pub(super) fn record_throttle(
        &mut self,
        remaining: Option<f64>,
        retry_after: Option<&str>,
        attempt: u32,
        now: Duration,
    ) -> (Duration, bool) {
        let remaining = remaining.filter(|v| v.is_finite());
        self.observe(remaining, now);

        let retry_after = parse_retry_after(retry_after);
        let backoff = Duration::from_secs_f64(
            (FALLBACK_BASE_SECS * 2f64.powi(attempt.min(5) as i32)).min(FALLBACK_MAX_SECS),
        );
        let target = SAFETY_FLOOR + IN_FLIGHT_COST;
        let refill_wait = if let Some(r) = remaining {
            ((target - r) / REFILL_PER_SEC)
                .take_if_positive()
                .map(Duration::from_secs_f64)
        } else if self.observed.is_some() {
            ((target - self.estimated_remaining(now)) / REFILL_PER_SEC)
                .take_if_positive()
                .map(Duration::from_secs_f64)
        } else {
            None
        };

        let wait = match refill_wait {
            Some(refill) => retry_after.map_or(refill, |ra| refill.max(ra)),
            None => retry_after.unwrap_or(backoff),
        };

        let until = now + wait;
        let newly_paused = self.pause_until.is_none_or(|prev| now >= prev);
        self.pause_until = Some(self.pause_until.map_or(until, |prev| prev.max(until)));
        (wait, newly_paused)
    }
}

trait PositiveF64 {
    fn take_if_positive(self) -> Option<f64>;
}

impl PositiveF64 for f64 {
    fn take_if_positive(self) -> Option<f64> {
        (self.is_finite() && self > 1e-9).then_some(self)
    }
}

fn parse_retry_after(raw: Option<&str>) -> Option<Duration> {
    let secs = raw?.trim().parse::<f64>().ok()?;
    if !secs.is_finite() || secs < 0.0 {
        return None;
    }
    Some(Duration::from_secs_f64(
        secs.clamp(1.0, RETRY_AFTER_MAX_SECS),
    ))
}
