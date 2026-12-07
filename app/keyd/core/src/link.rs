//! Fetching a secret `.ics` calendar link under one strict policy shared by
//! keyd's `fetch_link` op and the app (initial probe and keyd-absent fallback).
//!
//! `webcal://` is rewritten to `https://`; every other non-`https` scheme is
//! refused, including on redirects (at most 5 hops). The body is capped at
//! 10 MiB and connect/read timeouts are 30 s. Errors name only `label`, never
//! any part of the address.

use std::fmt;
use std::io::{ErrorKind, Read};
use std::time::Duration;

use url::Url;

/// Maximum redirect hops followed while fetching a calendar link.
pub const MAX_REDIRECTS: usize = 5;
/// Maximum response body accepted from a calendar link (10 MiB).
pub const MAX_BODY_BYTES: u64 = 10 * 1024 * 1024;
/// Connect and read timeout per network operation.
pub const TIMEOUT: Duration = Duration::from_secs(30);

/// Status and raw body returned by a calendar link fetch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LinkResponse {
    pub status: u16,
    pub body: Vec<u8>,
}

/// Failure while validating or fetching a calendar link. The message never
/// quotes the URL, host, path or query.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LinkError {
    /// The address itself was empty, malformed, or not `https://` / `webcal://`.
    Invalid(String),
    /// Network failure, timeout, bad/excessive redirect, or oversized body.
    Upstream(String),
}

impl fmt::Display for LinkError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            LinkError::Invalid(m) | LinkError::Upstream(m) => f.write_str(m),
        }
    }
}

impl std::error::Error for LinkError {}

/// Rewrites `webcal://` (any case) to `https://` and validates that the result
/// is an `https://` URL with a host. Never quotes the input on error.
pub fn normalize_url(raw: &str) -> Result<String, LinkError> {
    parse_initial(raw, "calendar link", false).map(|u| u.to_string())
}

/// Fetches `raw` under the production HTTPS-only policy, tagging errors with
/// `label` (never the address).
pub fn fetch_url(raw: &str, label: &str) -> Result<LinkResponse, LinkError> {
    fetch_with(raw, label, TIMEOUT, false)
}

/// Debug-only entry point for tests against a loopback `FakeOrigin` or with a
/// short timeout. Release builds never allow plain `http://`.
#[cfg(debug_assertions)]
pub fn fetch_url_for_test(
    raw: &str,
    label: &str,
    timeout: Duration,
    allow_loopback: bool,
) -> Result<LinkResponse, LinkError> {
    fetch_with(raw, label, timeout, allow_loopback)
}

fn parse_initial(raw: &str, label: &str, allow_loopback: bool) -> Result<Url, LinkError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(LinkError::Invalid(format!("{label}: address is empty")));
    }
    // `get` rather than slicing: index 9 can fall inside a non-ASCII
    // character, and a slicing panic would quote the address.
    let rewritten = match (trimmed.get(..9), trimmed.get(9..)) {
        (Some(scheme), Some(rest)) if scheme.eq_ignore_ascii_case("webcal://") => {
            format!("https://{rest}")
        }
        _ => trimmed.to_string(),
    };
    let parsed = Url::parse(&rewritten)
        .map_err(|_| LinkError::Invalid(format!("{label}: invalid calendar address")))?;
    check_scheme(&parsed, label, allow_loopback, false)?;
    Ok(parsed)
}

fn check_scheme(
    url: &Url,
    label: &str,
    allow_loopback: bool,
    is_redirect: bool,
) -> Result<(), LinkError> {
    let ok = match url.scheme() {
        "https" => url.host_str().is_some(),
        "http" if allow_loopback => {
            matches!(url.host_str(), Some("127.0.0.1" | "localhost"))
        }
        _ => false,
    };
    if ok {
        return Ok(());
    }
    if is_redirect {
        Err(LinkError::Upstream(format!(
            "{label}: redirect did not use https"
        )))
    } else {
        Err(LinkError::Invalid(format!(
            "{label}: address must use https:// or webcal://"
        )))
    }
}

