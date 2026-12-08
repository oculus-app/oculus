//! One request to Canvas through oculus-keyd, one to a file host directly, and
//! the redirects between them. oculus-keyd attaches the session cookie to its
//! `canvas` route and never follows a redirect, so a `Location` on the Canvas
//! host comes back here and goes through the route again, while one anywhere
//! else (a signed S3 link, a file CDN) is fetched without a cookie.

use std::io::Read;
use std::time::{Duration, Instant};

use keyd_core::client::{StreamedResponse, SESSION_TIMEOUT};
use keyd_core::okta::LoginError;
use url::{Position, Url};

use crate::sync::trace::{self, ReqRecord, StreamMeta};

use super::governor::Permit;
use super::{Canvas, CanvasError, RETRIES, TIMEOUT};

/// Redirects followed before a request is called a loop.
pub(super) const MAX_REDIRECTS: usize = 5;

/// Total attempts for a throttled Canvas request before failing with `Throttled`.
const MAX_THROTTLE_TRIES: u32 = 8;

/// How much of a 401's body is read to tell a dead session from a forbidden
/// one.
const REJECTION_BODY: u64 = 64 * 1024;

/// What one request answered, redirects not followed.
pub(crate) struct Hop {
    pub status: u16,
    /// Names lowercase.
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Hop {
    pub fn header(&self, name: &str) -> Option<&str> {
        header(&self.headers, name)
    }

    pub fn rate_limit_remaining(&self) -> Option<f64> {
        parse_rate_header(self.header("x-rate-limit-remaining"))
    }

    pub fn request_cost(&self) -> Option<f64> {
        parse_rate_header(self.header("x-request-cost"))
    }

    /// The `Location` of a redirect, resolved against the URL it answered.
    pub fn redirect_from(&self, at: &Url) -> Result<Option<Url>, CanvasError> {
        redirect(self.status, self.header("location"), at)
    }
}

/// A response whose body is still on the wire.
pub(super) struct Streamed {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Box<dyn Read + Send>,
}

impl Streamed {
    pub fn header(&self, name: &str) -> Option<&str> {
        header(&self.headers, name)
    }

    #[allow(dead_code)]
    pub fn rate_limit_remaining(&self) -> Option<f64> {
        parse_rate_header(self.header("x-rate-limit-remaining"))
    }

    #[allow(dead_code)]
    pub fn request_cost(&self) -> Option<f64> {
        parse_rate_header(self.header("x-request-cost"))
    }
}

pub(super) fn parse_rate_header(value: Option<&str>) -> Option<f64> {
    value
        .and_then(|s| s.trim().parse::<f64>().ok())
        .filter(|v| v.is_finite())
}

fn header<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.as_str())
}

impl Canvas {
    /// An absolute URL, or a path on the profile's Canvas.
    pub(crate) fn resolve(&self, url_or_path: &str) -> Result<Url, CanvasError> {
        if url_or_path.starts_with("http") {
            return Url::parse(url_or_path)
                .map_err(|e| CanvasError::Failed(format!("not a usable URL: {e}")));
        }
        let base = self.base.as_ref().ok_or_else(|| {
            CanvasError::Failed(crate::sources::institution::NOT_CONFIGURED.to_string())
        })?;
        base.join(url_or_path)
            .map_err(|e| CanvasError::Failed(format!("not a usable URL: {e}")))
    }

    /// Whether `url` is on Canvas, the only host that gets the session: the
    /// one oculus-keyd's `canvas` route sends to.
    pub(crate) fn is_canvas(&self, url: &Url) -> bool {
        self.base
            .as_ref()
            .is_some_and(|base| url.origin() == base.origin())
    }
}

/// The path and query oculus-keyd's `canvas` route takes.
fn target(url: &Url) -> &str {
    &url[Position::BeforePath..Position::AfterQuery]
}

pub(super) fn redirect(
    status: u16,
    location: Option<&str>,
    at: &Url,
) -> Result<Option<Url>, CanvasError> {
    if !matches!(status, 301 | 302 | 303 | 307 | 308) {
        return Ok(None);
    }
    let Some(location) = location else {
        return Ok(None);
    };
    let next = at
        .join(location.trim())
        .map_err(|e| CanvasError::Failed(format!("a redirect to nowhere usable: {e}")))?;
    if !matches!(next.scheme(), "http" | "https") {
        return Err(CanvasError::Failed(
            "a redirect to something that is not a web page".into(),
        ));
    }
    Ok(Some(next))
}

