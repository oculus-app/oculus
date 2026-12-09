use serde_json::json;

use crate::sources::canvas::{CanvasError, SessionProbe};

use super::{answer, paused, read, refused, rig, signed_out};

/// What the error says: the sign-in's reason in an internal build, the plain
/// expiry in a published one.
const PAUSED_SAYS: &str = if cfg!(feature = "internal-okta") {
    "Automatic sign-in is paused"
} else {
    "sign in again from Settings"
};

#[test]
fn a_401_whose_sign_in_was_refused_is_expired_with_the_reason() {
    let r = rig(|_, _| refused(401, &[], b"{}", paused()));
    let err = r.canvas.get("/api/v1/users/self").unwrap_err();
    assert_eq!(err, CanvasError::Expired(read(paused())));
    assert!(err.to_string().contains(PAUSED_SAYS), "{err}");
}

#[test]
fn a_probe_of_an_expired_session_is_rejected_with_the_sign_in_reason() {
    let r = rig(|_, _| refused(401, &[], b"{}", paused()));
    match r.canvas.probe() {
        SessionProbe::Rejected(why) => {
            assert!(why.contains(PAUSED_SAYS), "{why}")
        }
        _ => panic!("expected Rejected"),
    }
}

#[test]
fn a_missing_session_whose_sign_in_failed_is_expired() {
    let r = rig(|_, _| {
        (
            json!({"error": "missing", "detail": "no canvas session is stored",
                   "signin": signed_out()}),
            vec![],
        )
    });
    assert_eq!(
        r.canvas.get("/x").unwrap_err(),
        CanvasError::Expired(read(signed_out()))
    );
    assert!(matches!(r.canvas.probe(), SessionProbe::Rejected(_)));
}

