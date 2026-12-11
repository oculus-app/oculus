//! The session ops and the session routes, from the client, through the real
//! server loop and ops in memory.

use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use super::*;
use crate::forward::Routes;
#[cfg(feature = "okta")]
use crate::okta::LoginError;
use crate::ops::State;
use crate::platform::{memory, Role};
use crate::server::Server;
use crate::test_support::{Answer, FakeOrigin, Peers, Scratch, BUILD};
use crate::vault::{MasterKey, NoLegacy, StaticKey};

const COOKIE: &str = "canvas_session=SECRET-CANVAS==; _csrf_token=csrf1";
const TOKEN: &str = "SECRET.ED.TOKEN";
const WAIT: Option<Duration> = Some(Duration::from_secs(10));

fn serve(role: Role, routes: Routes, dir: &Scratch) -> Client {
    let state = State::new(
        BUILD,
        dir.0.clone(),
        Box::new(StaticKey(MasterKey::from_bytes([6; 32]))),
        Box::new(NoLegacy),
    )
    .with_routes(routes);
    let (listener, connector) = memory::listener();
    let server = Arc::new(Server::new(
        state,
        Box::new(Peers::admit_as(role)),
        Duration::from_secs(60),
    ));
    std::thread::spawn(move || server.run(&[listener]));
    Client::with_connector(
        PathBuf::from("memory"),
        Arc::new(move || Ok(connector.connect())),
    )
}

fn routes(canvas: &FakeOrigin, ed: &FakeOrigin) -> Routes {
    Routes::compiled()
        .with_origin("canvas", &canvas.origin)
        .unwrap()
        .with_origin("ed", &ed.origin)
        .unwrap()
}

/// A Canvas request with no session: keyd tries to sign in and has nothing
/// to sign in with, or, in a build without the sign-in, it is just missing.
fn no_canvas_session<T>(got: &Result<T, KeydError>) -> bool {
    #[cfg(feature = "okta")]
    return matches!(got, Err(KeydError::NoSession(_, LoginError::NotConfigured)));
    #[cfg(not(feature = "okta"))]
    return matches!(got, Err(KeydError::Missing(_)));
}

fn ok(body: &[u8]) -> Answer {
    Answer {
        status: 200,
        headers: vec![],
        body: body.to_vec(),
    }
}

#[test]
fn the_session_ops_round_trip_and_only_the_app_reads_a_cookie_back() {
    let (canvas, ed) = (
        FakeOrigin::start(|_| ok(b"")),
        FakeOrigin::start(|_| ok(b"")),
    );
    let dir = Scratch::new("client-session-ops");
    let app = serve(Role::App, routes(&canvas, &ed), &dir);
    let cli = serve(Role::Cli, routes(&canvas, &ed), &dir);

    assert_eq!(
        app.session_status().unwrap(),
        SessionStatus {
            canvas: false,
            sso: false,
            ed: false,
            authenticated: false,
            signed_out: false,
            generation: 0,
        }
    );
    cli.session_put(SessionKind::Canvas, COOKIE).unwrap();
    app.session_put(SessionKind::Sso, "sid=SECRET-SSO").unwrap();
    cli.session_put(SessionKind::Ed, TOKEN).unwrap();
    let status = cli.session_status().unwrap();
    assert!(SessionKind::ALL.into_iter().all(|k| status.has(k)));
    // Each `serve` is its own keyd, with its own count: the CLI's keyd saw two puts.
    assert_eq!(status.generation, 2, "each put is a change");
    assert_eq!(cli.session_status().unwrap().generation, 2, "a read is not");

    let cookies = app.session_get().unwrap();
    assert_eq!(cookies.canvas.as_deref(), Some(COOKIE));
    assert_eq!(cookies.sso.as_deref(), Some("sid=SECRET-SSO"));
    assert!(!format!("{cookies:?}").contains("SECRET"));
    assert!(matches!(cli.session_get(), Err(KeydError::Caller(_))));

    assert_eq!(
        cli.session_clear(&[SessionKind::Sso, SessionKind::Ed])
            .unwrap(),
        [SessionKind::Sso, SessionKind::Ed]
    );
    assert_eq!(
        app.session_clear(&SessionKind::ALL).unwrap(),
        [SessionKind::Canvas]
    );
    let cookies = app.session_get().unwrap();
    assert_eq!((cookies.canvas, cookies.sso), (None, None));
}

