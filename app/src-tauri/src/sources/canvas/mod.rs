//! Canvas HTTP access for the app and the `oculus` CLI: requests through
//! oculus-keyd's `canvas` route, which holds the session cookie and signs in
//! again when Canvas rejects it; retries; redirects; Link-header pagination.
//! In Rust, not a WebView — see `docs/architecture.md`.

mod download;
mod error;
mod governor;
mod transport;

#[cfg(test)]
mod tests;

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, PoisonError};

use crate::providers::credentials::Credentialed;
use crate::providers::ratelimit::hold;

pub use error::CanvasError;
use governor::Governor;
pub(crate) use transport::Hop;

/// Bounds a request to a host other than Canvas. Canvas requests are bounded
/// by oculus-keyd's own read timeout, and nothing above this layer has one.
const TIMEOUT: std::time::Duration = std::time::Duration::from_secs(180);
const RETRIES: u32 = 2;

/// Returned by [`Canvas::download_to`] when its `cancelled` poll said stop.
pub use crate::runtime::stream::CANCELLED;

/// A finished response. 4xx/5xx are values (a locked module is a 403 to
/// skip); `Err` means the request never completed, after retries.
#[derive(Debug)]
pub struct Res {
    pub status: u16,
    pub body: Vec<u8>,
    pub content_type: String,
    /// `rel="next"` target from the Link header, if any.
    pub next: Option<String>,
    /// `X-Rate-Limit-Remaining` parsed from the response, if present and valid.
    pub rate_limit_remaining: Option<f64>,
    /// `X-Request-Cost` parsed from the response, if present and valid.
    pub request_cost: Option<f64>,
}

impl Res {
    pub fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }
    pub fn json(&self) -> Result<serde_json::Value, CanvasError> {
        serde_json::from_slice(&self.body)
            .map_err(|e| CanvasError::Failed(format!("bad JSON: {e}")))
    }
}

impl From<Hop> for Res {
    fn from(hop: Hop) -> Res {
        Res {
            content_type: hop.header("content-type").unwrap_or_default().to_string(),
            next: hop.header("link").and_then(parse_next_link),
            rate_limit_remaining: hop.rate_limit_remaining(),
            request_cost: hop.request_cost(),
            status: hop.status,
            body: hop.body,
        }
    }
}

#[derive(Clone)]
enum ProbeOutcome {
    /// `/api/v1/users/self` answered 2xx: retry the 404ing request once.
    Retry,
    /// The probe found the session dead.
    Expired(CanvasError),
    /// The probe gave another non-2xx answer: keep the original 404.
    Keep,
}

enum SessionCheck {
    NotStarted,
    InFlight {
        #[cfg(test)]
        waiters: usize,
    },
    Done(ProbeOutcome),
}

/// One run's view of Canvas. It holds no session: oculus-keyd does, and
/// attaches it to each request. The first `CanvasError::Expired` is kept, and
/// every later request fails with it at once, so a run learns the session is
/// gone from one place ([`Canvas::expired`]) and does not ask oculus-keyd to
/// sign in again for each request left. Open a new `Canvas` per run.
pub struct Canvas {
    keyd: Credentialed,
    governor: Arc<Governor>,
    cancel: Option<Arc<dyn Fn() -> bool + Send + Sync>>,
    expired: Arc<Mutex<Option<CanvasError>>>,
    /// Single-flight gate for the `/api/v1/users/self` probe triggered by an
    /// API 404 ([`Canvas::get_hop`]); concurrent 404s wait on its outcome.
    session_check: (Mutex<SessionCheck>, Condvar),
    /// Set once this client has logged its first throttled answer.
    throttle_logged: AtomicBool,
    /// The institution profile this run is for; `None` before a Canvas
    /// address is set, and then every Canvas request fails with that.
    institution: Option<crate::sources::institution::Institution>,
    /// The profile's Canvas origin.
    base: Option<url::Url>,
    /// Pooled clients for the hosts a download leaves Canvas for.
    file_hosts: transport::FileHosts,
}

