//! The session half of `Ed`: authenticated requests through oculus-keyd, token
//! renewal, and saving a pasted token.

use super::pacer::{Pacer, Refusal};
use super::{api_base, Ed, ED_API, TIMEOUT};

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use keyd_core::client::{SessionKind, SESSION_TIMEOUT};

use crate::providers::credentials::{Credentialed, KeydError};
use crate::sync::trace::{self, ReqRecord};

/// Why an Ed request has no answer, in words for the log and the CLI.
pub(super) fn keyd_failure(error: KeydError) -> String {
    match error {
        KeydError::Absent => "oculus-keyd is not running or not installed, and Ed is reached \
                              only through it (`oculus keyd status`)."
            .to_string(),
        KeydError::Missing(_) | KeydError::NoSession(..) => {
            "No saved Ed token — run `oculus auth ed <TOKEN>`, or sync a course with an Ed \
             Discussion tool."
                .to_string()
        }
        other => other.to_string(),
    }
}

impl Ed {
    /// A client of the oculus-keyd serving `data_dir`.
    pub fn open(data_dir: &Path) -> Self {
        #[cfg(not(test))]
        let pacer = Pacer::shared();
        #[cfg(test)]
        let pacer = Pacer::for_tests();
        Ed {
            keyd: Credentialed::at(data_dir),
            data_dir: data_dir.to_path_buf(),
            api: Mutex::new(api_base(data_dir)),
            courses: Mutex::new(None),
            me: std::sync::OnceLock::new(),
            pacer,
            cancel: None,
            refusal_logged: AtomicBool::new(false),
        }
    }

    /// Attach a cancellation check polled while a request waits its turn.
    pub fn with_cancel(mut self, cancel: Arc<dyn Fn() -> bool + Send + Sync>) -> Self {
        self.cancel = Some(cancel);
        self
    }

    #[cfg(test)]
    pub(crate) fn with_pacer(mut self, pacer: Arc<Pacer>) -> Self {
        self.pacer = pacer;
        self
    }

    fn is_cancelled(&self) -> bool {
        self.cancel.as_ref().is_some_and(|c| c())
    }

    /// Whether oculus-keyd holds an Ed token right now.
    pub fn has_session(&self) -> bool {
        self.keyd.session_status().is_ok_and(|s| s.ed)
    }

    /// Validate a pasted token against `/api/user`, hand it to oculus-keyd,
    /// return the name. The check is a direct request: the token is not
    /// stored yet, and a bad paste must not replace a working session.
    pub fn set_token(data_dir: &Path, token: &str) -> Result<String, String> {
        store_token(&Credentialed::at(data_dir), &api_base(data_dir), token)
    }

    pub fn whoami(&self) -> Result<String, String> {
        let user = self.get("/user")?;
        Ok(user["user"]["name"]
            .as_str()
            .unwrap_or("Ed user")
            .to_string())
    }

    /// GET `/api{path}` with oculus-keyd attaching the token.
    pub(super) fn get(&self, path: &str) -> Result<serde_json::Value, String> {
        let (status, body) = self.send_paced("GET", path, &[], b"")?;
        json_reply(status, &body, path)
    }

    /// PUT `/api{path}` with no body, for an action whose answer is only its
    /// status.
    pub(super) fn put(&self, path: &str) -> Result<(), String> {
        let (status, _) = self.send_paced("PUT", path, &[], b"")?;
        if (200..300).contains(&status) {
            return Ok(());
        }
        Err(status_error(status, path))
    }

    /// POST `body` as JSON to `/api{path}` with oculus-keyd attaching the token.
    pub(super) fn post(
        &self,
        path: &str,
        body: &serde_json::Value,
    ) -> Result<serde_json::Value, String> {
        let (status, answer) = self.send_paced(
            "POST",
            path,
            &[("content-type", "application/json")],
            body.to_string().as_bytes(),
        )?;
        json_reply(status, &answer, path)
    }