/// Canvas answers a signed-in user who may not see something with a 401 whose
/// JSON says `"unauthorized"`; only the other 401s are a dead session.
fn is_authorisation_failure(body: &[u8]) -> bool {
    serde_json::from_slice::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v.get("status")?.as_str().map(|s| s == "unauthorized"))
        .unwrap_or(false)
}

impl Canvas {
    fn leads_to_sign_in(&self, at: &Url, location: &str) -> bool {
        let Ok(target) = at.join(location.trim()) else {
            return false;
        };
        let to_sso = target
            .host_str()
            .zip(self.institution().and_then(|i| i.sso_host.as_deref()))
            .is_some_and(|(host, sso)| host.eq_ignore_ascii_case(sso));
        if to_sso {
            return true;
        }
        self.is_canvas(&target)
            && (target.path() == "/login" || target.path().starts_with("/login/"))
    }

    /// Whether an answer that oculus-keyd had already signed in again for
    /// says the session is dead. keyd retried once, so there is nothing left
    /// to try.
    fn judge(
        &self,
        status: u16,
        location: Option<&str>,
        body: &[u8],
        signin: Option<LoginError>,
        at: &Url,
    ) -> Result<(), CanvasError> {
        if let Some(why) = signin {
            return Err(CanvasError::Expired(Some(why)));
        }
        let dead = match status {
            401 => !is_authorisation_failure(body),
            301 | 302 | 303 | 307 | 308 => location.is_some_and(|l| self.leads_to_sign_in(at, l)),
            _ => false,
        };
        if dead {
            return Err(CanvasError::Expired(None));
        }
        Ok(())
    }
}

fn backoff(attempt: u32) {
    if !cfg!(test) {
        std::thread::sleep(Duration::from_millis(500 * (attempt as u64 + 1)));
    }
}

/// `attempt` up to `RETRIES` more times while it fails to reach the host or
/// the host answers 5xx. Only a GET: a POST is not safe to send twice.
fn retried(
    get: bool,
    mut attempt: impl FnMut(u32) -> Result<Hop, CanvasError>,
) -> Result<Hop, CanvasError> {
    let mut tries = 0;
    loop {
        let again = match attempt(tries) {
            Ok(hop) if hop.status >= 500 => Ok(hop),
            Err(CanvasError::Unreachable(why)) => Err(CanvasError::Unreachable(why)),
            done => return done,
        };
        if !get || tries >= RETRIES {
            return again;
        }
        backoff(tries);
        tries += 1;
    }
}

/// Whether a Canvas answer is rate-limiting rather than an ordinary denial.
/// A locked module or hidden tab answers 403 with JSON and a positive bucket.
pub(super) fn is_throttled(status: u16, remaining: Option<f64>, body: &[u8]) -> bool {
    if status == 429 {
        return true;
    }
    if status != 403 {
        return false;
    }
    if remaining.is_some_and(|r| r <= 0.0) {
        return true;
    }
    contains_ascii_case_insensitive(body, b"rate limit exceeded")
}

fn contains_ascii_case_insensitive(haystack: &[u8], needle_lower: &[u8]) -> bool {
    haystack
        .windows(needle_lower.len())
        .any(|w| w.eq_ignore_ascii_case(needle_lower))
}

/// Holds a governor permit while a Canvas-hosted streamed body is read,
/// releasing it on EOF or early drop.
struct PermitReader {
    inner: Box<dyn Read + Send>,
    permit: Option<Permit>,
}

impl Read for PermitReader {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        match self.inner.read(buf) {
            Ok(0) => {
                self.permit = None;
                Ok(0)
            }
            other => other,
        }
    }
}

enum StreamOutcome {
    Ready(Streamed),
    Throttled(u16),
}

