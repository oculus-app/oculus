//! A fake oculus-keyd on an isolated OS endpoint.

use std::io::Write;
use std::path::Path;
use std::sync::{Arc, Mutex};

use serde_json::Value;

use crate::providers::ratelimit::hold;

/// A stand-in `oculus-keyd` on `dir`'s endpoint, speaking its framing: each
/// request's header and body go to `handler`, whose header and body are the
/// reply. Its thread ends with the test process.
pub struct FakeKeyd {
    #[cfg(windows)]
    _registration: keyd_core::platform::TestBrokerRegistration,
    requests: Requests,
}

/// Each request's header and body, in arrival order.
type Requests = Arc<Mutex<Vec<(Value, Vec<u8>)>>>;

impl FakeKeyd {
    pub fn start<H>(dir: &Path, handler: H) -> Self
    where
        H: Fn(&Value, &[u8]) -> (Value, Vec<u8>) + Send + 'static,
    {
        use keyd_core::framing;

        // A data dir as a launch leaves it: the state folder is there.
        crate::library::paths::ensure_state_dir(dir).unwrap();
        let endpoint = crate::library::paths::keyd_socket_path(dir);
        let listener = keyd_core::platform::Listener::bind(&endpoint).unwrap();
        #[cfg(windows)]
        let registration = keyd_core::platform::register_test_broker(&endpoint).unwrap();
        let requests: Requests = Arc::new(Mutex::new(Vec::new()));
        let log = requests.clone();
        // One thread per connection, as oculus-keyd serves them: a client
        // keeps its connection open between requests. The handler runs one
        // request at a time.
        let handler = Arc::new(Mutex::new(handler));
        std::thread::spawn(move || {
            while let Ok(conn) = listener.accept() {
                let (handler, log) = (handler.clone(), log.clone());
                std::thread::spawn(move || {
                    let mut stream = std::io::BufReader::new(conn);
                    while let Ok(Some(line)) = framing::read_line(&mut stream, framing::MAX_LINE) {
                        let (header, len) = framing::parse_header(&line).unwrap();
                        let body = framing::read_body(&mut stream, len).unwrap();
                        let (reply, out) = {
                            let handler = hold(&handler);
                            let answer = handler(&header, &body);
                            hold(&log).push((header.clone(), body));
                            answer
                        };
                        // A streamed reply is its header, then the body until
                        // the connection closes, as oculus-keyd sends it.
                        if header.get("stream") == Some(&Value::Bool(true)) {
                            framing::write_frame(stream.get_mut(), &reply, b"").ok();
                            stream.get_mut().write_all(&out).ok();
                            break;
                        }
                        framing::write_frame(stream.get_mut(), &reply, &out).ok();
                    }
                });
            }
        });
        Self {
            requests,
            #[cfg(windows)]
            _registration: registration,
        }
    }

    /// Like [`FakeKeyd::start`], but serves each connection on its own thread
    /// so concurrent callers can overlap inside `handler`.
    pub fn start_concurrent<H>(dir: &Path, handler: H) -> Self
    where
        H: Fn(&Value, &[u8]) -> (Value, Vec<u8>) + Send + Sync + 'static,
    {
        use keyd_core::framing;

        crate::library::paths::ensure_state_dir(dir).unwrap();
        let endpoint = crate::library::paths::keyd_socket_path(dir);
        let listener = keyd_core::platform::Listener::bind(&endpoint).unwrap();
        #[cfg(windows)]
        let registration = keyd_core::platform::register_test_broker(&endpoint).unwrap();
        let requests: Requests = Arc::new(Mutex::new(Vec::new()));
        let log = requests.clone();
        let handler = Arc::new(handler);
        std::thread::spawn(move || {
            while let Ok(conn) = listener.accept() {
                let log = Arc::clone(&log);
                let handler = Arc::clone(&handler);
                std::thread::spawn(move || {
                    let mut stream = std::io::BufReader::new(conn);
                    while let Ok(Some(line)) = framing::read_line(&mut stream, framing::MAX_LINE) {
                        let (header, len) = framing::parse_header(&line).unwrap();
                        let body = framing::read_body(&mut stream, len).unwrap();
                        let (reply, out) = handler(&header, &body);
                        let streamed = header.get("stream") == Some(&Value::Bool(true));
                        hold(&log).push((header, body));
                        if streamed {
                            framing::write_frame(stream.get_mut(), &reply, b"").ok();
                            stream.get_mut().write_all(&out).ok();
                            break;
                        }
                        framing::write_frame(stream.get_mut(), &reply, &out).ok();
                    }
                });
            }
        });
        Self {
            requests,
            #[cfg(windows)]
            _registration: registration,
        }
    }

    /// Every request so far, in order: header, then body.
    pub fn requests(&self) -> Vec<(Value, Vec<u8>)> {
        hold(&self.requests).clone()
    }

    /// The ops requested so far, in order.
    pub fn ops(&self) -> Vec<String> {
        self.requests()
            .iter()
            .map(|(h, _)| h["op"].as_str().unwrap_or("").to_string())
            .collect()
    }
}
