use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use url::Url;

use crate::sources::canvas::transport::{direct, direct_stream};

/// Minimal loopback HTTP/1.1 server that counts accepted TCP connections,
/// optionally closes the socket after each reply, and logs incoming headers.
struct CountingServer {
    origin: String,
    accepted: Arc<AtomicUsize>,
    cookies: Arc<Mutex<Vec<Option<String>>>>,
    stop: Arc<AtomicBool>,
    handle: Option<std::thread::JoinHandle<()>>,
}

impl CountingServer {
    fn start(extra_headers: &'static str, body: &'static [u8], close_after_reply: bool) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        listener.set_nonblocking(true).unwrap();
        let origin = format!("http://127.0.0.1:{}", addr.port());
        let accepted = Arc::new(AtomicUsize::new(0));
        let cookies = Arc::new(Mutex::new(Vec::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let handle = {
            let accepted = Arc::clone(&accepted);
            let cookies = Arc::clone(&cookies);
            let stop = Arc::clone(&stop);
            std::thread::spawn(move || {
                while !stop.load(Ordering::SeqCst) {
                    let stream = match listener.accept() {
                        Ok((stream, _)) => stream,
                        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(1));
                            continue;
                        }
                        Err(_) => break,
                    };
                    accepted.fetch_add(1, Ordering::SeqCst);
                    let _ = stream.set_nonblocking(false);
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                    let mut writer = stream.try_clone().unwrap();
                    let mut reader = BufReader::new(stream);
                    loop {
                        let mut line = String::new();
                        match reader.read_line(&mut line) {
                            Ok(0) | Err(_) => break,
                            Ok(_) => {}
                        }
                        let mut cookie = None;
                        loop {
                            line.clear();
                            match reader.read_line(&mut line) {
                                Ok(0) | Err(_) => break,
                                Ok(_) => {
                                    let trimmed = line.trim_end_matches(['\r', '\n']);
                                    if trimmed.is_empty() {
                                        break;
                                    }
                                    if let Some((name, val)) = trimmed.split_once(':') {
                                        if name.eq_ignore_ascii_case("cookie") {
                                            cookie = Some(val.trim().to_string());
                                        }
                                    }
                                }
                            }
                        }
                        cookies.lock().unwrap().push(cookie);
                        let reply = format!(
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n{extra_headers}\r\n",
                            body.len()
                        );
                        if writer.write_all(reply.as_bytes()).is_err()
                            || writer.write_all(body).is_err()
                            || writer.flush().is_err()
                        {
                            break;
                        }
                        if close_after_reply {
                            break;
                        }
                    }
                }
            })
        };
        Self {
            origin,
            accepted,
            cookies,
            stop,
            handle: Some(handle),
        }
    }

    fn url(&self, path: &str) -> Url {
        Url::parse(&format!("{}{path}", self.origin)).unwrap()
    }

    fn accepted(&self) -> usize {
        self.accepted.load(Ordering::SeqCst)
    }

    fn cookies(&self) -> Vec<Option<String>> {
        self.cookies.lock().unwrap().clone()
    }
}

impl Drop for CountingServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

#[test]
fn a_direct_host_set_cookie_is_not_replayed() {
    let server = CountingServer::start("Set-Cookie: cdn_id=secret; Path=/\r\n", b"payload", false);
    let url = server.url("/file.pdf");

    let first = direct(&url).unwrap();
    assert_eq!(first.body, b"payload");
    let second = direct(&url).unwrap();
    assert_eq!(second.body, b"payload");

    let mut streamed = direct_stream(&url).unwrap();
    let mut buf = Vec::new();
    streamed.body.read_to_end(&mut buf).unwrap();
    assert_eq!(buf, b"payload");

    let mut streamed2 = direct_stream(&url).unwrap();
    buf.clear();
    streamed2.body.read_to_end(&mut buf).unwrap();
    assert_eq!(buf, b"payload");

    assert_eq!(server.cookies(), vec![None, None, None, None]);
}

#[test]
fn direct_and_direct_stream_survive_a_server_that_closes_each_connection() {
    // No `Connection: close` header: the server drops the socket right after
    // sending the body, so any pooled connection is dead on the next request.
    let server = CountingServer::start("", b"ok", true);
    let url = server.url("/chunk");

    for _ in 0..3 {
        let hop = direct(&url).unwrap();
        assert_eq!(hop.status, 200);
        assert_eq!(hop.body, b"ok");
    }
    for _ in 0..3 {
        let mut streamed = direct_stream(&url).unwrap();
        assert_eq!(streamed.status, 200);
        let mut body = Vec::new();
        streamed.body.read_to_end(&mut body).unwrap();
        assert_eq!(body, b"ok");
    }
    assert_eq!(server.accepted(), 6);
}

#[test]
#[ignore]
fn direct_overhead_per_request() {
    let server = CountingServer::start("", b"small body", false);
    let url = server.url("/item");
    let n = 100;

    let started = Instant::now();
    for _ in 0..n {
        let hop = direct(&url).unwrap();
        assert_eq!(hop.status, 200);
        assert_eq!(hop.body, b"small body");
    }
    let elapsed = started.elapsed();
    let total_ms = elapsed.as_secs_f64() * 1000.0;
    let mean_ms = total_ms / n as f64;
    let accepted = server.accepted();
    println!(
        "direct_overhead_per_request: {n} requests in {total_ms:.2} ms (mean {mean_ms:.3} ms/req, accepted={accepted})"
    );
}