impl Canvas {
    /// One request to Canvas through oculus-keyd, redirects not followed.
    /// `Err(Expired)` when the session is dead after oculus-keyd's own
    /// sign-in and retry. Waits out and retries throttles (GET and POST, up to
    /// 8 tries), and retries a GET that got no answer or a 5xx.
    pub(crate) fn hop(
        &self,
        method: &str,
        at: &Url,
        headers: &[(&str, &str)],
        body: &[u8],
    ) -> Result<Hop, CanvasError> {
        if let Some(expired) = self.expired() {
            return Err(expired);
        }
        let stop = || self.is_cancelled() || self.expired().is_some();
        let is_get = method == "GET";
        let mut total_attempt = 0u32;
        let mut transient_tries = 0u32;
        let mut throttle_tries = 0u32;

        let result = loop {
            let permit = match self.governor.acquire(&stop) {
                Ok(p) => p,
                Err(_) => break Err(self.stop_error()),
            };
            let active = trace::active();
            let timing = active.as_ref().map(|t| (t.now_ms(), Instant::now()));
            let sent = self
                .keyd
                .send("canvas", method, target(at), headers, body, SESSION_TIMEOUT)
                .map_err(CanvasError::from_keyd);
            match sent {
                Err(e) => {
                    drop(permit);
                    if let (Some(t), Some((start_ms, started))) = (active, timing) {
                        let err = e.to_string();
                        t.record_req(ReqRecord {
                            route: "canvas",
                            method,
                            url: at.as_str(),
                            start_ms,
                            ttfb_ms: None,
                            total_ms: trace::duration_ms(started.elapsed()),
                            status: None,
                            headers: &[],
                            body: None,
                            req_body: Some(body),
                            attempt: total_attempt,
                            error: Some(&err),
                        });
                    }
                    if is_get
                        && matches!(e, CanvasError::Unreachable(_))
                        && transient_tries < RETRIES
                    {
                        backoff(transient_tries);
                        if stop() {
                            break Err(self.stop_error());
                        }
                        transient_tries += 1;
                        total_attempt += 1;
                        continue;
                    }
                    break Err(e);
                }
                Ok(r) => {
                    let judged = self.judge(
                        r.status,
                        header(&r.headers, "location"),
                        &r.body,
                        r.signin,
                        at,
                    );
                    let remaining = parse_rate_header(header(&r.headers, "x-rate-limit-remaining"));
                    let throttled = judged.is_ok() && is_throttled(r.status, remaining, &r.body);
                    let exhausted = throttled && throttle_tries + 1 >= MAX_THROTTLE_TRIES;
                    if let (Some(t), Some((start_ms, started))) = (active, timing) {
                        let total_ms = trace::duration_ms(started.elapsed());
                        let err = judged
                            .as_ref()
                            .err()
                            .map(ToString::to_string)
                            .or_else(|| exhausted.then(|| CanvasError::Throttled.to_string()));
                        t.record_req(ReqRecord {
                            route: "canvas",
                            method,
                            url: at.as_str(),
                            start_ms,
                            ttfb_ms: Some(total_ms),
                            total_ms,
                            status: Some(r.status),
                            headers: &r.headers,
                            body: Some(&r.body),
                            req_body: Some(body),
                            attempt: total_attempt,
                            error: err.as_deref(),
                        });
                    }
                    if let Err(e) = judged {
                        drop(permit);
                        break Err(e);
                    }
                    if throttled {
                        self.note_throttle(r.status);
                        let retry_after = header(&r.headers, "retry-after").map(str::to_string);
                        permit.throttled(remaining, retry_after.as_deref(), throttle_tries);
                        if exhausted {
                            break Err(CanvasError::Throttled);
                        }
                        let waited = {
                            let _span = trace::span("canvas_throttle_wait", "", target(at));
                            self.governor.wait_pause(&stop)
                        };
                        if waited.is_err() {
                            break Err(self.stop_error());
                        }
                        throttle_tries += 1;
                        total_attempt += 1;
                        continue;
                    }
                    permit.complete(remaining);
                    if is_get && r.status >= 500 && transient_tries < RETRIES {
                        backoff(transient_tries);
                        if stop() {
                            break Err(self.stop_error());
                        }
                        transient_tries += 1;
                        total_attempt += 1;
                        continue;
                    }
                    break Ok(Hop {
                        status: r.status,
                        headers: r.headers,
                        body: r.body,
                    });
                }
            }
        };
        self.latch(result)
    }

