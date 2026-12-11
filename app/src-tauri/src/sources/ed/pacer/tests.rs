use super::state::PacerState;
use super::{Pacer, Stopped, BURST, MAX_IN_FLIGHT, MIN_BURST, REFUSED_PAUSE};
use crate::providers::ratelimit::hold;
use crate::sources::ed::Ed;
use crate::test_support::{FakeKeyd, Scratch};

use serde_json::json;

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const MS: Duration = Duration::from_millis(1);
/// Long enough for a blocked thread to have been let through, were it free.
const SETTLE: Duration = Duration::from_millis(30);
const PROMPTLY: Duration = Duration::from_secs(2);

fn admit(state: &mut PacerState, now: Duration) -> Duration {
    let wait = state.wait(now);
    if wait.is_zero() {
        let _ = state.take();
        state.in_flight -= 1;
    }
    wait
}

#[test]
fn the_burst_goes_at_once_and_then_one_every_quarter_second() {
    let mut state = PacerState::default();
    for _ in 0..BURST as usize {
        assert_eq!(admit(&mut state, Duration::ZERO), Duration::ZERO);
    }
    assert_eq!(admit(&mut state, Duration::ZERO), 250 * MS);
    assert!(!admit(&mut state, 249 * MS).is_zero());
    for i in 1..=20 {
        assert_eq!(admit(&mut state, 250 * MS * i), Duration::ZERO, "{i}");
        assert!(!admit(&mut state, 250 * MS * i).is_zero(), "{i}");
    }
}

#[test]
fn a_thread_blocked_on_the_bucket_goes_when_the_clock_reaches_its_token() {
    let (pacer, clock) = Pacer::on_virtual_time(BURST, false);
    for _ in 0..BURST as usize {
        drop(pacer.acquire(&|| false).unwrap());
    }
    let (tx, rx) = mpsc::channel();
    let waiter = Arc::clone(&pacer);
    std::thread::spawn(move || {
        let permit = waiter.acquire(&|| false);
        tx.send(permit.is_ok()).unwrap();
    });
    clock.advance(249 * MS);
    assert!(rx.recv_timeout(SETTLE).is_err(), "let through early");
    clock.advance(MS);
    assert!(rx.recv_timeout(PROMPTLY).unwrap());
}

#[test]
fn eight_threads_never_have_more_than_the_cap_in_flight() {
    let pacer = Pacer::for_tests();
    let now = Arc::new(AtomicUsize::new(0));
    let most = Arc::new(AtomicUsize::new(0));
    let threads: Vec<_> = (0..8)
        .map(|_| {
            let (pacer, now, most) = (Arc::clone(&pacer), Arc::clone(&now), Arc::clone(&most));
            std::thread::spawn(move || {
                for _ in 0..60 {
                    let permit = pacer.acquire(&|| false).unwrap();
                    let n = now.fetch_add(1, Ordering::SeqCst) + 1;
                    most.fetch_max(n, Ordering::SeqCst);
                    std::thread::yield_now();
                    now.fetch_sub(1, Ordering::SeqCst);
                    drop(permit);
                }
            })
        })
        .collect();
    for t in threads {
        t.join().unwrap();
    }
    assert!(most.load(Ordering::SeqCst) <= MAX_IN_FLIGHT, "{most:?}");
    assert_eq!(pacer.in_flight(), 0);
    assert_eq!(pacer.admitted(), 480);
}