#[test]
fn a_value_keyd_cannot_carry_is_refused_by_the_client_and_by_keyd() {
    let (canvas, ed) = (
        FakeOrigin::start(|_| ok(b"")),
        FakeOrigin::start(|_| ok(b"")),
    );
    let dir = Scratch::new("client-session-big");
    let app = serve(Role::App, routes(&canvas, &ed), &dir);
    let big = "a".repeat(70 * 1024);
    assert!(matches!(
        app.session_put(SessionKind::Canvas, &big),
        Err(KeydError::Request(_))
    ));
    for bad in ["", "a=1\r\nHost: x"] {
        assert!(matches!(
            app.session_put(SessionKind::Canvas, bad),
            Err(KeydError::Request(_))
        ));
    }
    // Around the client's check, the header line is over keyd's limit.
    let raw = app.exchange(
        &json!({"op": "session_put", "kind": "canvas", "value": big}),
        &[],
        WAIT,
    );
    assert!(matches!(raw, Err(KeydError::Request(_))), "{raw:?}");
    let just_over = "a".repeat(crate::session::MAX_VALUE + 1);
    let raw = app.exchange(
        &json!({"op": "session_put", "kind": "canvas", "value": just_over}),
        &[],
        WAIT,
    );
    assert!(matches!(raw, Err(KeydError::Request(_))), "{raw:?}");
    assert!(!app.session_status().unwrap().canvas);
}

#[test]
fn the_generic_ops_cannot_write_a_session_but_has_reports_one() {
    let (canvas, ed) = (
        FakeOrigin::start(|_| ok(b"")),
        FakeOrigin::start(|_| ok(b"")),
    );
    let dir = Scratch::new("client-session-generic");
    let cli = serve(Role::Cli, routes(&canvas, &ed), &dir);
    for name in ["session.canvas", "session.sso", "session.ed"] {
        assert!(matches!(cli.store(name, "a=1"), Err(KeydError::Request(_))));
        assert!(matches!(cli.delete(name), Err(KeydError::Request(_))));
        assert!(!cli.has(name).unwrap());
    }
    cli.session_put(SessionKind::Ed, TOKEN).unwrap();
    assert!(cli.has("session.ed").unwrap());
}

#[test]
fn forward_attaches_each_session_and_the_client_never_sees_one() {
    let canvas = FakeOrigin::start(|_| Answer {
        status: 200,
        headers: vec![
            ("Set-Cookie", "canvas_session=ROTATED; Path=/".into()),
            ("Link", "<https://x.example/n>; rel=\"next\"".into()),
        ],
        body: b"[]".to_vec(),
    });
    let ed = FakeOrigin::start(|hit| ok(&hit.body));
    let dir = Scratch::new("client-session-forward");
    let cli = serve(Role::Cli, routes(&canvas, &ed), &dir);

    assert!(no_canvas_session(&cli.send(
        "canvas",
        "GET",
        "/api/v1/courses",
        &[],
        b"",
        WAIT
    )));
    assert!(matches!(
        cli.send("ed", "GET", "/api/threads/1", &[], b"", WAIT),
        Err(KeydError::Missing(_))
    ));
    cli.session_put(SessionKind::Canvas, COOKIE).unwrap();
    cli.session_put(SessionKind::Ed, TOKEN).unwrap();

    let got = cli
        .send(
            "canvas",
            "GET",
            "/api/v1/courses?include[]=term&per_page=100",
            &[("Accept", "application/json")],
            b"",
            WAIT,
        )
        .unwrap();
    assert_eq!((got.status, got.body.as_slice()), (200, &b"[]"[..]));
    assert!(got.header("link").is_some());
    assert!(got.header("set-cookie").is_none());
    assert!(!format!("{got:?}").contains("SECRET"));
    let hit = &canvas.hits()[0];
    assert_eq!(hit.path, "/api/v1/courses?include[]=term&per_page=100");
    assert_eq!(hit.header("cookie"), Some(COOKIE));

    let got = cli
        .send(
            "ed",
            "POST",
            "/api/renew_token",
            &[("Content-Type", "application/json")],
            b"{\"a\":1}",
            WAIT,
        )
        .unwrap();
    assert_eq!(got.body, b"{\"a\":1}");
    assert_eq!(ed.hits()[0].header("x-token"), Some(TOKEN));

    // The rotated cookie is in keyd now, and rides the next request.
    cli.send("canvas", "GET", "/api/v1/users/self", &[], b"", WAIT)
        .unwrap();
    assert_eq!(
        canvas.hits()[1].header("cookie"),
        Some("canvas_session=ROTATED; _csrf_token=csrf1")
    );
    assert_eq!(
        cli.session_clear(&[SessionKind::Canvas]).unwrap(),
        [SessionKind::Canvas]
    );

    for (name, value) in [("Cookie", "a=1"), ("X-Token", "t"), ("Authorization", "x")] {
        let refused = cli.send("ed", "GET", "/api/x", &[(name, value)], b"", WAIT);
        assert!(matches!(refused, Err(KeydError::Request(_))), "{name}");
    }
    let tricks = [
        "/api/%2e%2e/x",
        "/api/x%2fy",
        "//evil.example/x",
        "/api/x#y",
    ];
    for path in tricks {
        let refused = cli.send("ed", "GET", path, &[], b"", WAIT);
        assert!(matches!(refused, Err(KeydError::Request(_))), "{path}");
    }
}