/// Outcome of pinging Canvas through the saved session.
pub enum SessionProbe {
    Valid(String),
    /// Canvas turned the session down, after oculus-keyd tried to sign in.
    Rejected(String),
    /// No answer, a 5xx, or no oculus-keyd: the session may be fine.
    Unreachable(String),
}

fn display_name(v: &serde_json::Value) -> String {
    v["name"]
        .as_str()
        .or_else(|| v["short_name"].as_str())
        .unwrap_or("Canvas user")
        .to_string()
}

impl Canvas {
    /// A client of the oculus-keyd serving `data_dir`, for the Canvas its
    /// institution profile names.
    pub fn open(data_dir: &Path) -> Self {
        let institution = crate::sources::institution::load(data_dir);
        #[cfg(not(test))]
        let governor = Governor::shared();
        #[cfg(test)]
        let governor = Governor::for_tests();
        Canvas {
            keyd: Credentialed::at(data_dir),
            governor,
            cancel: None,
            expired: Arc::default(),
            session_check: (Mutex::new(SessionCheck::NotStarted), Condvar::new()),
            throttle_logged: AtomicBool::new(false),
            base: institution
                .as_ref()
                .and_then(|i| url::Url::parse(&i.canvas).ok()),
            institution,
            file_hosts: transport::FileHosts::new(),
        }
    }

    /// Attach a cancellation predicate polled during governor waits.
    pub fn with_cancel(mut self, cancel: Arc<dyn Fn() -> bool + Send + Sync>) -> Self {
        self.cancel = Some(cancel);
        self
    }

    #[cfg(test)]
    pub(crate) fn with_governor(mut self, governor: Arc<Governor>) -> Self {
        self.governor = governor;
        self
    }

    #[cfg(test)]
    pub(crate) fn governor(&self) -> &Arc<Governor> {
        &self.governor
    }

    #[cfg(test)]
    pub(crate) fn probe_waiters(&self) -> usize {
        match *hold(&self.session_check.0) {
            SessionCheck::InFlight { waiters } => waiters,
            _ => 0,
        }
    }

    pub(super) fn is_cancelled(&self) -> bool {
        self.cancel.as_ref().is_some_and(|c| c())
    }

    pub(super) fn stop_error(&self) -> CanvasError {
        self.expired().unwrap_or(CanvasError::Cancelled)
    }

    pub(super) fn note_throttle(&self, status: u16) {
        if !self.throttle_logged.swap(true, Ordering::Relaxed) {
            elog!("[oculus] canvas rate-limited (HTTP {status}); pacing requests");
        }
    }

    /// The institution profile this client was opened with.
    pub fn institution(&self) -> Option<&crate::sources::institution::Institution> {
        self.institution.as_ref()
    }

    /// Whether oculus-keyd holds a Canvas session right now. False when it
    /// holds none or cannot be asked; a request still signs in on demand, so
    /// this is for display, not a gate ([`Canvas::check_keyd`] is one).
    pub fn has_session(&self) -> bool {
        self.keyd.session_status().is_ok_and(|s| s.canvas)
    }

    /// `https://host` of this Canvas, or the "no Canvas address" error.
    pub fn base(&self) -> Result<String, CanvasError> {
        self.base
            .as_ref()
            .map(|u| u.origin().ascii_serialization())
            .ok_or_else(|| {
                CanvasError::Failed(crate::sources::institution::NOT_CONFIGURED.to_string())
            })
    }

    /// `KeydAbsent` (or another keyd error) when oculus-keyd cannot be asked.
    pub fn check_keyd(&self) -> Result<(), CanvasError> {
        self.keyd
            .session_status()
            .map(|_| ())
            .map_err(CanvasError::from_keyd)
    }

    /// The `Expired` this client has met, if any.
    pub fn expired(&self) -> Option<CanvasError> {
        self.expired.lock().unwrap().clone()
    }

