use std::time::Duration;

use super::*;

#[test]
fn calendar_link_stores_fetches_and_deletes_without_leaking_address() {
    let origin = FakeOrigin::start(|hit| Answer {
        status: 200,
        headers: vec![("Content-Type", "text/calendar".into())],
        body: format!(
            "BEGIN:VCALENDAR\r\nX-PATH:{}\r\nEND:VCALENDAR\r\n",
            hit.path
        )
        .into_bytes(),
    });
    let dir = Scratch::new("link-ok");
    let state = state_in(&dir).with_loopback_links(Some(Duration::from_secs(5)));
    let url = format!("{}/secret-ics-token-99/cal.ics", origin.origin);

    let stored = call(
        &state,
        "store",
        json!({"secret": "calendar.link.42", "value": url}),
    )
    .unwrap();
    assert!(!stored.to_string().contains("secret-ics-token-99"));

    let reply = state
        .dispatch(
            &cli(),
            "fetch_link",
            &json!({"name": "calendar.link.42"}),
            b"",
        )
        .unwrap();
    assert_eq!(reply.header["status"], 200);
    assert_eq!(reply.header["body_len"], reply.body.len());
    assert!(String::from_utf8_lossy(&reply.body).contains("BEGIN:VCALENDAR"));
    let note = reply.note.as_deref().unwrap_or("");
    assert!(note.contains("calendar.link.42"), "{note}");
    assert!(!note.contains("secret-ics-token-99"), "{note}");
    assert!(!reply.header.to_string().contains("secret-ics-token-99"));

    assert_eq!(
        call(&state, "delete", json!({"secret": "calendar.link.42"})).unwrap()["existed"],
        true
    );
    let err = state
        .dispatch(
            &cli(),
            "fetch_link",
            &json!({"name": "calendar.link.42"}),
            b"",
        )
        .unwrap_err();
    assert_eq!(err.kind, "missing");
    assert!(err.detail.contains("calendar.link.42"));
}

#[test]
fn fetch_link_refuses_bad_names_before_reading_the_master_key() {
    let dir = Scratch::new("link-bad-name");
    let state = State::new(BUILD, dir.0.clone(), Box::new(Refusing), Box::new(NoLegacy));
    for req in [
        json!({}),
        json!({"name": "voyage"}),
        json!({"name": "calendar.link."}),
        json!({"name": "calendar.link.abc"}),
        json!({"name": "calendar.link.-1"}),
        json!({"name": "session.canvas"}),
    ] {
        let err = state.dispatch(&cli(), "fetch_link", &req, b"").unwrap_err();
        assert_eq!(err.kind, "request", "{req}");
    }
}

#[test]
fn fetch_link_refuses_plain_http_by_default_without_leaking_address() {
    let dir = Scratch::new("link-http-refused");
    let state = state_in(&dir);
    call(
        &state,
        "store",
        json!({"secret": "calendar.link.5", "value": "http://127.0.0.1:9999/very-secret-path.ics"}),
    )
    .unwrap();
    let err = state
        .dispatch(
            &cli(),
            "fetch_link",
            &json!({"name": "calendar.link.5"}),
            b"",
        )
        .unwrap_err();
    assert_eq!(err.kind, "request");
    assert!(err.detail.contains("calendar.link.5"), "{}", err.detail);
    assert!(
        !err.detail.contains("very-secret-path") && !err.detail.contains("127.0.0.1"),
        "{}",
        err.detail
    );
}

#[test]
fn fetch_link_passes_http_error_statuses_and_hides_unreachable_url() {
    let origin = FakeOrigin::start(|_| Answer {
        status: 404,
        headers: vec![],
        body: b"not found".to_vec(),
    });
    let dir = Scratch::new("link-status");
    let state = state_in(&dir).with_loopback_links(Some(Duration::from_secs(5)));
    call(
        &state,
        "store",
        json!({"secret": "calendar.link.6", "value": format!("{}/missing", origin.origin)}),
    )
    .unwrap();
    let reply = state
        .dispatch(
            &cli(),
            "fetch_link",
            &json!({"name": "calendar.link.6"}),
            b"",
        )
        .unwrap();
    assert_eq!(reply.header["status"], 404);
    assert_eq!(reply.body, b"not found");

    // Unreachable port: upstream error naming the link, never the URL.
    let closed_port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    call(
        &state,
        "store",
        json!({"secret": "calendar.link.7", "value": format!("http://127.0.0.1:{closed_port}/secret-abc.ics")}),
    )
    .unwrap();
    let err = state
        .dispatch(
            &cli(),
            "fetch_link",
            &json!({"name": "calendar.link.7"}),
            b"",
        )
        .unwrap_err();
    assert_eq!(err.kind, "upstream");
    assert!(err.detail.contains("calendar.link.7"), "{}", err.detail);
    assert!(
        !err.detail.contains("secret-abc") && !err.detail.contains(&closed_port.to_string()),
        "{}",
        err.detail
    );
}