fn body_of(n: usize) -> Vec<u8> {
    (0..n).map(|i| (i % 251) as u8).collect()
}

#[test]
fn a_five_mebibyte_body_streams_through_intact() {
    let payload = body_of(5 * 1024 * 1024);
    let canvas = FakeOrigin::start({
        let payload = payload.clone();
        move |_| Answer {
            status: 200,
            headers: vec![
                ("Content-Type", "application/octet-stream".into()),
                ("Set-Cookie", "canvas_session=ROTATED".into()),
            ],
            body: payload.clone(),
        }
    });
    let ed = FakeOrigin::start(|_| ok(b""));
    let dir = Scratch::new("client-stream");
    let cli = serve(Role::Cli, routes(&canvas, &ed), &dir);
    cli.session_put(SessionKind::Canvas, COOKIE).unwrap();

    let mut got = cli
        .send_stream(
            "canvas",
            "GET",
            "/files/1/download?download_frd=1",
            &[],
            b"",
            WAIT,
        )
        .unwrap();
    assert_eq!(got.status, 200);
    assert_eq!(got.content_length(), Some(payload.len() as u64));
    assert_eq!(got.header("content-type"), Some("application/octet-stream"));
    assert!(got.header("set-cookie").is_none());
    let mut body = Vec::new();
    got.body.read_to_end(&mut body).unwrap();
    assert!(body == payload, "{} bytes differ", body.len());
    assert_eq!(canvas.hits()[0].header("cookie"), Some(COOKIE));

    // The cookie that rode the stream's headers was absorbed.
    cli.send("canvas", "GET", "/api/v1/x", &[], b"", WAIT)
        .unwrap();
    assert_eq!(
        canvas.hits()[1].header("cookie"),
        Some("canvas_session=ROTATED; _csrf_token=csrf1")
    );
}

#[test]
fn a_stream_with_a_refusal_or_no_session_is_an_error_not_a_body() {
    let (canvas, ed) = (
        FakeOrigin::start(|_| ok(b"")),
        FakeOrigin::start(|_| ok(b"")),
    );
    let dir = Scratch::new("client-stream-errors");
    let cli = serve(Role::Cli, routes(&canvas, &ed), &dir);
    assert!(no_canvas_session(&cli.send_stream(
        "canvas",
        "GET",
        "/files/1",
        &[],
        b"",
        WAIT
    )));
    assert!(matches!(
        cli.send_stream("canvas", "GET", "/api/%2e%2e/x", &[], b"", WAIT),
        Err(KeydError::Request(_))
    ));
    let absent = Client::with_connector(
        PathBuf::from("/d/keyd.sock"),
        Arc::new(|| Err(ConnectError::Absent("ENOENT".into()))),
    );
    assert!(matches!(
        absent.send_stream("canvas", "GET", "/", &[], b"", WAIT),
        Err(KeydError::Absent)
    ));
}

#[test]
fn an_origin_cut_mid_body_shows_as_a_body_shorter_than_its_content_length() {
    let canvas = FakeOrigin::start_raw(|_, stream| {
        stream
            .write_all(b"HTTP/1.1 200 X\r\nContent-Length: 200000\r\nConnection: close\r\n\r\n")
            .unwrap();
        stream.write_all(&body_of(50_000)).unwrap();
    });
    let ed = FakeOrigin::start(|_| ok(b""));
    let dir = Scratch::new("client-stream-cut");
    let cli = serve(Role::Cli, routes(&canvas, &ed), &dir);
    cli.session_put(SessionKind::Canvas, COOKIE).unwrap();
    let mut got = cli
        .send_stream("canvas", "GET", "/files/1/download", &[], b"", WAIT)
        .unwrap();
    assert_eq!(got.content_length(), Some(200_000));
    let mut body = Vec::new();
    got.body.read_to_end(&mut body).unwrap();
    assert!(body.len() < 200_000, "{}", body.len());
}