#[test]
fn a_401_after_a_sign_in_that_worked_is_still_expired() {
    let r = rig(|_, _| answer(401, &[], br#"{"status":"unauthenticated"}"#));
    assert_eq!(r.canvas.get("/x").unwrap_err(), CanvasError::Expired(None));
}

#[test]
fn a_401_that_says_the_user_may_not_is_an_answer_not_an_expiry() {
    let r = rig(|_, _| answer(401, &[], br#"{"status":"unauthorized","errors":[]}"#));
    assert_eq!(r.canvas.get("/api/v1/courses/1/x").unwrap().status, 401);
    assert!(r.canvas.expired().is_none());
}

#[test]
fn a_redirect_to_the_sso_host_or_canvas_login_is_expired() {
    for location in [
        "https://sso.unimelb.edu.au/app/canvas/sso/saml",
        "/login/saml",
    ] {
        let r = rig(move |_, _| answer(302, &[("location", location)], b""));
        assert_eq!(
            r.canvas.get("/api/v1/users/self").unwrap_err(),
            CanvasError::Expired(None),
            "{location}"
        );
    }
}

#[test]
fn after_the_first_expiry_every_request_fails_without_asking_keyd_again() {
    let r = rig(|_, _| refused(401, &[], b"{}", paused()));
    r.canvas.get("/a").unwrap_err();
    assert_eq!(r.forwards().len(), 1);
    let again = r.canvas.get("/b").unwrap_err();
    assert_eq!(again, CanvasError::Expired(read(paused())));
    assert_eq!(r.forwards().len(), 1);
    assert_eq!(
        r.canvas.expired(),
        Some(CanvasError::Expired(read(paused())))
    );
}

/// Canvas's body for a course an expired session can no longer see.
const GONE: &[u8] = br#"{"errors":[{"message":"The specified resource does not exist."}]}"#;

#[test]
fn an_api_404_checks_the_session_and_is_sent_again_once_keyd_signed_in() {
    let tabs = std::sync::atomic::AtomicUsize::new(0);
    let r = rig(move |h, _| match h["path"].as_str().unwrap() {
        "/api/v1/courses/5/tabs" if tabs.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0 => {
            answer(404, &[], GONE)
        }
        "/api/v1/courses/5/tabs" => answer(200, &[], b"[]"),
        _ => answer(200, &[], br#"{"name":"A"}"#),
    });
    assert_eq!(
        r.canvas.get_json("/api/v1/courses/5/tabs").unwrap(),
        json!([])
    );
    assert_eq!(
        r.paths(),
        [
            "/api/v1/courses/5/tabs",
            "/api/v1/users/self",
            "/api/v1/courses/5/tabs"
        ]
    );
}

#[test]
fn a_404_on_a_live_session_is_the_answer_and_checks_the_session_once() {
    let r = rig(|h, _| match h["path"].as_str().unwrap() {
        "/api/v1/users/self" => answer(200, &[], br#"{"name":"A"}"#),
        _ => answer(404, &[], GONE),
    });
    assert_eq!(r.canvas.get("/api/v1/courses/5/tabs").unwrap().status, 404);
    assert_eq!(r.canvas.get("/api/v1/courses/6/tabs").unwrap().status, 404);
    assert_eq!(r.canvas.get("/courses/6/pages/x").unwrap().status, 404);
    assert_eq!(
        r.paths(),
        [
            "/api/v1/courses/5/tabs",
            "/api/v1/users/self",
            "/api/v1/courses/5/tabs",
            "/api/v1/courses/6/tabs",
            "/courses/6/pages/x"
        ]
    );
}

#[test]
fn an_api_404_whose_session_check_could_not_sign_in_is_expired() {
    let r = rig(|h, _| match h["path"].as_str().unwrap() {
        "/api/v1/users/self" => refused(401, &[], b"{}", paused()),
        _ => answer(404, &[], GONE),
    });
    assert_eq!(
        r.canvas.get_json("/api/v1/courses/5/tabs").unwrap_err(),
        CanvasError::Expired(read(paused()))
    );
    assert!(r.canvas.expired().is_some());
}

#[test]
fn concurrent_api_404s_share_one_session_probe_and_both_retry() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Barrier};
    use std::time::{Duration, Instant};

    use crate::sources::canvas::Canvas;
    use crate::test_support::{FakeKeyd, Scratch};

    let dir = Scratch::new("canvas-sf-ok");
    crate::sources::institution::save(&dir, &crate::sources::institution::unimelb()).unwrap();

    let initial_404s = Arc::new(Barrier::new(2));
    let tabs5 = Arc::new(AtomicUsize::new(0));
    let tabs6 = Arc::new(AtomicUsize::new(0));
    let probe_ready = Arc::new(std::sync::Mutex::new(None::<Arc<Canvas>>));
    let probe_ready_h = Arc::clone(&probe_ready);

    let keyd = FakeKeyd::start_concurrent(&dir, move |h, _| match h["path"].as_str().unwrap() {
        "/api/v1/courses/5/tabs" => {
            if tabs5.fetch_add(1, Ordering::SeqCst) == 0 {
                initial_404s.wait();
                answer(404, &[], GONE)
            } else {
                answer(200, &[], b"[5]")
            }
        }
        "/api/v1/courses/6/tabs" => {
            if tabs6.fetch_add(1, Ordering::SeqCst) == 0 {
                initial_404s.wait();
                answer(404, &[], GONE)
            } else {
                answer(200, &[], b"[6]")
            }
        }
        "/api/v1/users/self" => {
            // Hold the single probe until the second 404 thread is waiting on it.
            let deadline = Instant::now() + Duration::from_secs(2);
            while Instant::now() < deadline {
                if let Some(c) = probe_ready_h.lock().unwrap().as_ref() {
                    if c.probe_waiters() >= 1 {
                        break;
                    }
                }
                std::thread::yield_now();
            }
            answer(200, &[], br#"{"name":"A"}"#)
        }
        other => panic!("unexpected {other}"),
    });

    let canvas = Arc::new(Canvas::open(&dir));
    *probe_ready.lock().unwrap() = Some(Arc::clone(&canvas));

    let c1 = Arc::clone(&canvas);
    let c2 = Arc::clone(&canvas);
    let t1 = std::thread::spawn(move || c1.get_json("/api/v1/courses/5/tabs").unwrap());
    let t2 = std::thread::spawn(move || c2.get_json("/api/v1/courses/6/tabs").unwrap());

    assert_eq!(t1.join().unwrap(), json!([5]));
    assert_eq!(t2.join().unwrap(), json!([6]));

    let paths: Vec<String> = keyd
        .requests()
        .into_iter()
        .filter(|(h, _)| h["op"] == "forward")
        .map(|(h, _)| h["path"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(
        paths
            .iter()
            .filter(|p| p.as_str() == "/api/v1/users/self")
            .count(),
        1,
        "expected exactly one session probe: {paths:?}"
    );
    assert_eq!(
        paths
            .iter()
            .filter(|p| p.as_str() == "/api/v1/courses/5/tabs")
            .count(),
        2
    );
    assert_eq!(
        paths
            .iter()
            .filter(|p| p.as_str() == "/api/v1/courses/6/tabs")
            .count(),
        2
    );
}

#[test]
fn concurrent_api_404s_both_fail_expired_when_single_probe_fails() {
    use std::sync::{Arc, Barrier};
    use std::time::{Duration, Instant};

    use crate::sources::canvas::Canvas;
    use crate::test_support::{FakeKeyd, Scratch};

    let dir = Scratch::new("canvas-sf-exp");
    crate::sources::institution::save(&dir, &crate::sources::institution::unimelb()).unwrap();

    let initial_404s = Arc::new(Barrier::new(2));
    let probe_ready = Arc::new(std::sync::Mutex::new(None::<Arc<Canvas>>));
    let probe_ready_h = Arc::clone(&probe_ready);

    let keyd = FakeKeyd::start_concurrent(&dir, move |h, _| match h["path"].as_str().unwrap() {
        "/api/v1/users/self" => {
            let deadline = Instant::now() + Duration::from_secs(2);
            while Instant::now() < deadline {
                if let Some(c) = probe_ready_h.lock().unwrap().as_ref() {
                    if c.probe_waiters() >= 1 {
                        break;
                    }
                }
                std::thread::yield_now();
            }
            refused(401, &[], b"{}", paused())
        }
        _ => {
            initial_404s.wait();
            answer(404, &[], GONE)
        }
    });

    let canvas = Arc::new(Canvas::open(&dir));
    *probe_ready.lock().unwrap() = Some(Arc::clone(&canvas));

    let c1 = Arc::clone(&canvas);
    let c2 = Arc::clone(&canvas);
    let t1 = std::thread::spawn(move || c1.get_json("/api/v1/courses/5/tabs").unwrap_err());
    let t2 = std::thread::spawn(move || c2.get_json("/api/v1/courses/6/tabs").unwrap_err());

    assert_eq!(t1.join().unwrap(), CanvasError::Expired(read(paused())));
    assert_eq!(t2.join().unwrap(), CanvasError::Expired(read(paused())));

    let probes = keyd
        .requests()
        .into_iter()
        .filter(|(h, _)| h["op"] == "forward" && h["path"] == "/api/v1/users/self")
        .count();
    assert_eq!(probes, 1);
}