    /// `hop`, but the body is left on the wire. A GET only.
    pub(super) fn hop_stream(
        &self,
        at: &Url,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<Streamed, CanvasError> {
        if let Some(expired) = self.expired() {
            return Err(expired);
        }
        let stop = || cancelled() || self.is_cancelled() || self.expired().is_some();
        let mut total_attempt = 0u32;
        let mut transient_tries = 0u32;
        let mut throttle_tries = 0u32;
        let streamed = loop {
            let permit = match self.governor.acquire(&stop) {
                Ok(p) => p,
                Err(_) => break Err(self.stop_error()),
            };
            let active = trace::active();
            let timing = active.as_ref().map(|t| (t.now_ms(), Instant::now()));
            let sent = self
                .keyd
                .send_stream("canvas", "GET", target(at), &[], b"", SESSION_TIMEOUT)
                .map_err(CanvasError::from_keyd);
            match sent {
                Err(e) => {
                    drop(permit);
                    if let (Some(t), Some((start_ms, started))) = (active, timing) {
                        let err = e.to_string();
                        t.record_req(ReqRecord {
                            route: "canvas",
                            method: "GET",
                            url: at.as_str(),
                            start_ms,
                            ttfb_ms: None,
                            total_ms: trace::duration_ms(started.elapsed()),
                            status: None,
                            headers: &[],
                            body: None,
                            req_body: None,
                            attempt: total_attempt,
                            error: Some(&err),
                        });
                    }
                    if matches!(e, CanvasError::Unreachable(_)) && transient_tries < RETRIES {
                        backoff(transient_tries);
                        if stop() {
                            break Err(self.stop_error());
                        }
                        transient_tries += 1;
                        total_attempt += 1;
                        continue;
                    }
                    break Err(e);
                }
                Ok(r) => {
                    let stream_trace = active.zip(timing).map(|(t, (start_ms, started))| {
                        let ttfb_ms = trace::duration_ms(started.elapsed());
                        (t, start_ms, started, ttfb_ms, total_attempt)
                    });
                    let exhausted = throttle_tries + 1 >= MAX_THROTTLE_TRIES;
                    match self.judged_stream(r, at, stream_trace, permit, throttle_tries, exhausted)
                    {
                        Ok(StreamOutcome::Ready(s)) => break Ok(s),
                        Ok(StreamOutcome::Throttled(status)) => {
                            self.note_throttle(status);
                            if exhausted {
                                break Err(CanvasError::Throttled);
                            }
                            let waited = {
                                let _span = trace::span("canvas_throttle_wait", "", target(at));
                                self.governor.wait_pause(&stop)
                            };
                            if waited.is_err() {
                                break Err(self.stop_error());
                            }
                            throttle_tries += 1;
                            total_attempt += 1;
                            continue;
                        }
                        Err(e) => break Err(e),
                    }
                }
            }
        };
        self.latch(streamed)
    }

    fn judged_stream(
        &self,
        r: StreamedResponse,
        at: &Url,
        stream_trace: Option<(std::sync::Arc<trace::Trace>, f64, Instant, f64, u32)>,
        permit: Permit,
        throttle_tries: u32,
        exhausted: bool,
    ) -> Result<StreamOutcome, CanvasError> {
        let StreamedResponse {
            status,
            headers,
            signin,
            mut body,
        } = r;
        let remaining = parse_rate_header(header(&headers, "x-rate-limit-remaining"));
        let mut head = Vec::new();
        if status == 401 || (status == 403 && !remaining.is_some_and(|v| v <= 0.0)) {
            body.by_ref()
                .take(REJECTION_BODY)
                .read_to_end(&mut head)
                .ok();
        }
        if let Err(e) = self.judge(status, header(&headers, "location"), &head, signin, at) {
            drop(permit);
            if let Some((t, start_ms, started, ttfb_ms, attempt)) = stream_trace {
                let err = e.to_string();
                t.record_req(ReqRecord {
                    route: "canvas",
                    method: "GET",
                    url: at.as_str(),
                    start_ms,
                    ttfb_ms: Some(ttfb_ms),
                    total_ms: trace::duration_ms(started.elapsed()),
                    status: Some(status),
                    headers: &headers,
                    body: Some(&head),
                    req_body: None,
                    attempt,
                    error: Some(&err),
                });
            }
            return Err(e);
        }
        if is_throttled(status, remaining, &head) {
            if let Some((t, start_ms, started, ttfb_ms, attempt)) = stream_trace {
                let err = exhausted.then(|| CanvasError::Throttled.to_string());
                t.record_req(ReqRecord {
                    route: "canvas",
                    method: "GET",
                    url: at.as_str(),
                    start_ms,
                    ttfb_ms: Some(ttfb_ms),
                    total_ms: trace::duration_ms(started.elapsed()),
                    status: Some(status),
                    headers: &headers,
                    body: Some(&head),
                    req_body: None,
                    attempt,
                    error: err.as_deref(),
                });
            }
            let retry_after = header(&headers, "retry-after").map(str::to_string);
            permit.throttled(remaining, retry_after.as_deref(), throttle_tries);
            return Ok(StreamOutcome::Throttled(status));
        }
        permit.observe(remaining);
        let reader: Box<dyn Read + Send> = match stream_trace {
            Some((t, start_ms, started, ttfb_ms, attempt)) => {
                let traced = t.wrap_stream(
                    Box::new(body),
                    StreamMeta {
                        route: "canvas",
                        method: "GET".to_string(),
                        url: at.as_str().to_string(),
                        status,
                        headers: headers.clone(),
                        attempt,
                        started,
                        start_ms,
                        ttfb_ms,
                        initial_bytes: head.clone(),
                    },
                );
                if head.is_empty() {
                    traced
                } else {
                    Box::new(std::io::Cursor::new(head).chain(traced))
                }
            }
            None if head.is_empty() => Box::new(body),
            None => Box::new(std::io::Cursor::new(head).chain(body)),
        };
        Ok(StreamOutcome::Ready(Streamed {
            status,
            headers,
            body: Box::new(PermitReader {
                inner: reader,
                permit: Some(permit),
            }),
        }))
    }
}

/// Idle connections one `Canvas` keeps per file host: more than the sync's
/// download workers (`sync::downloads::WORKERS`), so each reuses its own.
const FILE_HOST_IDLE_PER_HOST: usize = 16;

/// Each file origin has its own agents so even a parent-domain cookie stays
/// with the host that set it. Clones share an agent's connections.
#[derive(Default)]
pub(super) struct FileHosts {
    agents: std::sync::Mutex<std::collections::HashMap<(url::Origin, bool), ureq::Agent>>,
}

impl FileHosts {
    pub(super) fn new() -> Self {
        Self::default()
    }