#[test]
fn a_stalled_origin_frees_its_thread_and_a_slow_steady_download_completes() {
    let canvas = FakeOrigin::start_raw(|hit, stream| {
        stream
            .write_all(b"HTTP/1.1 200 X\r\nContent-Length: 20\r\nConnection: close\r\n\r\n")
            .unwrap();
        if hit.path.starts_with("/steady") {
            for _ in 0..10 {
                std::thread::sleep(Duration::from_millis(120));
                stream.write_all(b"xx").unwrap();
            }
        } else {
            stream.write_all(b"xx").unwrap();
            std::thread::sleep(Duration::from_secs(4));
        }
    });
    let ed = FakeOrigin::start(|_| ok(b""));
    let dir = Scratch::new("client-stream-stall");
    let short = routes(&canvas, &ed)
        .with_read_timeout("canvas", Some(Duration::from_millis(400)))
        .unwrap();
    let cli = serve(Role::Cli, short, &dir);
    cli.session_put(SessionKind::Canvas, COOKIE).unwrap();

    let started = Instant::now();
    let steady = cli
        .send("canvas", "GET", "/steady", &[], b"", WAIT)
        .unwrap();
    assert_eq!(steady.body, [b'x'; 20]);
    assert!(started.elapsed() > Duration::from_millis(1000));

    let started = Instant::now();
    let stalled = cli.send("canvas", "GET", "/stall", &[], b"", WAIT);
    assert!(
        matches!(stalled, Err(KeydError::Upstream(_))),
        "{stalled:?}"
    );
    assert!(started.elapsed() < Duration::from_secs(3));

    let mut got = cli
        .send_stream("canvas", "GET", "/stall", &[], b"", WAIT)
        .unwrap();
    let mut body = Vec::new();
    got.body.read_to_end(&mut body).unwrap();
    assert!(body.len() < 20);
    assert!(started.elapsed() < Duration::from_secs(5));
}

#[test]
fn a_redirect_off_origin_is_returned_and_nothing_follows_it() {
    let elsewhere = FakeOrigin::start(|_| ok(b"WRONG"));
    let target = format!("{}/signed", elsewhere.origin);
    let canvas = FakeOrigin::start({
        let target = target.clone();
        move |_| Answer {
            status: 302,
            headers: vec![("Location", target.clone())],
            body: vec![],
        }
    });
    let ed = FakeOrigin::start(|_| ok(b""));
    let dir = Scratch::new("client-redirect");
    let cli = serve(Role::Cli, routes(&canvas, &ed), &dir);
    cli.session_put(SessionKind::Canvas, COOKIE).unwrap();
    let got = cli
        .send("canvas", "GET", "/files/9/download", &[], b"", WAIT)
        .unwrap();
    assert_eq!(got.status, 302);
    assert_eq!(got.header("location"), Some(target.as_str()));
    let got = cli
        .send_stream("canvas", "GET", "/files/9/download", &[], b"", WAIT)
        .unwrap();
    assert_eq!(got.status, 302);
    assert!(elsewhere.hits().is_empty());
}

#[cfg(not(feature = "okta"))]
#[test]
fn a_rejected_request_is_returned_as_it_is_and_its_cookie_is_not_kept() {
    let canvas = FakeOrigin::start(|_| Answer {
        status: 401,
        headers: vec![("Set-Cookie", "canvas_session=anon; Path=/".into())],
        body: b"{\"status\":\"unauthenticated\"}".to_vec(),
    });
    let ed = FakeOrigin::start(|_| ok(b""));
    let dir = Scratch::new("client-rejected-no-okta");
    let cli = serve(Role::Cli, routes(&canvas, &ed), &dir);
    cli.session_put(SessionKind::Canvas, COOKIE).unwrap();

    let got = cli
        .send("canvas", "GET", "/api/v1/courses", &[], b"", WAIT)
        .unwrap();
    assert_eq!((got.status, got.signin.is_none()), (401, true));
    assert!(got.header("set-cookie").is_none());
    assert_eq!(canvas.hits().len(), 1, "sent once, no sign-in, no retry");
    cli.send("canvas", "GET", "/api/v1/users/self", &[], b"", WAIT)
        .unwrap();
    assert_eq!(canvas.hits()[1].header("cookie"), Some(COOKIE));
}

