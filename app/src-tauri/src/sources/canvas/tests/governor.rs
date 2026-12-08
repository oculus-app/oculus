//! Governor unit and concurrency tests: bucket model, in-flight cap, shared
//! pauses, and interruptible waits.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Barrier};
use std::time::{Duration, Instant};

use keyd_core::okta::LoginError;

use crate::sources::canvas::governor::{Governor, MAX_IN_FLIGHT};
use crate::sources::canvas::{Canvas, CanvasError, CANCELLED};

use super::{answer, refused, rig};

#[test]
fn shared_governor_is_a_process_wide_singleton() {
    let a = Governor::shared();
    let b = Governor::shared();
    assert!(Arc::ptr_eq(&a, &b));
}

#[test]
fn sequential_healthy_requests_never_wait() {
    let r = rig(|_, _| answer(200, &[("x-rate-limit-remaining", "695.5")], b"{}"));
    for i in 0..25 {
        assert_eq!(
            r.canvas.get(&format!("/api/v1/item/{i}")).unwrap().status,
            200
        );
    }
    assert_eq!(r.canvas.governor().waits(), 0);
    assert_eq!(r.canvas.governor().in_flight(), 0);
}

#[test]
fn headerless_deployments_enforce_only_the_in_flight_limit() {
    let (gov, _clock) = Governor::with_manual_clock();
    let mut permits = Vec::new();
    for _ in 0..MAX_IN_FLIGHT {
        permits.push(gov.acquire(&|| false).unwrap());
    }
    assert_eq!(gov.in_flight(), MAX_IN_FLIGHT);
    assert_eq!(gov.waits(), 0);
    // Completing with no header keeps bucket checks off.
    for p in permits {
        p.complete(None);
    }
    assert_eq!(gov.in_flight(), 0);
}

#[test]
fn what_requests_ended_without_a_header_cost_refills_away() {
    let (gov, clock) = Governor::with_manual_clock();
    gov.observe(Some(650.0));
    let calls = AtomicUsize::new(0);
    let gave_up = || calls.fetch_add(1, Ordering::SeqCst) > 200;
    // Each costs 50 and five seconds refill 50, so none waits long; a cost
    // held against the 700-unit cap would stop the thirteenth for good.
    for _ in 0..40 {
        clock.advance(Duration::from_secs(5));
        gov.acquire(&gave_up).unwrap().complete(None);
    }
    clock.advance(Duration::from_secs(100));
    let held: Vec<_> = (0..MAX_IN_FLIGHT)
        .map(|_| gov.acquire(&gave_up).unwrap())
        .collect();
    assert_eq!(gov.in_flight(), MAX_IN_FLIGHT);
    drop(held);
    assert_eq!(gov.in_flight(), 0);
}

#[test]
fn bucket_model_admits_only_what_the_estimate_covers() {
    let (gov, clock) = Governor::with_manual_clock();
    gov.observe(Some(120.0));

    let (got_tx, got_rx) = mpsc::channel::<usize>();
    let mut release_txs = Vec::new();
    let active = Arc::new(AtomicUsize::new(0));
    let peak = Arc::new(AtomicUsize::new(0));
    let mut handles = Vec::new();

    for id in 0..8 {
        let gov = Arc::clone(&gov);
        let got_tx = got_tx.clone();
        let (rel_tx, rel_rx) = mpsc::channel::<()>();
        release_txs.push(rel_tx);
        let active = Arc::clone(&active);
        let peak = Arc::clone(&peak);
        handles.push(std::thread::spawn(move || {
            let permit = gov.acquire(&|| false).unwrap();
            let now = active.fetch_add(1, Ordering::SeqCst) + 1;
            peak.fetch_max(now, Ordering::SeqCst);
            got_tx.send(id).unwrap();
            rel_rx.recv().unwrap();
            active.fetch_sub(1, Ordering::SeqCst);
            drop(permit);
        }));
    }

    // At t=0 (remaining=120), 120 - 50*1 = 70 < 100, so zero requests proceed.
    let deadline = Instant::now() + Duration::from_secs(1);
    while gov.waits() < 8 && Instant::now() < deadline {
        std::thread::yield_now();
    }
    assert_eq!(gov.in_flight(), 0);
    assert!(got_rx.try_recv().is_err());

    // At t=3s (estimated=150), 150 - 50*1 = 100 >= 100, while a 2nd needs 200.
    clock.advance(Duration::from_secs(3));
    let first = got_rx.recv_timeout(Duration::from_secs(1)).unwrap();
    assert!(got_rx.recv_timeout(Duration::from_millis(30)).is_err());
    assert_eq!(gov.in_flight(), 1);

    // Releasing it without a new figure from Canvas frees no headroom: the
    // estimate still owes the 50 it was let through on.
    release_txs[first].send(()).unwrap();
    assert!(got_rx.recv_timeout(Duration::from_millis(30)).is_err());
    assert_eq!(peak.load(Ordering::SeqCst), 1);

    // At t=8s (estimated=200), 200 - 50*2 = 100 >= 100: the next goes.
    clock.advance(Duration::from_secs(5));
    let second = got_rx.recv_timeout(Duration::from_secs(1)).unwrap();
    assert!(got_rx.recv_timeout(Duration::from_millis(30)).is_err());

    // A figure from Canvas replaces the estimate and what was owed on it:
    // 240 covers two more (240 - 50*2 = 140) and not a third (90 < 100).
    gov.observe(Some(240.0));
    let third = got_rx.recv_timeout(Duration::from_secs(1)).unwrap();
    let fourth = got_rx.recv_timeout(Duration::from_secs(1)).unwrap();
    assert!(got_rx.recv_timeout(Duration::from_millis(30)).is_err());
    assert_eq!(gov.in_flight(), 3);

    // Refill past 500 so all remaining threads can proceed concurrently.
    clock.advance(Duration::from_secs(30));
    release_txs[second].send(()).unwrap();
    release_txs[third].send(()).unwrap();
    release_txs[fourth].send(()).unwrap();
    for _ in 0..4 {
        let id = got_rx.recv_timeout(Duration::from_secs(1)).unwrap();
        release_txs[id].send(()).unwrap();
    }
    for h in handles {
        h.join().unwrap();
    }
    assert_eq!(gov.in_flight(), 0);
}