    pub(super) fn agent(&self, url: &Url, streaming: bool) -> ureq::Agent {
        crate::providers::ratelimit::hold(&self.agents)
            .entry((url.origin(), streaming))
            .or_insert_with(|| {
                let builder = ureq::AgentBuilder::new()
                    .redirects(0)
                    .timeout_connect(Duration::from_secs(30))
                    .max_idle_connections(FILE_HOST_IDLE_PER_HOST)
                    .max_idle_connections_per_host(FILE_HOST_IDLE_PER_HOST);
                if streaming {
                    builder.timeout_read(TIMEOUT).build()
                } else {
                    builder.timeout(TIMEOUT).build()
                }
            })
            .clone()
    }
}

/// Names the host and why, never the URL: a file link is signed.
fn unreachable(url: &Url, e: &ureq::Transport) -> CanvasError {
    CanvasError::Unreachable(format!(
        "{}: {}",
        url.host_str().unwrap_or("the file host"),
        e.message()
            .map_or_else(|| e.kind().to_string(), str::to_string)
    ))
}

fn headers_of(resp: &ureq::Response) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for name in resp.headers_names() {
        for value in resp.all(&name) {
            out.push((name.to_lowercase(), value.to_string()));
        }
    }
    out
}

/// A GET to a host that is not Canvas: no Canvas cookie, no redirects
/// followed.
pub(super) fn direct(hosts: &FileHosts, url: &Url) -> Result<Hop, CanvasError> {
    retried(true, |attempt| {
        let active = trace::active();
        let timing = active.as_ref().map(|t| (t.now_ms(), Instant::now()));
        let resp = match hosts.agent(url, false).get(url.as_str()).call() {
            Ok(resp) => resp,
            Err(ureq::Error::Status(_, resp)) => resp,
            Err(ureq::Error::Transport(t)) => {
                let err = unreachable(url, &t);
                if let (Some(tr), Some((start_ms, started))) = (active, timing) {
                    let msg = err.to_string();
                    tr.record_req(ReqRecord {
                        route: "direct",
                        method: "GET",
                        url: url.as_str(),
                        start_ms,
                        ttfb_ms: None,
                        total_ms: trace::duration_ms(started.elapsed()),
                        status: None,
                        headers: &[],
                        body: None,
                        req_body: None,
                        attempt,
                        error: Some(&msg),
                    });
                }
                return Err(err);
            }
        };
        let ttfb_ms = timing.map(|(_, started)| trace::duration_ms(started.elapsed()));
        let (status, headers) = (resp.status(), headers_of(&resp));
        let mut body = Vec::new();
        if let Err(e) = resp.into_reader().read_to_end(&mut body) {
            let err = CanvasError::Unreachable(format!("the answer was cut off: {e}"));
            if let (Some(tr), Some((start_ms, started))) = (active, timing) {
                let msg = err.to_string();
                tr.record_req(ReqRecord {
                    route: "direct",
                    method: "GET",
                    url: url.as_str(),
                    start_ms,
                    ttfb_ms,
                    total_ms: trace::duration_ms(started.elapsed()),
                    status: Some(status),
                    headers: &headers,
                    body: Some(&body),
                    req_body: None,
                    attempt,
                    error: Some(&msg),
                });
            }
            return Err(err);
        }
        if let (Some(tr), Some((start_ms, started))) = (active, timing) {
            tr.record_req(ReqRecord {
                route: "direct",
                method: "GET",
                url: url.as_str(),
                start_ms,
                ttfb_ms,
                total_ms: trace::duration_ms(started.elapsed()),
                status: Some(status),
                headers: &headers,
                body: Some(&body),
                req_body: None,
                attempt,
                error: None,
            });
        }
        Ok(Hop {
            status,
            headers,
            body,
        })
    })
}