fn fetch_with(
    raw: &str,
    label: &str,
    timeout: Duration,
    allow_loopback: bool,
) -> Result<LinkResponse, LinkError> {
    let mut current = parse_initial(raw, label, allow_loopback)?;
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .try_proxy_from_env(false)
        .timeout_connect(timeout)
        .timeout_read(timeout)
        .build();

    for hop in 0..=MAX_REDIRECTS {
        let sent = agent
            .get(current.as_str())
            .set("Accept", "text/calendar, text/plain;q=0.5, */*;q=0.1")
            .call();
        let response = match sent {
            Ok(resp) | Err(ureq::Error::Status(_, resp)) => resp,
            Err(ureq::Error::Transport(t)) => {
                return Err(LinkError::Upstream(format!(
                    "{label}: {}",
                    transport_reason(&t, timeout)
                )));
            }
        };

        let status = response.status();
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            if let Some(loc) = response.header("location") {
                if hop == MAX_REDIRECTS {
                    return Err(LinkError::Upstream(format!("{label}: too many redirects")));
                }
                let next = current.join(loc).map_err(|_| {
                    LinkError::Upstream(format!("{label}: redirect target is not a valid address"))
                })?;
                check_scheme(&next, label, allow_loopback, true)?;
                current = next;
                continue;
            }
        }

        let mut body = Vec::new();
        response
            .into_reader()
            .take(MAX_BODY_BYTES + 1)
            .read_to_end(&mut body)
            .map_err(|e| {
                let why = match e.kind() {
                    ErrorKind::TimedOut | ErrorKind::WouldBlock => {
                        format!("timed out after {} s", timeout.as_secs())
                    }
                    kind => format!("reading the calendar failed ({kind})"),
                };
                LinkError::Upstream(format!("{label}: {why}"))
            })?;
        if body.len() as u64 > MAX_BODY_BYTES {
            return Err(LinkError::Upstream(format!(
                "{label}: calendar is larger than 10 MB"
            )));
        }
        return Ok(LinkResponse { status, body });
    }

    Err(LinkError::Upstream(format!("{label}: too many redirects")))
}

