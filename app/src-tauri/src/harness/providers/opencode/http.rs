//! The server's HTTP surface: one place that builds URLs, sends, and turns an
//! answer or an error into text that is safe to log.

use serde_json::Value;

use super::events::error_sentence;
use super::redact::scrub;
use super::server::OpencodeServer;

impl OpencodeServer {
    /// Every request to the server, API or event stream, is built here so
    /// the per-spawn `Authorization` rides each one.
    pub(super) fn request_on(
        &self,
        agent: &ureq::Agent,
        method: &str,
        path: &str,
    ) -> ureq::Request {
        agent
            .request(method, &format!("{}{path}", self.base))
            .set("Authorization", self.auth.header())
    }

    fn request(&self, method: &str, path: &str) -> ureq::Request {
        self.request_on(&self.api, method, path)
    }

    pub(super) fn get(&self, path: &str) -> Result<Value, String> {
        #[cfg(test)]
        if let Some(replay) = &self.replay {
            return Ok(replay("GET", path, Value::Null));
        }
        self.finish(self.request("GET", path).call(), path)
    }

    /// [`Self::get`], with a 404 as `None`: the thing asked for is not there,
    /// which a caller may recover from where any other failure it may not.
    pub(super) fn get_found(&self, path: &str) -> Result<Option<Value>, String> {
        #[cfg(test)]
        if let Some(replay) = &self.replay {
            return Ok(Some(replay("GET", path, Value::Null)));
        }
        match self.request("GET", path).call() {
            Err(ureq::Error::Status(404, _)) => Ok(None),
            answer => self.finish(answer, path).map(Some),
        }
    }

    /// `send_string`: ureq's `json` feature is off in this crate.
    pub(super) fn post(&self, path: &str, body: Value) -> Result<Value, String> {
        #[cfg(test)]
        if let Some(replay) = &self.replay {
            return Ok(replay("POST", path, body.clone()));
        }
        self.finish(
            self.request("POST", path)
                .set("Content-Type", "application/json")
                .send_string(&body.to_string()),
            path,
        )
    }

    /// A `POST` with no body, for endpoints that declare none (`/abort`).
    pub(super) fn post_empty(&self, path: &str) -> Result<Value, String> {
        #[cfg(test)]
        if let Some(replay) = &self.replay {
            return Ok(replay("POST", path, Value::Null));
        }
        self.finish(self.request("POST", path).call(), path)
    }

    pub(super) fn delete(&self, path: &str) -> Result<Value, String> {
        #[cfg(test)]
        if let Some(replay) = &self.replay {
            return Ok(replay("DELETE", path, Value::Null));
        }
        self.finish(self.request("DELETE", path).call(), path)
    }

    /// 204 or an empty body is `Null`. Error text is [`super::redact::scrub`]bed: response
    /// bodies can echo provider keys, and errors end up in logs and rows.
    pub(super) fn finish(
        &self,
        r: Result<ureq::Response, ureq::Error>,
        path: &str,
    ) -> Result<Value, String> {
        match r {
            Ok(resp) => {
                let body = resp.into_string().unwrap_or_default();
                if body.trim().is_empty() {
                    return Ok(Value::Null);
                }
                serde_json::from_str(&body)
                    .map_err(|e| format!("opencode {path}: unreadable answer ({e})"))
            }
            Err(ureq::Error::Status(code, resp)) => {
                let body = resp.into_string().unwrap_or_default();
                let msg = match serde_json::from_str::<Value>(&body) {
                    Ok(v) => error_sentence(&v),
                    Err(_) => scrub(&body.chars().take(400).collect::<String>()),
                };
                Err(format!("opencode {path}: HTTP {code} {msg}"))
            }
            Err(e) => Err(format!("opencode {path}: {}", scrub(&e.to_string()))),
        }
    }

    /// No `?directory=`: `/auth/{id}` is machine-wide, not instance-scoped.
    pub(super) fn put_auth(&self, provider: &str, body: Value) -> Result<(), String> {
        let path = format!("/auth/{}", urlencode(provider));
        #[cfg(test)]
        if let Some(replay) = &self.replay {
            replay("PUT", &path, body);
            return Ok(());
        }
        let v = self.finish(
            self.request("PUT", &path)
                .set("Content-Type", "application/json")
                .send_string(&body.to_string()),
            &path,
        )?;
        if v.as_bool() == Some(false) {
            return Err("opencode would not accept that credential.".into());
        }
        Ok(())
    }
}

pub(in crate::harness) fn urlencode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::path::PathBuf;
    use std::sync::{mpsc, Arc, Mutex};

    use serde_json::json;

    use super::super::basic::BasicAuth;
    use super::*;
    use crate::harness::child::ChildProc;

    /// A loopback server that answers `{}` to `n` requests and hands back
    /// each request's `Authorization` header.
    fn recorder(n: usize) -> (String, mpsc::Receiver<Option<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            for stream in listener.incoming().take(n) {
                let mut stream = stream.unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let (mut auth, mut length) = (None, 0usize);
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    let line = line.trim_end();
                    if line.is_empty() {
                        break;
                    }
                    let (name, value) = line.split_once(':').unwrap_or((line, ""));
                    match name.to_ascii_lowercase().as_str() {
                        "authorization" => auth = Some(value.trim().to_string()),
                        "content-length" => length = value.trim().parse().unwrap(),
                        _ => {}
                    }
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                tx.send(auth).unwrap();
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}",
                );
            }
        });
        (base, rx)
    }

    fn server(base: String) -> OpencodeServer {
        OpencodeServer {
            proc: ChildProc::replay(Arc::new(|_| Ok(()))),
            replay: None,
            base,
            auth: BasicAuth::for_password("hunter2"),
            directory: PathBuf::from("/lib/agents"),
            api: ureq::AgentBuilder::new().build(),
            stream: ureq::AgentBuilder::new().build(),
            routes: Mutex::new(HashMap::new()),
            default_sink: None,
            raw_log: None,
        }
    }

    #[test]
    fn every_request_and_the_event_stream_carry_the_password() {
        let (base, seen) = recorder(7);
        let s = server(base);
        s.get("/global/health").unwrap();
        s.get_found("/session/x").unwrap();
        s.post("/session", json!({})).unwrap();
        s.post_empty("/session/x/abort").unwrap();
        s.delete("/session/x").unwrap();
        s.put_auth("anthropic", json!({"type": "api"})).unwrap();
        s.request_on(&s.stream, "GET", "/event").call().unwrap();
        let want = BasicAuth::for_password("hunter2").header().to_string();
        for _ in 0..7 {
            assert_eq!(seen.recv().unwrap().as_deref(), Some(want.as_str()));
        }
    }
}
