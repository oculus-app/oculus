//! The HTTPS client behind `forward`.

use std::io::Read;
use std::sync::Mutex;
use std::time::Duration;

use super::{Call, Route};
use crate::framing::MAX_BODY;
use crate::ops::OpError;

/// An answer whose head has arrived and whose body has not been read.
pub struct Opened {
    pub status: u16,
    /// Names lowercased (as ureq reports them), in the order they arrived.
    pub headers: Vec<(String, String)>,
    pub body: Box<dyn Read + Send>,
}

/// One HTTPS agent per read timeout for the process: its connection pool
/// outlives a request. No agent follows a redirect, reads a proxy from the
/// environment, or decompresses, so the bytes are the origin's and a
/// credential goes only where its route says.
pub struct Upstream {
    plain: ureq::Agent,
    timed: Mutex<Vec<(Duration, ureq::Agent)>>,
}

/// Idle keep-alive connections ureq keeps per origin host (ureq 2.12 defaults
/// to 1, which closes connections past the first under concurrent requests).
const MAX_IDLE_PER_HOST: usize = 16;

fn agent(read_timeout: Option<Duration>) -> ureq::Agent {
    let mut builder = ureq::AgentBuilder::new()
        .redirects(0)
        .try_proxy_from_env(false)
        .timeout_connect(Duration::from_secs(30))
        .max_idle_connections_per_host(MAX_IDLE_PER_HOST);
    if let Some(timeout) = read_timeout {
        builder = builder.timeout_read(timeout);
    }
    builder.build()
}

impl Default for Upstream {
    fn default() -> Self {
        Self::new()
    }
}

impl Upstream {
    pub fn new() -> Upstream {
        Upstream {
            plain: agent(None),
            timed: Mutex::new(Vec::new()),
        }
    }

    fn agent_for(&self, read_timeout: Option<Duration>) -> ureq::Agent {
        let Some(timeout) = read_timeout else {
            return self.plain.clone();
        };
        let mut agents = self.timed.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((_, existing)) = agents.iter().find(|(t, _)| *t == timeout) {
            return existing.clone();
        }
        let fresh = agent(Some(timeout));
        agents.push((timeout, fresh.clone()));
        fresh
    }

    /// Sends `call` to `route`'s origin with `credential` attached the way
    /// the route says, and returns at the end of the answer's head. An
    /// `upstream` error only when no answer arrived (DNS, connect, TLS, a
    /// reset, a read that stalled past the route's timeout). Its detail is
    /// the failure's kind and cause, never the URL, a header or the body.
    pub fn open(
        &self,
        route: &Route,
        call: &Call,
        credential: &str,
        body: &[u8],
    ) -> Result<Opened, OpError> {
        let url = format!("{}{}", route.origin, call.path);
        let mut request = self
            .agent_for(route.read_timeout)
            .request(call.method, &url);
        for (name, value) in &call.headers {
            request = request.set(name, value);
        }
        request = request.set("User-Agent", route.user_agent());
        let (name, value) = route.auth.header(credential);
        request = request.set(name, &value);
        let sent = if call.method == "GET" {
            request.call()
        } else {
            request.send_bytes(body)
        };
        let response = match sent {
            Ok(response) | Err(ureq::Error::Status(_, response)) => response,
            Err(ureq::Error::Transport(t)) => {
                return Err(OpError::new("upstream", transport_detail(&t)))
            }
        };

        let status = response.status();
        let mut headers = Vec::new();
        let mut seen: Vec<String> = Vec::new();
        for name in response.headers_names() {
            if seen.contains(&name) {
                continue;
            }
            for value in response.all(&name) {
                headers.push((name.clone(), value.to_string()));
            }
            seen.push(name);
        }
        Ok(Opened {
            status,
            headers,
            body: response.into_reader(),
        })
    }
}