#[test]
fn in_flight_never_exceeds_limit_under_32_threads() {
    let gov = Governor::for_tests();
    let start = Arc::new(Barrier::new(32));
    let active = Arc::new(AtomicUsize::new(0));
    let peak = Arc::new(AtomicUsize::new(0));
    let mut handles = Vec::new();

    for _ in 0..32 {
        let gov = Arc::clone(&gov);
        let start = Arc::clone(&start);
        let active = Arc::clone(&active);
        let peak = Arc::clone(&peak);
        handles.push(std::thread::spawn(move || {
            start.wait();
            for _ in 0..4 {
                let permit = gov.acquire(&|| false).unwrap();
                let now = active.fetch_add(1, Ordering::SeqCst) + 1;
                peak.fetch_max(now, Ordering::SeqCst);
                assert!(
                    now <= MAX_IN_FLIGHT,
                    "in-flight {now} exceeded {MAX_IN_FLIGHT}"
                );
                std::thread::yield_now();
                active.fetch_sub(1, Ordering::SeqCst);
                permit.complete(Some(690.0));
            }
        }));
    }

    for h in handles {
        h.join().unwrap();
    }
    assert!(peak.load(Ordering::SeqCst) <= MAX_IN_FLIGHT);
    assert_eq!(gov.in_flight(), 0);
}

#[test]
fn shared_pause_holds_other_canvas_clients_and_sizes_from_headers() {
    let (gov, clock) = Governor::with_manual_clock();

    // 1. Observed remaining=0 with in_flight=0 -> needs 150 -> 15s pause.
    let p = gov.acquire(&|| false).unwrap();
    p.throttled(Some(0.0), None, 0);

    let gov_other = Arc::clone(&gov);
    let (tx, rx) = mpsc::channel();
    let waiter = std::thread::spawn(move || {
        let p = gov_other.acquire(&|| false).unwrap();
        tx.send(()).unwrap();
        p.complete(Some(650.0));
    });
    // Still paused at 14s.
    clock.advance(Duration::from_secs(14));
    assert!(rx.recv_timeout(Duration::from_millis(30)).is_err());
    // Released at 15s.
    clock.advance(Duration::from_secs(1));
    rx.recv_timeout(Duration::from_secs(1)).unwrap();
    waiter.join().unwrap();

    // 2. Retry-After without remaining -> uses Retry-After (7s).
    let (gov2, clock2) = Governor::with_manual_clock();
    gov2.acquire(&|| false)
        .unwrap()
        .throttled(None, Some("7"), 0);
    let g2 = Arc::clone(&gov2);
    let (tx2, rx2) = mpsc::channel();
    let w2 = std::thread::spawn(move || {
        g2.wait_pause(&|| false).unwrap();
        tx2.send(()).unwrap();
    });
    clock2.advance(Duration::from_secs(6));
    assert!(rx2.recv_timeout(Duration::from_millis(30)).is_err());
    clock2.advance(Duration::from_secs(1));
    rx2.recv_timeout(Duration::from_secs(1)).unwrap();
    w2.join().unwrap();

    // 3. No remaining and no Retry-After -> exponential backoff 2, 4, 8, 16, 30, 30.
    let expected_secs = [2, 4, 8, 16, 30, 30];
    for (attempt, secs) in expected_secs.into_iter().enumerate() {
        let (g, c) = Governor::with_manual_clock();
        g.acquire(&|| false)
            .unwrap()
            .throttled(None, None, attempt as u32);
        let g_w = Arc::clone(&g);
        let (tx, rx) = mpsc::channel();
        let w = std::thread::spawn(move || {
            g_w.wait_pause(&|| false).unwrap();
            tx.send(()).unwrap();
        });
        c.advance(Duration::from_secs(secs - 1));
        assert!(
            rx.recv_timeout(Duration::from_millis(25)).is_err(),
            "attempt {attempt} woke early"
        );
        c.advance(Duration::from_secs(1));
        rx.recv_timeout(Duration::from_secs(1)).unwrap();
        w.join().unwrap();
    }
}