    /// One request through the shared [`Pacer`], sent again while Ed answers
    /// 429: a refused request did nothing, so a POST is as safe to repeat as a
    /// GET. The answer's status and body.
    fn send_paced(
        &self,
        method: &str,
        path: &str,
        headers: &[(&str, &str)],
        body: &[u8],
    ) -> Result<(u16, Vec<u8>), String> {
        let stop = || self.is_cancelled();
        let mut tries = 0;
        loop {
            let permit = {
                let span = trace::span("ed_pace_wait", "", path);
                let started = Instant::now();
                let permit = self.pacer.acquire(&stop).map_err(|_| cancelled())?;
                if started.elapsed() <= PACE_SPAN_MIN {
                    span.discard();
                }
                permit
            };
            let active = trace::active();
            let timing = active.as_ref().map(|t| (t.now_ms(), Instant::now()));
            let sent = self
                .keyd
                .send(
                    "ed",
                    method,
                    &format!("{ED_API}{path}"),
                    headers,
                    body,
                    SESSION_TIMEOUT,
                )
                .map_err(keyd_failure);
            if let (Some(t), Some((start_ms, started))) = (active, timing) {
                let url = format!("{}{path}", self.api.lock().unwrap());
                let total_ms = trace::duration_ms(started.elapsed());
                let reply = sent.as_ref().ok();
                t.record_req(ReqRecord {
                    route: "ed",
                    method,
                    url: &url,
                    start_ms,
                    ttfb_ms: reply.map(|_| total_ms),
                    total_ms,
                    status: reply.map(|r| r.status),
                    headers: reply.map_or(&[][..], |r| &r.headers[..]),
                    body: reply.map(|r| &r.body[..]),
                    req_body: Some(body),
                    attempt: tries,
                    error: sent.as_ref().err().map(String::as_str),
                });
            }
            let reply = sent?;
            if reply.status != 429 {
                return Ok((reply.status, reply.body));
            }
            let refusal = permit.refused(reply.header("retry-after"));
            self.log_first_refusal(&reply.headers, &refusal);
            if tries >= RATE_LIMIT_RETRIES {
                return Ok((reply.status, reply.body));
            }
            {
                let _wait = trace::span("ed_429_wait", "", path);
                self.pacer.wait_pause(&stop).map_err(|_| cancelled())?;
            }
            tries += 1;
        }
    }

    /// One line the first time this client is refused, with every header that
    /// looks like a rate limit: Ed documents none.
    fn log_first_refusal(&self, headers: &[(String, String)], refusal: &Refusal) {
        if self.refusal_logged.swap(true, Ordering::Relaxed) {
            return;
        }
        let limits: Vec<String> = headers
            .iter()
            .filter(|(name, _)| {
                let name = name.to_ascii_lowercase();
                ["x-ratelimit", "ratelimit", "retry-after"]
                    .iter()
                    .any(|prefix| name.starts_with(prefix))
            })
            .map(|(name, value)| format!("{name}: {value}"))
            .collect();
        let limits = if limits.is_empty() {
            "none".to_string()
        } else {
            limits.join(", ")
        };
        elog!(
            "[oculus] ed answered 429; every ed request pauses {:.1}s, burst now {} \
             (rate-limit headers: {limits})",
            refusal.pause.as_secs_f64(),
            refusal.burst
        );
    }

    /// Extend the session and keep the fresh token. Best-effort.
    pub(super) fn renew(&self) {
        let Ok((status, body)) = self.send_paced("POST", "/renew_token", &[], b"") else {
            return;
        };
        if !(200..300).contains(&status) {
            return;
        }
        // The token is in the body, so this is the one place it reaches us.
        let Some(new) = serde_json::from_slice::<serde_json::Value>(&body)
            .ok()
            .and_then(|v| v["token"].as_str().map(str::to_string))
            .filter(|t| !t.is_empty())
        else {
            return;
        };
        if let Err(e) = self.keyd.session_put(SessionKind::Ed, &new) {
            elog!("[oculus] ed token was not saved: {e}");
        }
    }
}

/// How many times a 429 is waited out before it is reported.
const RATE_LIMIT_RETRIES: u32 = 6;

/// A pacer wait this short is not worth a trace span.
const PACE_SPAN_MIN: Duration = Duration::from_millis(50);

fn cancelled() -> String {
    "cancelled".to_string()
}

/// An Ed API answer as JSON; an empty success (a reset answers so) is null.
fn json_reply(status: u16, body: &[u8], path: &str) -> Result<serde_json::Value, String> {
    if (200..300).contains(&status) {
        if body.trim_ascii().is_empty() {
            return Ok(serde_json::Value::Null);
        }
        return serde_json::from_slice(body).map_err(|e| format!("bad JSON: {e}"));
    }
    Err(status_error(status, path))
}

fn status_error(status: u16, path: &str) -> String {
    match status {
        401 => "Ed rejected the token (401) — run `oculus auth ed <TOKEN>` with a fresh one"
            .to_string(),
        code => format!("HTTP {code} for {path}"),
    }
}

/// Check `token` against `base`/user directly, then give it to oculus-keyd.
pub(super) fn store_token(keyd: &Credentialed, base: &str, token: &str) -> Result<String, String> {
    let token = token.trim();
    if token.is_empty() {
        return Err("The Ed token is empty.".to_string());
    }
    let url = format!("{base}/user");
    let user: serde_json::Value = match crate::sources::http::get(&url)
        .timeout(TIMEOUT)
        .set("x-token", token)
        .call()
    {
        Ok(r) => r
            .into_string()
            .map_err(|e| format!("unreadable response: {e}"))
            .and_then(|s| serde_json::from_str(&s).map_err(|e| format!("bad JSON: {e}")))?,
        Err(ureq::Error::Status(code, _)) => return Err(status_error(code, "/user")),
        Err(e) => return Err(e.to_string()),
    };
    let name = user["user"]["name"]
        .as_str()
        .unwrap_or("Ed user")
        .to_string();
    keyd.session_put(SessionKind::Ed, token)
        .map_err(keyd_failure)?;
    Ok(name)
}