#[cfg(feature = "okta")]
#[test]
fn a_rejected_request_whose_sign_in_is_refused_carries_the_reason_to_the_client() {
    let canvas = FakeOrigin::start(|_| Answer {
        status: 401,
        headers: vec![("Set-Cookie", "canvas_session=anon; Path=/".into())],
        body: b"{\"status\":\"unauthenticated\"}".to_vec(),
    });
    let ed = FakeOrigin::start(|_| ok(b""));
    let dir = Scratch::new("client-signin-refused");
    let cli = serve(Role::Cli, routes(&canvas, &ed), &dir);
    cli.session_put(SessionKind::Canvas, COOKIE).unwrap();
    cli.sign_out().unwrap();
    cli.session_put(SessionKind::Canvas, COOKIE).unwrap();

    let got = cli
        .send(
            "canvas",
            "GET",
            "/api/v1/courses",
            &[],
            b"",
            SESSION_TIMEOUT,
        )
        .unwrap();
    assert_eq!(got.status, 401);
    assert_eq!(got.signin, Some(LoginError::SignedOut));
    assert_eq!(got.body, b"{\"status\":\"unauthenticated\"}");
    assert!(got.header("set-cookie").is_none());
    assert!(!format!("{got:?}").contains("SECRET"));

    let mut got = cli
        .send_stream("canvas", "GET", "/files/1", &[], b"", SESSION_TIMEOUT)
        .unwrap();
    assert_eq!(
        (got.status, got.signin.clone()),
        (401, Some(LoginError::SignedOut))
    );
    let mut body = Vec::new();
    got.body.read_to_end(&mut body).unwrap();
    assert_eq!(body, b"{\"status\":\"unauthenticated\"}");

    // With no session at all it is an error that names the reason.
    cli.session_clear(&SessionKind::ALL).unwrap();
    let err = cli
        .send(
            "canvas",
            "GET",
            "/api/v1/courses",
            &[],
            b"",
            SESSION_TIMEOUT,
        )
        .unwrap_err();
    let KeydError::NoSession(detail, LoginError::SignedOut) = &err else {
        panic!("{err:?}");
    };
    assert!(detail.contains("canvas"), "{detail}");
    assert!(err.to_string().contains("could not sign in"), "{err}");
    assert_eq!(err.kind(), "missing");

    // Ed has no sign-in to refuse.
    assert!(matches!(
        cli.send("ed", "GET", "/api/user", &[], b"", SESSION_TIMEOUT),
        Err(KeydError::Missing(_))
    ));
}

#[test]
fn the_markers_round_trip_through_session_mark_sign_out_and_session_status() {
    let (canvas, ed) = (
        FakeOrigin::start(|_| ok(b"")),
        FakeOrigin::start(|_| ok(b"")),
    );
    let dir = Scratch::new("client-markers");
    let app = serve(Role::App, routes(&canvas, &ed), &dir);
    let cli = serve(Role::Cli, routes(&canvas, &ed), &dir);

    let flags = |c: &Client| {
        let s = c.session_status().unwrap();
        (s.authenticated, s.signed_out)
    };
    assert_eq!(flags(&app), (false, false));
    cli.session_put(SessionKind::Canvas, COOKIE).unwrap();
    cli.session_mark(true).unwrap();
    assert_eq!(flags(&app), (true, false));
    cli.session_mark(false).unwrap();
    assert_eq!(flags(&cli), (false, false));

    app.session_mark(true).unwrap();
    std::fs::write(crate::paths::sign_in_record(&dir.0), "{\"x\":1}").unwrap();
    assert!(cli.sign_out().unwrap());
    assert_eq!(flags(&cli), (false, true));
    assert!(!cli.session_status().unwrap().canvas);
    assert!(
        crate::paths::sign_in_record(&dir.0).exists(),
        "a sign-out keeps the attempt record"
    );
    assert!(!cli.sign_out().unwrap(), "nothing left to drop");

    // A person signing in lifts the marker.
    app.session_mark(true).unwrap();
    assert_eq!(flags(&app), (true, false));
}

