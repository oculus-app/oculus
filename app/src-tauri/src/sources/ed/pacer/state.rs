//! The pacer's token bucket and shared pause, as plain arithmetic on a time.

use std::time::Duration;

use super::{BURST, MIN_BURST, REFILL_PER_SEC, REFUSED_PAUSE, RETRY_AFTER_MAX};

pub(super) struct PacerState {
    pub burst: f64,
    tokens: f64,
    /// When `tokens` was last brought up to date; during a pause, its end.
    updated: Duration,
    pause_until: Option<Duration>,
    /// Counts overshoots; a request admitted before the latest one began
    /// was part of it.
    overshoots: u64,
    pub in_flight: usize,
    #[cfg(test)]
    pub admitted: u64,
}

impl PacerState {
    pub(super) fn new(burst: f64) -> Self {
        Self {
            burst,
            tokens: burst,
            updated: Duration::ZERO,
            pause_until: None,
            overshoots: 0,
            in_flight: 0,
            #[cfg(test)]
            admitted: 0,
        }
    }

    /// How long until one more request may go, pause and bucket together.
    pub(super) fn wait(&mut self, now: Duration) -> Duration {
        if let Some(until) = self.pause_until.filter(|until| *until > now) {
            return until - now;
        }
        self.refill(now);
        if self.tokens + 1e-9 >= 1.0 {
            return Duration::ZERO;
        }
        Duration::from_secs_f64((1.0 - self.tokens) / REFILL_PER_SEC).max(Duration::from_micros(1))
    }

    /// Spend a token, only after [`Self::wait`] answered zero. The request's
    /// overshoot count, for [`Self::refused`].
    pub(super) fn take(&mut self) -> u64 {
        self.tokens = (self.tokens - 1.0).max(0.0);
        self.in_flight += 1;
        #[cfg(test)]
        {
            self.admitted += 1;
        }
        self.overshoots
    }

    fn refill(&mut self, now: Duration) {
        if now > self.updated {
            let gained = (now - self.updated).as_secs_f64() * REFILL_PER_SEC;
            self.tokens = self.burst.min(self.tokens + gained);
            self.updated = now;
        }
    }

    /// Ed refused a request admitted at overshoot count `admitted`: pause
    /// everyone, halve the burst, and refill from empty after the pause. A
    /// request sent before the latest pause began belongs to that overshoot
    /// and changes nothing. Returns how long callers now wait.
    pub(super) fn refused(
        &mut self,
        now: Duration,
        retry_after: Option<&str>,
        admitted: u64,
    ) -> Duration {
        if admitted < self.overshoots {
            return self.pause_wait(now);
        }
        self.overshoots += 1;
        let pause = parse_retry_after(retry_after).unwrap_or(REFUSED_PAUSE);
        self.burst = (self.burst / 2.0).max(MIN_BURST).min(self.burst);
        let until = self.pause_until.map_or(now + pause, |p| p.max(now + pause));
        self.pause_until = Some(until);
        self.tokens = 0.0;
        self.updated = until;
        pause
    }

    pub(super) fn pause_wait(&self, now: Duration) -> Duration {
        self.pause_until
            .map_or(Duration::ZERO, |until| until.saturating_sub(now))
    }
}

impl Default for PacerState {
    fn default() -> Self {
        Self::new(BURST)
    }
}

/// `Retry-After` in whole or fractional seconds, clamped to 1–60 s.
fn parse_retry_after(raw: Option<&str>) -> Option<Duration> {
    let secs = raw?.trim().parse::<f64>().ok()?;
    if !secs.is_finite() || secs < 0.0 {
        return None;
    }
    Some(Duration::from_secs_f64(
        secs.clamp(1.0, RETRY_AFTER_MAX.as_secs_f64()),
    ))
}
