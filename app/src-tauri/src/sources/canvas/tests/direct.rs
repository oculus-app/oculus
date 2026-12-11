use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use url::Url;

use crate::sources::canvas::transport::{direct, direct_stream, FileHosts};
use crate::sources::canvas::Canvas;
use crate::test_support::Scratch;

/// Minimal loopback HTTP/1.1 server that counts accepted TCP connections,
/// serves each on its own thread, optionally closes the socket after each
/// reply, and logs each request's `Cookie` header.
struct CountingServer {
    origin: String,
    accepted: Arc<AtomicUsize>,
    cookies: Arc<Mutex<Vec<Option<String>>>>,
    stop: Arc<AtomicBool>,
    handle: Option<std::thread::JoinHandle<()>>,
}

impl CountingServer {
    fn start(extra_headers: &'static str, body: &'static [u8], close_after_reply: bool) -> Self {
        Self::start_on("127.0.0.1", extra_headers, body, close_after_reply)
    }

    /// `host` names the server in its origin; it always listens on 127.0.0.1.
    fn start_on(
        host: &str,
        extra_headers: &'static str,
        body: &'static [u8],
        close_after_reply: bool,
    ) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        listener.set_nonblocking(true).unwrap();
        let origin = format!("http://{host}:{}", addr.port());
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
                    let cookies = Arc::clone(&cookies);
                    std::thread::spawn(move || {
                        serve_connection(stream, extra_headers, body, close_after_reply, &cookies)
                    });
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

fn serve_connection(
    stream: std::net::TcpStream,
    extra_headers: &str,
    body: &[u8],
    close_after_reply: bool,
    cookies: &Mutex<Vec<Option<String>>>,
) {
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

impl Drop for CountingServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

/// A `Canvas` for a scratch library whose Canvas is not on loopback, so every
/// loopback URL is a file host.
fn canvas(dir: &Scratch) -> Canvas {
    crate::sources::institution::save(dir, &crate::sources::institution::unimelb()).unwrap();
    Canvas::open(dir)
}

#[test]
fn a_file_host_gets_back_only_its_own_cookie_and_only_within_one_canvas() {
    let a = CountingServer::start("Set-Cookie: cdn_id=secret; Path=/\r\n", b"payload", false);
    let b = CountingServer::start_on("localhost", "", b"payload", false);
    let dir = Scratch::new("canvas-file-host-cookies");
    let one = canvas(&dir);

    for url in [a.url("/a.pdf"), a.url("/b.pdf"), b.url("/c.pdf")] {
        let res = one.get(url.as_str()).unwrap();
        assert_eq!(res.body, b"payload");
    }
    let mut streamed = direct_stream(&one.file_hosts, &b.url("/d.pdf")).unwrap();
    std::io::copy(&mut streamed.body, &mut std::io::sink()).unwrap();

    let two = canvas(&dir);
    assert_eq!(two.get(a.url("/a.pdf").as_str()).unwrap().body, b"payload");

    assert_eq!(
        a.cookies(),
        vec![None, Some("cdn_id=secret".to_string()), None],
        "replayed to the host that set it, and a second Canvas starts empty"
    );
    assert_eq!(b.cookies(), vec![None, None], "never sent to another host");
}

#[test]
fn a_parent_domain_cookie_stays_with_the_origin_that_set_it() {
    let hosts = FileHosts::new();
    let source = Url::parse("https://files.example.com/").unwrap();
    let sibling = Url::parse("https://media.example.com/").unwrap();
    for streaming in [false, true] {
        let agent = hosts.agent(&source, streaming);
        let same = hosts.agent(&source, streaming);
        let other = hosts.agent(&sibling, streaming);
        assert!(std::ptr::eq(&*agent.cookie_store(), &*same.cookie_store()));
        assert!(!std::ptr::eq(
            &*agent.cookie_store(),
            &*other.cookie_store()
        ));
    }
}

#[test]
fn fifty_file_host_requests_from_twelve_threads_share_at_most_twelve_connections() {
    let server = CountingServer::start("", b"bytes", false);
    let dir = Scratch::new("canvas-file-host-pool");
    let canvas = canvas(&dir);
    let next = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        for _ in 0..12 {
            scope.spawn(|| {
                while next.fetch_add(1, Ordering::SeqCst) < 50 {
                    let res = canvas.get(server.url("/f.pdf").as_str()).unwrap();
                    assert_eq!(res.body, b"bytes");
                }
            });
        }
    });
    assert_eq!(server.cookies().len(), 50);
    assert!(server.accepted() <= 12, "{} connections", server.accepted());
}

#[test]
fn direct_and_direct_stream_survive_a_server_that_closes_each_connection() {
    // No `Connection: close` header: the server drops the socket right after
    // sending the body, so any pooled connection is dead on the next request.
    let server = CountingServer::start("", b"ok", true);
    let url = server.url("/chunk");
    let hosts = FileHosts::new();

    for _ in 0..3 {
        let hop = direct(&hosts, &url).unwrap();
        assert_eq!(hop.status, 200);
        assert_eq!(hop.body, b"ok");
    }
    for _ in 0..3 {
        let mut streamed = direct_stream(&hosts, &url).unwrap();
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
    let hosts = FileHosts::new();
    let n = 100;

    let started = Instant::now();
    for _ in 0..n {
        let hop = direct(&hosts, &url).unwrap();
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