#[test]
fn a_refusal_pauses_every_caller_then_refills_from_empty_with_half_the_burst() {
    let (pacer, clock) = Pacer::on_virtual_time(BURST, false);
    let first = pacer.acquire(&|| false).unwrap();
    let second = pacer.acquire(&|| false).unwrap();
    let refusal = first.refused(None);
    assert_eq!(refusal.pause, REFUSED_PAUSE);
    assert_eq!(refusal.burst, BURST / 2.0);
    // A request already in flight when Ed refused is part of the same overshoot.
    second.refused(None);
    assert_eq!(pacer.burst(), BURST / 2.0);

    let (tx, rx) = mpsc::channel();
    for _ in 0..3 {
        let (pacer, tx) = (Arc::clone(&pacer), tx.clone());
        std::thread::spawn(move || {
            let permit = pacer.acquire(&|| false).unwrap();
            tx.send(()).unwrap();
            drop(permit);
        });
    }
    let (pacer2, tx2) = (Arc::clone(&pacer), tx.clone());
    std::thread::spawn(move || {
        pacer2.wait_pause(&|| false).unwrap();
        tx2.send(()).unwrap();
    });
    clock.advance(REFUSED_PAUSE - MS);
    assert!(
        rx.recv_timeout(SETTLE).is_err(),
        "a caller went during the pause"
    );
    clock.advance(MS);
    // The pause is over; the bucket is empty, so only `wait_pause` returns.
    rx.recv_timeout(PROMPTLY).unwrap();
    assert!(rx.recv_timeout(SETTLE).is_err(), "the bucket was not empty");
    for _ in 0..3 {
        clock.advance(250 * MS);
        rx.recv_timeout(PROMPTLY).unwrap();
    }

    // A later overshoot halves again, down to the floor.
    for _ in 0..5 {
        clock.advance(Duration::from_secs(10));
        pacer.acquire(&|| false).unwrap().refused(None);
    }
    assert_eq!(pacer.burst(), MIN_BURST);
}

#[test]
fn a_late_refusal_of_a_request_sent_before_the_pause_changes_nothing() {
    let mut state = PacerState::default();
    let (first, second) = (state.take(), state.take());
    state.refused(Duration::ZERO, None, first);
    assert_eq!(state.burst, BURST / 2.0);
    // Its answer arrives after the pause, when callers are going again.
    let later = Duration::from_secs(10);
    assert_eq!(state.refused(later, None, second), Duration::ZERO);
    assert_eq!(state.burst, BURST / 2.0);
    assert!(state.wait(later).is_zero());
    // A request sent since is a new overshoot.
    let third = state.take();
    assert_eq!(state.refused(later, None, third), REFUSED_PAUSE);
    assert_eq!(state.burst, BURST / 4.0);
}

#[test]
fn retry_after_sets_the_pause_within_a_minute() {
    for (header, pause) in [
        (Some("5"), Duration::from_secs(5)),
        (Some("600"), Duration::from_secs(60)),
        (Some("0"), Duration::from_secs(1)),
        (Some("soon"), REFUSED_PAUSE),
        (None, REFUSED_PAUSE),
    ] {
        let mut state = PacerState::default();
        let now = Duration::from_secs(3);
        assert_eq!(state.refused(now, header, 0), pause, "{header:?}");
        assert_eq!(state.wait(now), pause, "{header:?}");
    }
}

#[test]
fn a_cancelled_run_stops_waiting_at_once() {
    let (pacer, clock) = Pacer::on_virtual_time(BURST, false);
    pacer.acquire(&|| false).unwrap().refused(Some("60"));
    let stop = Arc::new(AtomicBool::new(false));
    let (tx, rx) = mpsc::channel();
    for pause_only in [false, true] {
        let (pacer, stop, tx) = (Arc::clone(&pacer), Arc::clone(&stop), tx.clone());
        std::thread::spawn(move || {
            let check = || stop.load(Ordering::SeqCst);
            let ended = if pause_only {
                pacer.wait_pause(&check)
            } else {
                pacer.acquire(&check).map(drop)
            };
            tx.send(ended).unwrap();
        });
    }
    assert!(rx.recv_timeout(SETTLE).is_err());
    stop.store(true, Ordering::SeqCst);
    assert_eq!(rx.recv_timeout(PROMPTLY).unwrap(), Err(Stopped));
    assert_eq!(rx.recv_timeout(PROMPTLY).unwrap(), Err(Stopped));
    assert!(clock.now() < Duration::from_secs(1));
}

#[test]
fn a_cancelled_wait_on_wall_time_ends_within_a_poll() {
    let pacer = Pacer::on_wall_time();
    pacer.acquire(&|| false).unwrap().refused(Some("60"));
    let stop = Arc::new(AtomicBool::new(false));
    let (tx, rx) = mpsc::channel();
    let (waiter, flag) = (Arc::clone(&pacer), Arc::clone(&stop));
    std::thread::spawn(move || {
        tx.send(waiter.acquire(&|| flag.load(Ordering::SeqCst)).map(drop))
            .unwrap();
    });
    stop.store(true, Ordering::SeqCst);
    assert_eq!(rx.recv_timeout(PROMPTLY).unwrap(), Err(Stopped));
}