/// Maps `ureq::Transport` to a static/safe phrase without quoting `t.message()`,
/// which can contain the URL or host.
fn transport_reason(t: &ureq::Transport, timeout: Duration) -> String {
    match t.kind() {
        ureq::ErrorKind::Dns => "could not resolve the calendar server".into(),
        ureq::ErrorKind::ConnectionFailed => "could not connect to the calendar server".into(),
        ureq::ErrorKind::TooManyRedirects => "too many redirects".into(),
        ureq::ErrorKind::BadStatus | ureq::ErrorKind::BadHeader | ureq::ErrorKind::HTTP => {
            "the calendar server sent an invalid HTTP response".into()
        }
        ureq::ErrorKind::Io => {
            let mut src = std::error::Error::source(t);
            while let Some(cause) = src {
                if let Some(io) = cause.downcast_ref::<std::io::Error>() {
                    return match io.kind() {
                        ErrorKind::TimedOut | ErrorKind::WouldBlock => {
                            format!("timed out after {} s", timeout.as_secs())
                        }
                        ErrorKind::ConnectionRefused => {
                            "could not connect to the calendar server".into()
                        }
                        ErrorKind::ConnectionReset | ErrorKind::UnexpectedEof => {
                            "the calendar server closed the connection".into()
                        }
                        kind => format!("network error ({kind})"),
                    };
                }
                src = cause.source();
            }
            "network error".into()
        }
        other => format!("network error ({other})"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{Answer, FakeOrigin};
    use std::io::Write;

    #[test]
    fn normalizes_webcal_and_refuses_non_https() {
        assert_eq!(
            normalize_url("  webcal://cal.example/secret/a.ics  ").unwrap(),
            "https://cal.example/secret/a.ics"
        );
        assert_eq!(
            normalize_url("WEBCAL://cal.example/b.ics").unwrap(),
            "https://cal.example/b.ics"
        );
        assert_eq!(
            normalize_url("https://cal.example/c.ics?k=1").unwrap(),
            "https://cal.example/c.ics?k=1"
        );
        for bad in [
            "",
            "   ",
            "http://cal.example/secret-token.ics",
            "http://127.0.0.1:8080/secret-token.ics",
            "ftp://cal.example/secret-token.ics",
            "file:///etc/passwd",
            "not a url",
        ] {
            let err = normalize_url(bad).unwrap_err();
            assert!(!err.to_string().contains("secret-token"), "{err}");
            assert!(!err.to_string().contains("passwd"), "{err}");
        }
    }

    #[test]
    fn non_ascii_addresses_never_panic() {
        for raw in [
            "https://é.example/secret-token.ics",
            "webcal://é.example/secret-token.ics",
            "é",
            "https:/é",
            "webcal:/éé",
            "ééééé",
        ] {
            let got = std::panic::catch_unwind(|| normalize_url(raw));
            let Ok(result) = got else {
                panic!("normalize_url panicked on a non-ASCII address");
            };
            if let Err(e) = result {
                assert!(!e.to_string().contains("secret-token"), "{e}");
            }
        }
        assert_eq!(
            normalize_url("webcal://é.example/a.ics").unwrap(),
            "https://xn--9ca.example/a.ics"
        );
    }

    #[test]
    fn follows_up_to_five_redirects_and_stops_at_six() {
        let origin = FakeOrigin::start(|hit| {
            let hop: usize = hit
                .path
                .strip_prefix("/hop/")
                .and_then(|s| s.parse().ok())
                .unwrap_or(0);
            if hop > 0 {
                Answer {
                    status: 302,
                    headers: vec![("Location", format!("/hop/{}", hop - 1))],
                    body: vec![],
                }
            } else {
                Answer {
                    status: 200,
                    headers: vec![("Content-Type", "text/calendar".into())],
                    body: b"BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n".to_vec(),
                }
            }
        });

        let ok = fetch_url_for_test(
            &format!("{}/hop/5", origin.origin),
            "calendar.link.1",
            Duration::from_secs(5),
            true,
        )
        .unwrap();
        assert_eq!(ok.status, 200);
        assert!(ok.body.starts_with(b"BEGIN:VCALENDAR"));

        let err = fetch_url_for_test(
            &format!("{}/hop/6", origin.origin),
            "calendar.link.1",
            Duration::from_secs(5),
            true,
        )
        .unwrap_err();
        assert_eq!(err.to_string(), "calendar.link.1: too many redirects");
    }

    #[test]
    fn refuses_redirect_to_non_https_without_leaking_target() {
        let origin = FakeOrigin::start(|_| Answer {
            status: 302,
            headers: vec![("Location", "http://evil.example/leaked-secret.ics".into())],
            body: vec![],
        });
        let err = fetch_url_for_test(
            &format!("{}/start-secret", origin.origin),
            "calendar.link.9",
            Duration::from_secs(5),
            true,
        )
        .unwrap_err();
        let msg = err.to_string();
        assert!(msg.contains("calendar.link.9"), "{msg}");
        assert!(msg.contains("https"), "{msg}");
        assert!(!msg.contains("evil.example"), "{msg}");
        assert!(!msg.contains("leaked-secret"), "{msg}");
        assert!(!msg.contains("start-secret"), "{msg}");
    }

    #[test]
    fn enforces_ten_megabyte_body_cap() {
        let origin = FakeOrigin::start(|hit| {
            let size = if hit.path == "/big" {
                MAX_BODY_BYTES as usize + 1
            } else {
                128
            };
            Answer {
                status: 200,
                headers: vec![],
                body: vec![b'A'; size],
            }
        });
        let small = fetch_url_for_test(
            &format!("{}/small", origin.origin),
            "calendar.link.2",
            Duration::from_secs(5),
            true,
        )
        .unwrap();
        assert_eq!(small.body.len(), 128);

        let err = fetch_url_for_test(
            &format!("{}/big", origin.origin),
            "calendar.link.2",
            Duration::from_secs(5),
            true,
        )
        .unwrap_err();
        assert!(err.to_string().contains("10 MB"), "{err}");
    }

    #[test]
    fn enforces_read_timeout_without_leaking_url() {
        let origin = FakeOrigin::start_raw(|_, stream| {
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n");
            let _ = stream.flush();
            std::thread::sleep(Duration::from_secs(2));
        });
        let err = fetch_url_for_test(
            &format!("{}/secret-slow-token", origin.origin),
            "calendar.link.7",
            Duration::from_millis(200),
            true,
        )
        .unwrap_err();
        let msg = err.to_string();
        assert!(msg.contains("calendar.link.7"), "{msg}");
        assert!(msg.contains("timed out"), "{msg}");
        assert!(!msg.contains("secret-slow-token"), "{msg}");
        assert!(!msg.contains("127.0.0.1"), "{msg}");
    }
}