#[test]
fn fifty_sequential_requests_reuse_one_connection_and_run_one_caller_check() {
    use std::sync::atomic::{AtomicUsize, Ordering};

    let canvas = FakeOrigin::start_keep_alive(|_| ok(b"{\"ok\":true}"));
    let ed = FakeOrigin::start(|_| ok(b""));
    let dir = Scratch::new("client-reuse-50");
    let state = State::new(
        BUILD,
        dir.0.clone(),
        Box::new(StaticKey(MasterKey::from_bytes([6; 32]))),
        Box::new(NoLegacy),
    )
    .with_routes(routes(&canvas, &ed));
    let peers = Peers::admit_as(Role::Cli);
    let inspected = peers.seen.clone();
    let (listener, connector) = memory::listener();
    let server = Arc::new(Server::new(state, Box::new(peers), Duration::from_secs(60)));
    std::thread::spawn(move || server.run(&[listener]));

    let connects = Arc::new(AtomicUsize::new(0));
    let c = connects.clone();
    let cli = Client::with_connector(
        PathBuf::from("memory"),
        Arc::new(move || {
            c.fetch_add(1, Ordering::SeqCst);
            Ok(connector.connect())
        }),
    );

    cli.session_put(SessionKind::Canvas, COOKIE).unwrap();
    for i in 0..50 {
        let got = cli
            .send(
                "canvas",
                "GET",
                &format!("/api/v1/courses/{i}"),
                &[],
                b"",
                WAIT,
            )
            .unwrap();
        assert_eq!(got.status, 200);
        assert_eq!(got.body, b"{\"ok\":true}");
    }
    assert_eq!(connects.load(Ordering::SeqCst), 1);
    assert_eq!(inspected.load(Ordering::SeqCst), 1);
    assert_eq!(cli.idle_count(), 1);
}

#[test]
fn parallel_threads_cap_idle_connections_at_eight_and_streams_do_not_pool() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Barrier;

    let canvas = FakeOrigin::start_keep_alive(|_| ok(b"ok"));
    let ed = FakeOrigin::start(|_| ok(b""));
    let dir = Scratch::new("client-reuse-par");
    let state = State::new(
        BUILD,
        dir.0.clone(),
        Box::new(StaticKey(MasterKey::from_bytes([6; 32]))),
        Box::new(NoLegacy),
    )
    .with_routes(routes(&canvas, &ed));
    let peers = Peers::admit_as(Role::Cli);
    let inspected = peers.seen.clone();
    let (listener, connector) = memory::listener();
    let server = Arc::new(Server::new(state, Box::new(peers), Duration::from_secs(60)));
    std::thread::spawn(move || server.run(&[listener]));

    let connects = Arc::new(AtomicUsize::new(0));
    let c = connects.clone();
    let cli = Client::with_connector(
        PathBuf::from("memory"),
        Arc::new(move || {
            c.fetch_add(1, Ordering::SeqCst);
            Ok(connector.connect())
        }),
    );
    cli.session_put(SessionKind::Canvas, COOKIE).unwrap();

    // 12 concurrent threads can open up to 12 connections, but the pool caps
    // idle connections at 8.
    let gate = Arc::new(Barrier::new(12));
    let handles: Vec<_> = (0..12)
        .map(|_| {
            let (c, gate) = (cli.clone(), gate.clone());
            std::thread::spawn(move || {
                gate.wait();
                for _ in 0..10 {
                    let got = c
                        .send("canvas", "GET", "/api/v1/courses", &[], b"", WAIT)
                        .unwrap();
                    assert_eq!(got.status, 200);
                }
            })
        })
        .collect();
    for h in handles {
        h.join().unwrap();
    }
    assert!(cli.idle_count() <= 8, "idle={}", cli.idle_count());
    assert!(cli.idle_count() >= 1);

    // 8 threads in parallel also leave at most 8 idle.
    let handles: Vec<_> = (0..8)
        .map(|_| {
            let c = cli.clone();
            std::thread::spawn(move || {
                for _ in 0..20 {
                    let got = c
                        .send("canvas", "GET", "/api/v1/courses", &[], b"", WAIT)
                        .unwrap();
                    assert_eq!(got.status, 200);
                }
            })
        })
        .collect();
    for h in handles {
        h.join().unwrap();
    }
    assert!(cli.idle_count() <= 8, "idle={}", cli.idle_count());

    // Streamed requests always use their own fresh connection and never return
    // it to the pool or consume an idle pooled connection.
    let idle_before = cli.idle_count();
    let connects_before = connects.load(Ordering::SeqCst);
    let inspected_before = inspected.load(Ordering::SeqCst);
    let mut streamed = cli
        .send_stream("canvas", "GET", "/files/1/download", &[], b"", WAIT)
        .unwrap();
    let mut buf = Vec::new();
    streamed.body.read_to_end(&mut buf).unwrap();
    assert_eq!(buf, b"ok");
    drop(streamed);
    assert_eq!(connects.load(Ordering::SeqCst), connects_before + 1);
    assert_eq!(inspected.load(Ordering::SeqCst), inspected_before + 1);
    assert_eq!(cli.idle_count(), idle_before);
}