    /// Whether this client has met `Expired`, for a check that outlives a
    /// borrow of it (another client's stop check).
    pub fn expiry_check(&self) -> impl Fn() -> bool + Send + Sync + 'static {
        let expired = Arc::clone(&self.expired);
        move || hold(&expired).is_some()
    }

    fn latch<T>(&self, result: Result<T, CanvasError>) -> Result<T, CanvasError> {
        if let Err(e @ CanvasError::Expired(_)) = &result {
            self.expired
                .lock()
                .unwrap()
                .get_or_insert_with(|| e.clone());
        }
        result
    }

    /// GET an absolute URL or a Canvas-relative path, following up to five
    /// redirects. A Canvas URL goes through oculus-keyd, which attaches the
    /// cookie; any other host (a `public_url` is a pre-signed S3 link) is
    /// fetched directly, over this client's pooled connections, without it.
    pub fn get(&self, url_or_path: &str) -> Result<Res, CanvasError> {
        let mut url = self.resolve(url_or_path)?;
        for followed in 0.. {
            let hop = if self.is_canvas(&url) {
                self.get_hop(&url)?
            } else {
                transport::direct(&self.file_hosts, &url)?
            };
            let Some(next) = hop.redirect_from(&url)? else {
                return Ok(hop.into());
            };
            if followed == transport::MAX_REDIRECTS {
                return Err(CanvasError::Failed(format!(
                    "Canvas redirected more than {} times",
                    transport::MAX_REDIRECTS
                )));
            }
            url = next;
        }
        unreachable!("the loop returns")
    }

    /// One GET to Canvas. The first API 404 probes `/api/v1/users/self` while
    /// concurrent 404s wait on that one probe, then each retries once if it
    /// answered 2xx (keyd omits `signin` on success, so we cannot skip it).
    fn get_hop(&self, url: &url::Url) -> Result<Hop, CanvasError> {
        let checked_before = matches!(*hold(&self.session_check.0), SessionCheck::Done(_));
        let hop = self.hop("GET", url, &[], b"")?;
        if hop.status != 404 || !url.path().starts_with("/api/") || checked_before {
            return Ok(hop);
        }
        match self.await_session_probe()? {
            ProbeOutcome::Retry => self.hop("GET", url, &[], b""),
            ProbeOutcome::Expired(e) => Err(e),
            ProbeOutcome::Keep => Ok(hop),
        }
    }

    fn await_session_probe(&self) -> Result<ProbeOutcome, CanvasError> {
        let (lock, wake) = &self.session_check;
        let mut state = hold(lock);
        #[cfg(test)]
        let mut counted = false;
        loop {
            match &mut *state {
                SessionCheck::NotStarted => {
                    *state = SessionCheck::InFlight {
                        #[cfg(test)]
                        waiters: 0,
                    };
                    drop(state);
                    return Ok(self.run_session_probe());
                }
                SessionCheck::InFlight { .. } => {
                    #[cfg(test)]
                    if !counted {
                        if let SessionCheck::InFlight { waiters } = &mut *state {
                            *waiters += 1;
                            counted = true;
                        }
                    }
                    if self.is_cancelled() {
                        return Err(CanvasError::Cancelled);
                    }
                    state = wake
                        .wait_timeout(state, governor::POLL_INTERVAL)
                        .unwrap_or_else(PoisonError::into_inner)
                        .0;
                }
                SessionCheck::Done(outcome) => return Ok(outcome.clone()),
            }
        }
    }

    fn run_session_probe(&self) -> ProbeOutcome {
        struct Finish<'a>(&'a (Mutex<SessionCheck>, Condvar), Option<ProbeOutcome>);
        impl Drop for Finish<'_> {
            fn drop(&mut self) {
                let outcome = self.1.take().unwrap_or(ProbeOutcome::Keep);
                *hold(&self.0 .0) = SessionCheck::Done(outcome);
                self.0 .1.notify_all();
            }
        }
        let mut finish = Finish(&self.session_check, None);
        let outcome = match self.resolve("/api/v1/users/self") {
            Ok(probe_url) => match self.hop("GET", &probe_url, &[], b"") {
                Ok(me) if (200..300).contains(&me.status) => ProbeOutcome::Retry,
                Err(e @ CanvasError::Expired(_)) => ProbeOutcome::Expired(e),
                _ => ProbeOutcome::Keep,
            },
            Err(_) => ProbeOutcome::Keep,
        };
        finish.1 = Some(outcome.clone());
        outcome
    }

    pub fn get_json(&self, url_or_path: &str) -> Result<serde_json::Value, CanvasError> {
        let r = self.get(url_or_path)?;
        if !r.ok() {
            return Err(CanvasError::Http {
                status: r.status,
                what: url_or_path.to_string(),
            });
        }
        r.json()
    }

    /// Follow `rel="next"` and concatenate every page; a 401, 403 or 404
    /// mid-walk (Canvas's "you may not see this") stops with what we have.
    pub fn get_all(&self, url_or_path: &str) -> Result<Vec<serde_json::Value>, CanvasError> {
        self.get_all_checked(url_or_path).map(|(items, _)| items)
    }

    /// [`Canvas::get_all`], also reporting whether every page answered 2xx
    /// (`false` when a 401, 403 or 404 ended the walk early).
    pub fn get_all_checked(
        &self,
        url_or_path: &str,
    ) -> Result<(Vec<serde_json::Value>, bool), CanvasError> {
        let mut out = Vec::new();
        let mut complete = true;
        let mut next = Some(url_or_path.to_string());
        while let Some(url) = next {
            let r = self.get(&url)?;
            if !r.ok() {
                if matches!(r.status, 401 | 403 | 404) {
                    complete = false;
                    break;
                }
                return Err(CanvasError::Http {
                    status: r.status,
                    what: url,
                });
            }
            match r.json()? {
                serde_json::Value::Array(items) => out.extend(items),
                other => out.push(other),
            }
            next = r.next.clone();
        }
        Ok((out, complete))
    }

    /// Ping Canvas and classify the answer. Only `Rejected` means the session
    /// is dead: `Unreachable` covers a flat network, a Canvas outage and a
    /// missing oculus-keyd, so none of them forces a fresh sign-in.
    pub fn probe(&self) -> SessionProbe {
        match self.get("/api/v1/users/self") {
            Ok(r) if r.ok() => match r.json() {
                Ok(v) => SessionProbe::Valid(display_name(&v)),
                Err(e) => SessionProbe::Unreachable(format!("unreadable Canvas response: {e}")),
            },
            Ok(r) if r.status == 401 => SessionProbe::Rejected(
                "Canvas rejected the session (401) — sign in again.".to_string(),
            ),
            Ok(r) if r.status >= 500 => {
                SessionProbe::Unreachable(format!("Canvas returned HTTP {}", r.status))
            }
            Ok(r) => SessionProbe::Rejected(format!("Canvas returned HTTP {}", r.status)),
            Err(e @ CanvasError::Expired(_)) => SessionProbe::Rejected(e.to_string()),
            Err(e) => SessionProbe::Unreachable(e.to_string()),
        }
    }

    /// The name the student goes by on Canvas: their display name
    /// (`short_name`), else their full name. Home greets them with it until
    /// they set their own in Settings → Instructions.
    pub fn short_name(&self) -> Result<String, String> {
        let r = self.get("/api/v1/users/self").map_err(|e| e.to_string())?;
        if !r.ok() {
            return Err(format!("Canvas returned HTTP {}", r.status));
        }
        let v: serde_json::Value = r.json().map_err(|e| e.to_string())?;
        v["short_name"]
            .as_str()
            .or_else(|| v["name"].as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "Canvas gave no name".to_string())
    }

    pub fn whoami(&self) -> Result<String, String> {
        match self.probe() {
            SessionProbe::Valid(name) => Ok(name),
            SessionProbe::Rejected(why) | SessionProbe::Unreachable(why) => Err(why),
        }
    }
}

/// `<https://…?page=2>; rel="next", <…>; rel="last"` → the next URL.
fn parse_next_link(link: &str) -> Option<String> {
    link.split(',')
        .find(|part| part.contains("rel=\"next\""))
        .and_then(|part| {
            let start = part.find('<')? + 1;
            let end = part[start..].find('>')? + start;
            Some(part[start..end].to_string())
        })
}