/// `direct`, with the body left on the wire; each read is bounded by `TIMEOUT`.
pub(super) fn direct_stream(hosts: &FileHosts, url: &Url) -> Result<Streamed, CanvasError> {
    let active = trace::active();
    let timing = active.as_ref().map(|t| (t.now_ms(), Instant::now()));
    let resp = match hosts.agent(url, true).get(url.as_str()).call() {
        Ok(resp) => resp,
        Err(ureq::Error::Status(_, resp)) => resp,
        Err(ureq::Error::Transport(t)) => {
            let err = unreachable(url, &t);
            if let (Some(tr), Some((start_ms, started))) = (active, timing) {
                let msg = err.to_string();
                tr.record_req(ReqRecord {
                    route: "direct",
                    method: "GET",
                    url: url.as_str(),
                    start_ms,
                    ttfb_ms: None,
                    total_ms: trace::duration_ms(started.elapsed()),
                    status: None,
                    headers: &[],
                    body: None,
                    req_body: None,
                    attempt: 0,
                    error: Some(&msg),
                });
            }
            return Err(err);
        }
    };
    let status = resp.status();
    let headers = headers_of(&resp);
    let reader: Box<dyn Read + Send> = match (active, timing) {
        (Some(tr), Some((start_ms, started))) => {
            let ttfb_ms = trace::duration_ms(started.elapsed());
            tr.wrap_stream(
                Box::new(resp.into_reader()),
                StreamMeta {
                    route: "direct",
                    method: "GET".to_string(),
                    url: url.as_str().to_string(),
                    status,
                    headers: headers.clone(),
                    attempt: 0,
                    started,
                    start_ms,
                    ttfb_ms,
                    initial_bytes: Vec::new(),
                },
            )
        }
        _ => Box::new(resp.into_reader()),
    };
    Ok(Streamed {
        status,
        headers,
        body: reader,
    })
}