#[test]
fn shared_pause_from_one_canvas_holds_a_second_canvas_sharing_its_governor() {
    let (gov, clock) = Governor::with_manual_clock();
    let r = rig(|_, _| answer(200, &[("x-rate-limit-remaining", "680")], b"{}"));
    let second = Canvas::open(&r.dir).with_governor(Arc::clone(&gov));

    // First client records a throttle with Retry-After: 10.
    gov.acquire(&|| false)
        .unwrap()
        .throttled(None, Some("10"), 0);

    let (tx, rx) = mpsc::channel();
    let handle = std::thread::spawn(move || {
        let status = second.get("/api/v1/other").unwrap().status;
        tx.send(status).unwrap();
    });

    clock.advance(Duration::from_secs(9));
    assert!(rx.recv_timeout(Duration::from_millis(30)).is_err());
    clock.advance(Duration::from_secs(1));
    assert_eq!(rx.recv_timeout(Duration::from_secs(1)).unwrap(), 200);
    handle.join().unwrap();
}

#[test]
fn cancellation_during_governor_wait_returns_promptly() {
    let gov = Governor::with_system_clock();
    // Establish a long shared pause (30s) on the real clock.
    gov.acquire(&|| false)
        .unwrap()
        .throttled(None, Some("30"), 0);

    let r = rig(|_, _| answer(200, &[], b"{}"));
    let cancelled = Arc::new(AtomicBool::new(false));
    let flag = Arc::clone(&cancelled);
    let canvas = Canvas::open(&r.dir)
        .with_governor(Arc::clone(&gov))
        .with_cancel(Arc::new(move || flag.load(Ordering::SeqCst)));

    let trigger = Arc::clone(&cancelled);
    let gov_watch = Arc::clone(&gov);
    let cancel_thread = std::thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(2);
        while gov_watch.waits() == 0 && Instant::now() < deadline {
            std::thread::yield_now();
        }
        trigger.store(true, Ordering::SeqCst);
    });

    let started = Instant::now();
    let err = canvas.get("/api/v1/courses").unwrap_err();
    let elapsed = started.elapsed();
    cancel_thread.join().unwrap();

    assert_eq!(err, CanvasError::Cancelled);
    assert!(
        elapsed < Duration::from_secs(2),
        "cancellation waited too long: {elapsed:?}"
    );
    assert!(r.forwards().is_empty());

    // Streamed downloads report the standard CANCELLED sentinel when stopped in a wait.
    let download_canvas = Canvas::open(&r.dir).with_governor(Arc::clone(&gov));
    let dl_err = download_canvas
        .download_to("/files/1", &r.dir.join("x.mp4"), &|_| {}, &|| true)
        .unwrap_err();
    assert_eq!(dl_err, CANCELLED);
}

#[test]
fn expiry_interrupts_a_governor_wait_with_expired() {
    let gov = Governor::with_system_clock();
    let r = rig(|_, _| refused(401, &[], b"{}", LoginError::SignedOut));
    let canvas = Canvas::open(&r.dir).with_governor(Arc::clone(&gov));
    // Latch expiry first.
    assert_eq!(
        canvas.get("/a").unwrap_err(),
        CanvasError::Expired(Some(LoginError::SignedOut))
    );
    // Even under a 30s pause, a latched-expired Canvas returns immediately.
    gov.acquire(&|| false)
        .unwrap()
        .throttled(None, Some("30"), 0);
    let started = Instant::now();
    let err = canvas.get("/b").unwrap_err();
    assert_eq!(err, CanvasError::Expired(Some(LoginError::SignedOut)));
    assert!(started.elapsed() < Duration::from_secs(1));
}