#[test]
fn an_idle_pooled_connection_does_not_keep_keyd_alive_and_recovers_after_restart() {
    let canvas = FakeOrigin::start_keep_alive(|_| ok(b"alive"));
    let ed = FakeOrigin::start(|_| ok(b""));
    let dir = Scratch::new("client-idle-exit");
    let make_state = || {
        State::new(
            BUILD,
            dir.0.clone(),
            Box::new(StaticKey(MasterKey::from_bytes([6; 32]))),
            Box::new(NoLegacy),
        )
        .with_routes(routes(&canvas, &ed))
    };

    let (listener, connector) = memory::listener();
    let listeners = Arc::new(vec![listener]);

    let first = Arc::new(Server::new(
        make_state(),
        Box::new(Peers::admit_as(Role::Cli)),
        Duration::from_secs(1),
    ));
    let l1 = listeners.clone();
    let first_handle = std::thread::spawn(move || first.run(&l1));

    let cli = Client::with_connector(
        PathBuf::from("memory"),
        Arc::new(move || Ok(connector.connect())),
    );
    cli.session_put(SessionKind::Canvas, COOKIE).unwrap();
    let got = cli
        .send("canvas", "GET", "/api/v1/courses", &[], b"", WAIT)
        .unwrap();
    assert_eq!(got.body, b"alive");
    assert_eq!(
        cli.idle_count(),
        1,
        "client holds an idle pooled connection"
    );

    // The server must still exit after its 1 s idle window even though the
    // client holds an open idle connection in its pool.
    let started = Instant::now();
    first_handle.join().unwrap();
    assert!(started.elapsed() < Duration::from_secs(5));

    // A replacement server starts on the same listener (as launchd restarts
    // keyd on the next connect); the client transparently drops the dead
    // pooled connection and succeeds on a fresh one.
    let second = Arc::new(Server::new(
        make_state(),
        Box::new(Peers::admit_as(Role::Cli)),
        Duration::from_secs(60),
    ));
    let l2 = listeners.clone();
    std::thread::spawn(move || second.run(&l2));

    let got = cli
        .send("canvas", "GET", "/api/v1/courses", &[], b"", WAIT)
        .unwrap();
    assert_eq!(got.body, b"alive");
    assert_eq!(cli.idle_count(), 1);
}

/// Runs the real platform peer check while assigning `Role::Cli`, counting
/// inspections so the measurement sees the real OS caller-check cost.
struct RealPeers {
    inner: Box<dyn crate::platform::PeerCheck>,
    seen: Arc<std::sync::atomic::AtomicUsize>,
}

impl crate::platform::PeerCheck for RealPeers {
    fn inspect(&self, conn: &crate::platform::Conn) -> crate::platform::Caller {
        self.seen.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        crate::platform::Caller {
            role: Role::Cli,
            ..self.inner.inspect(conn)
        }
    }

    fn admit(&self, caller: &crate::platform::Caller) -> Result<(), String> {
        self.inner.admit(caller)
    }
}

fn summarize_us(label: &str, times: &mut [Duration], extra: &str) {
    times.sort();
    let n = times.len();
    let total_us: f64 = times.iter().map(|d| d.as_secs_f64() * 1e6).sum();
    let mean = total_us / n as f64;
    let median = times[n / 2].as_secs_f64() * 1e6;
    let p95 = times[n * 95 / 100].as_secs_f64() * 1e6;
    println!("{label}: n={n} mean={mean:.1}us median={median:.1}us p95={p95:.1}us{extra}");
}