#[test]
fn every_client_in_the_process_shares_one_pacer() {
    assert!(Arc::ptr_eq(&Pacer::shared(), &Pacer::shared()));
}

/// An oculus-keyd that answers every Ed request with `{}` and counts them.
fn keyd_answering(dir: &Scratch) -> FakeKeyd {
    FakeKeyd::start(dir, |header, _| match header["op"].as_str().unwrap() {
        "forward" => (json!({"status": 200, "headers": []}), b"{}".to_vec()),
        _ => (json!({}), vec![]),
    })
}

#[test]
fn renewing_the_token_waits_its_turn_like_any_request() {
    let dir = Scratch::new("ed-pacer-renew");
    let _keyd = keyd_answering(&dir);
    let pacer = Pacer::for_tests();
    let ed = Ed::open(&dir).with_pacer(Arc::clone(&pacer));
    ed.renew();
    ed.whoami().unwrap();
    assert_eq!(pacer.admitted(), 2);
}

/// Ed as the recording measured it: a bucket of 250 refilling at 4.3 a second,
/// on the pacer's own clock.
struct EdModel {
    tokens: f64,
    at: Duration,
    refused: usize,
    answered: usize,
}

impl EdModel {
    fn new() -> Self {
        EdModel {
            tokens: 250.0,
            at: Duration::ZERO,
            refused: 0,
            answered: 0,
        }
    }

    fn admit(&mut self, now: Duration) -> bool {
        let gained = now.saturating_sub(self.at).as_secs_f64() * 4.3;
        self.tokens = (self.tokens + gained).min(250.0);
        self.at = self.at.max(now);
        if self.tokens >= 1.0 {
            self.tokens -= 1.0;
            self.answered += 1;
            true
        } else {
            self.refused += 1;
            false
        }
    }
}

/// `details` thread reads through a pacer with `burst`, against [`EdModel`],
/// from `workers` threads at once.
fn run_against_model(burst: f64, details: usize, workers: usize) -> (EdModel, Arc<Pacer>) {
    let dir = Scratch::new("ed-pacer-model");
    let (pacer, clock) = Pacer::on_virtual_time(burst, true);
    let model = Arc::new(Mutex::new(EdModel::new()));
    let seen = Arc::clone(&model);
    let _keyd = FakeKeyd::start_concurrent(&dir, move |header, _| {
        match header["op"].as_str().unwrap() {
            "forward" if hold(&seen).admit(clock.now()) => {
                (json!({"status": 200, "headers": []}), b"{}".to_vec())
            }
            "forward" => (
                json!({"status": 429, "headers": [["content-type", "application/json"]]}),
                br#"{"code":"rate_limited","message":"Too many requests"}"#.to_vec(),
            ),
            _ => (json!({}), vec![]),
        }
    });
    let ed = Ed::open(&dir).with_pacer(Arc::clone(&pacer));
    let next = AtomicUsize::new(0);
    std::thread::scope(|s| {
        for _ in 0..workers {
            s.spawn(|| {
                while next.fetch_add(1, Ordering::SeqCst) < details {
                    ed.thread_detail(&json!({ "id": 1 })).unwrap();
                }
            });
        }
    });
    let model = std::mem::replace(&mut *hold(&model), EdModel::new());
    (model, pacer)
}

#[test]
fn eight_hundred_thread_reads_are_never_refused() {
    for workers in [1, MAX_IN_FLIGHT] {
        let (model, pacer) = run_against_model(BURST, 800, workers);
        assert_eq!(model.refused, 0, "{workers} workers");
        assert_eq!(model.answered, 800);
        assert_eq!(pacer.burst(), BURST);
    }
}

#[test]
fn a_burst_larger_than_eds_is_refused_once_and_then_halved() {
    let (model, pacer) = run_against_model(400.0, 800, 1);
    assert_eq!(model.refused, 1);
    assert_eq!(model.answered, 800);
    assert_eq!(pacer.burst(), 200.0);

    // Requests already in flight may be refused with it, as one overshoot.
    let (model, pacer) = run_against_model(400.0, 800, MAX_IN_FLIGHT);
    assert!(
        (1..=MAX_IN_FLIGHT).contains(&model.refused),
        "{}",
        model.refused
    );
    assert_eq!(model.answered, 800);
    assert_eq!(pacer.burst(), 200.0);
}