/// The whole body, or an `upstream` error if it is over `MAX_BODY` or cannot
/// be read to its end.
pub fn read_capped(reader: impl Read) -> Result<Vec<u8>, OpError> {
    let mut out = Vec::new();
    reader
        .take(MAX_BODY + 1)
        .read_to_end(&mut out)
        .map_err(|e| OpError::new("upstream", format!("reading the answer: {e}")))?;
    if out.len() as u64 > MAX_BODY {
        return Err(OpError::new(
            "upstream",
            format!("the answer is over {MAX_BODY} bytes"),
        ));
    }
    Ok(out)
}

/// The kind, then each cause. ureq's own message is left out: it can name the
/// URL.
fn transport_detail(t: &ureq::Transport) -> String {
    let mut detail = t.kind().to_string();
    let mut source = std::error::Error::source(t);
    while let Some(cause) = source {
        detail.push_str(": ");
        detail.push_str(&cause.to_string());
        source = cause.source();
    }
    detail
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Barrier};

    use serde_json::json;

    use super::*;
    use crate::forward::Routes;
    use crate::test_support::{Answer, FakeOrigin};

    #[test]
    fn sixteen_concurrent_requests_return_to_the_upstream_pool() {
        const N: usize = 16;
        let gate = Arc::new(Barrier::new(N));
        let wave_gate = gate.clone();
        let origin = FakeOrigin::start_keep_alive(move |_| {
            wave_gate.wait();
            Answer {
                status: 200,
                headers: vec![],
                body: b"ok".to_vec(),
            }
        });
        let routes = Routes::compiled()
            .with_origin("canvas", &origin.origin)
            .unwrap();
        let route = Arc::new(routes.get("canvas").unwrap().clone());
        let upstream = Arc::new(Upstream::new());
        let req = json!({"secret": "canvas", "method": "GET", "path": "/api/v1/courses"});

        let run_wave = || {
            let handles: Vec<_> = (0..N)
                .map(|_| {
                    let (upstream, route, req) = (upstream.clone(), route.clone(), req.clone());
                    std::thread::spawn(move || {
                        let call = Call::parse(&req, &route, b"").unwrap();
                        let opened = upstream.open(&route, &call, "a=1", b"").unwrap();
                        assert_eq!(opened.status, 200);
                        assert_eq!(read_capped(opened.body).unwrap(), b"ok");
                    })
                })
                .collect();
            for h in handles {
                h.join().unwrap();
            }
        };

        run_wave();
        assert_eq!(origin.connections(), N);
        run_wave();
        assert_eq!(
            origin.connections(),
            N,
            "second wave of {N} concurrent requests should reuse all {N} pooled TCP connections"
        );
        assert_eq!(origin.hits().len(), N * 2);
    }

    #[test]
    fn a_session_route_sends_the_browser_string_and_a_cloud_route_the_app() {
        let origin = FakeOrigin::start(|_| Answer {
            status: 200,
            headers: vec![],
            body: b"ok".to_vec(),
        });
        let routes = Routes::compiled()
            .with_origin("canvas", &origin.origin)
            .unwrap()
            .with_origin(crate::names::VOYAGE, &origin.origin)
            .unwrap();
        let upstream = Upstream::new();
        for (name, path) in [
            ("canvas", "/api/v1/courses"),
            (crate::names::VOYAGE, "/v1/x"),
        ] {
            let route = routes.get(name).unwrap();
            let req = json!({"secret": name, "method": "GET", "path": path});
            let call = Call::parse(&req, route, b"").unwrap();
            let opened = upstream.open(route, &call, "a=1", b"").unwrap();
            read_capped(opened.body).unwrap();
        }
        let agents: Vec<_> = origin
            .hits()
            .iter()
            .map(|h| h.header("user-agent").map(str::to_string))
            .collect();
        assert_eq!(
            agents,
            [
                Some(crate::user_agent::BROWSER.to_string()),
                Some(crate::user_agent::APP.to_string())
            ]
        );
    }
}