/// End-to-end `forward` overhead over a real OS endpoint against a keep-alive
/// fake Canvas origin: `cargo test --all-features -- --ignored --nocapture
/// forward_overhead_per_request`.
#[test]
#[ignore = "a timing measurement, run by hand"]
fn forward_overhead_per_request() {
    let canvas = FakeOrigin::start_keep_alive(|hit| {
        let mut headers = vec![("Content-Type", "application/json".into())];
        if hit.path.contains("cookie=1") {
            headers.push(("Set-Cookie", "_csrf_token=csrf1; Path=/".into()));
        }
        Answer {
            status: 200,
            headers,
            body: br#"{"id":1,"name":"ok"}"#.to_vec(),
        }
    });
    let ed = FakeOrigin::start(|_| ok(b""));
    // Short path, because a unix socket path is limited to 104 bytes.
    struct TempDir(PathBuf);
    impl Drop for TempDir {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).ok();
        }
    }
    let dir = TempDir(PathBuf::from(format!(
        "/tmp/keyd-perf-{}",
        std::process::id()
    )));
    std::fs::remove_dir_all(&dir.0).ok();
    paths::ensure_state_dir(&dir.0).unwrap();
    let sock = paths::socket(&dir.0);
    let listener = crate::platform::Listener::bind(&sock).unwrap();
    #[cfg(all(windows, feature = "test-support"))]
    let _reg = crate::platform::register_test_broker(&sock).unwrap();

    let state = State::new(
        BUILD,
        dir.0.clone(),
        Box::new(StaticKey(MasterKey::from_bytes([6; 32]))),
        Box::new(NoLegacy),
    )
    .with_routes(routes(&canvas, &ed));
    let seen = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let peers = RealPeers {
        inner: crate::platform::peer_check(crate::platform::Policy::SameUser),
        seen: seen.clone(),
    };
    let server = Arc::new(Server::new(state, Box::new(peers), Duration::from_secs(60)));
    std::thread::spawn(move || server.run(&[listener]));

    let client = Client::at(&dir.0);
    client.session_put(SessionKind::Canvas, COOKIE).unwrap();
    // Warm up one request so one-time setup does not skew the sample.
    client
        .send("canvas", "GET", "/api/v1/courses", &[], b"", WAIT)
        .unwrap();

    let keyd_before = seen.load(std::sync::atomic::Ordering::SeqCst);
    let tcp_before = canvas.connections();
    let mut seq = Vec::with_capacity(300);
    for _ in 0..300 {
        let t = Instant::now();
        let res = client
            .send("canvas", "GET", "/api/v1/courses", &[], b"", WAIT)
            .unwrap();
        assert_eq!(res.status, 200);
        seq.push(t.elapsed());
    }
    let keyd_seq = seen.load(std::sync::atomic::Ordering::SeqCst) - keyd_before;
    let tcp_seq = canvas.connections() - tcp_before;
    summarize_us(
        "seq 300",
        &mut seq,
        &format!(" keyd_conns={keyd_seq} origin_tcp={tcp_seq}"),
    );

    let keyd_before = seen.load(std::sync::atomic::Ordering::SeqCst);
    let tcp_before = canvas.connections();
    let mut seq_cookie = Vec::with_capacity(300);
    for _ in 0..300 {
        let t = Instant::now();
        let res = client
            .send("canvas", "GET", "/api/v1/courses?cookie=1", &[], b"", WAIT)
            .unwrap();
        assert_eq!(res.status, 200);
        seq_cookie.push(t.elapsed());
    }
    let keyd_cookie = seen.load(std::sync::atomic::Ordering::SeqCst) - keyd_before;
    let tcp_cookie = canvas.connections() - tcp_before;
    summarize_us(
        "seq 300 (unchanged Set-Cookie)",
        &mut seq_cookie,
        &format!(" keyd_conns={keyd_cookie} origin_tcp={tcp_cookie}"),
    );

    let keyd_before = seen.load(std::sync::atomic::Ordering::SeqCst);
    let tcp_before = canvas.connections();
    let wall_start = Instant::now();
    let handles: Vec<_> = (0..8)
        .map(|_| {
            let c = client.clone();
            std::thread::spawn(move || {
                let mut local = Vec::with_capacity(100);
                for _ in 0..100 {
                    let t = Instant::now();
                    let res = c
                        .send("canvas", "GET", "/api/v1/courses", &[], b"", WAIT)
                        .unwrap();
                    assert_eq!(res.status, 200);
                    local.push(t.elapsed());
                }
                local
            })
        })
        .collect();
    let mut par = Vec::with_capacity(800);
    for h in handles {
        par.extend(h.join().unwrap());
    }
    let wall = wall_start.elapsed();
    let keyd_par = seen.load(std::sync::atomic::Ordering::SeqCst) - keyd_before;
    let tcp_par = canvas.connections() - tcp_before;
    summarize_us(
        "par 8x100",
        &mut par,
        &format!(
            " wall={:.2}ms keyd_conns={keyd_par} origin_tcp={tcp_par}",
            wall.as_secs_f64() * 1000.0
        ),
    );
}
