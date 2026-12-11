//! How many bytes of downloads the pool holds in memory at once. A download
//! reads its whole body before saving it, so each reserves the size Canvas
//! declares first. Reservations are granted in the order asked: a file that
//! does not fit waits, and the ones after it wait behind it.

use std::collections::VecDeque;
use std::sync::{Condvar, Mutex, PoisonError};
use std::time::Duration;

use crate::providers::ratelimit::hold;

/// About twenty typical lecture PDFs, or two files at the size cap.
pub(in crate::sync) const BUDGET: u64 = 256 * 1024 * 1024;

/// How often a waiting reservation asks whether the run has stopped.
const POLL: Duration = Duration::from_millis(100);

#[derive(Debug)]
struct State {
    free: u64,
    /// Tickets waiting, first come first served.
    line: VecDeque<u64>,
    next_ticket: u64,
    /// Every grant (+bytes) and release (-bytes) in order, for tests.
    #[cfg(test)]
    log: Vec<i64>,
}

#[derive(Debug)]
pub(in crate::sync) struct Budget {
    total: u64,
    state: Mutex<State>,
    turn: Condvar,
}

/// Bytes held until dropped.
pub(in crate::sync) struct Reservation<'a> {
    budget: &'a Budget,
    bytes: u64,
}

impl Budget {
    pub(in crate::sync) fn new(total: u64) -> Self {
        Budget {
            total: total.max(1),
            state: Mutex::new(State {
                free: total.max(1),
                line: VecDeque::new(),
                next_ticket: 0,
                #[cfg(test)]
                log: Vec::new(),
            }),
            turn: Condvar::new(),
        }
    }

    /// Waits for `bytes` (a file larger than the whole budget takes all of
    /// it, so it goes alone). `None` when `stop` says the run has stopped.
    pub(in crate::sync) fn reserve(
        &self,
        bytes: u64,
        stop: &dyn Fn() -> bool,
    ) -> Option<Reservation<'_>> {
        let bytes = bytes.clamp(1, self.total);
        let mut state = hold(&self.state);
        let ticket = state.next_ticket;
        state.next_ticket += 1;
        state.line.push_back(ticket);
        loop {
            if state.line.front() == Some(&ticket) && state.free >= bytes {
                state.line.pop_front();
                state.free -= bytes;
                #[cfg(test)]
                state.log.push(bytes as i64);
                drop(state);
                self.turn.notify_all();
                return Some(Reservation {
                    budget: self,
                    bytes,
                });
            }
            if stop() {
                state.line.retain(|t| *t != ticket);
                drop(state);
                self.turn.notify_all();
                return None;
            }
            state = self
                .turn
                .wait_timeout(state, POLL)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
    }

    #[cfg(test)]
    pub(in crate::sync) fn log(&self) -> Vec<i64> {
        hold(&self.state).log.clone()
    }
}

impl Drop for Reservation<'_> {
    fn drop(&mut self) {
        let mut state = hold(&self.budget.state);
        state.free += self.bytes;
        #[cfg(test)]
        state.log.push(-(self.bytes as i64));
        drop(state);
        self.budget.turn.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::Budget;

    #[test]
    fn a_file_that_does_not_fit_waits_and_the_ones_behind_it_too() {
        let budget = Budget::new(100);
        let first = budget.reserve(60, &|| false).unwrap();
        std::thread::scope(|scope| {
            let big = scope.spawn(|| budget.reserve(60, &|| false).map(|r| r.bytes));
            std::thread::sleep(std::time::Duration::from_millis(30));
            // 10 would fit, but it queues behind the 60 still waiting.
            let small = scope.spawn(|| budget.reserve(10, &|| false).map(|r| r.bytes));
            std::thread::sleep(std::time::Duration::from_millis(30));
            assert!(!big.is_finished() && !small.is_finished());
            drop(first);
            assert_eq!(big.join().unwrap(), Some(60));
            assert_eq!(small.join().unwrap(), Some(10));
        });
        let log = budget.log();
        assert_eq!(log[..3], [60, -60, 60], "the waiting 60 is granted first");
        assert_eq!(log.iter().sum::<i64>(), 0);
    }

    #[test]
    fn a_file_over_the_whole_budget_goes_alone_and_a_stop_gives_up() {
        let budget = Budget::new(100);
        let whole = budget.reserve(500, &|| false).unwrap();
        assert_eq!(whole.bytes, 100);
        assert!(budget.reserve(1, &|| true).is_none());
        drop(whole);
        assert!(budget.reserve(1, &|| false).is_some());
    }
}
