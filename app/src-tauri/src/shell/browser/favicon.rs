//! WebKit has no public favicon API, so icons are fetched over HTTP by host:
//! `/favicon.ico` first, then the `<link rel=icon>` of the origin's root
//! page. A page picks the host, so every hop — the first request and each
//! redirect, checked here before it is sent — must reach a public address
//! (`runtime::public_ip`), with no credentials and no cookies. The tab's own
//! URL is never fetched: its path or query can carry a token.

use std::io::Read;
use std::time::{Duration, Instant};

use crate::runtime::public_ip::resolve_public;

use base64::Engine as _;
use serde::Serialize;
use tauri::{AppHandle, Emitter, EventTarget};

#[cfg(not(target_os = "windows"))]
use super::PAGE_USER_AGENT;
use super::{with_state, MAIN};

/// On its own event so kilobytes of icon don't ride every snapshot.
#[derive(Clone, Serialize)]
struct FaviconFound {
    host: String,
    /// A `data:` URL.
    icon: String,
}

const FAVICON_MAX: usize = 256 * 1024;
/// Enough of a document to hold its `<head>`.
const FAVICON_HTML_MAX: u64 = 512 * 1024;

const TIMEOUT: Duration = Duration::from_secs(8);
const MAX_REDIRECTS: usize = 5;

/// A URL the fetch may send to: `http(s)` with a host and no credentials.
/// Where its name resolves is [`resolve_public`]'s to check.
fn allowed(url: &url::Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(|h| !h.is_empty())
}

/// A fresh agent per hop: the workspace turns on ureq's cookie store, and a
/// redirect must not carry what the last hop set.
fn favicon_agent(remaining: Duration, resolve: Resolve) -> ureq::Agent {
    let builder = ureq::AgentBuilder::new()
        .try_proxy_from_env(false)
        .resolver(resolve)
        .timeout_connect(remaining)
        .timeout(remaining)
        .redirects(0);
    #[cfg(not(target_os = "windows"))]
    let builder = builder.user_agent(PAGE_USER_AGENT);
    builder.build()
}

type Resolve = fn(&str) -> std::io::Result<Vec<std::net::SocketAddr>>;

/// GET `url`, following up to [`MAX_REDIRECTS`] redirects that pass
/// [`allowed`], and read at most `limit` bytes of a 2xx body.
fn get(url: &str, limit: u64) -> Option<(Option<String>, Vec<u8>)> {
    get_via(url, limit, resolve_public)
}

fn get_via(url: &str, limit: u64, resolve: Resolve) -> Option<(Option<String>, Vec<u8>)> {
    let mut url = url::Url::parse(url).ok().filter(allowed)?;
    let deadline = Instant::now() + TIMEOUT;
    for _ in 0..=MAX_REDIRECTS {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return None;
        }
        let response = favicon_agent(remaining, resolve)
            .get(url.as_str())
            .call()
            .ok()?;
        if matches!(response.status(), 301 | 302 | 303 | 307 | 308) {
            url = response
                .header("Location")
                .and_then(|location| url.join(location).ok())
                .filter(allowed)?;
            continue;
        }
        if !(200..300).contains(&response.status()) {
            return None;
        }
        let content_type = response.header("content-type").map(str::to_lowercase);
        let mut body = Vec::new();
        response
            .into_reader()
            .take(limit)
            .read_to_end(&mut body)
            .ok()?;
        return Some((content_type, body));
    }
    None
}

pub(super) fn ensure_favicon(app: &AppHandle, url: &url::Url) {
    let Some(host) = url.host_str().map(str::to_owned) else {
        return;
    };
    let first = with_state(app, |s| s.favicons_tried.insert(host.clone()));
    if !first {
        return;
    }
    let origin = url.origin().ascii_serialization();
    let app = app.clone();
    std::thread::spawn(move || {
        let Some((mime, bytes)) = favicon_for(&origin) else {
            return;
        };
        let icon = format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(&bytes)
        );
        app.emit_to(
            EventTarget::webview(MAIN),
            "browser-favicon",
            FaviconFound { host, icon },
        )
        .ok();
    });
}

/// `origin` is `scheme://host[:port]`, never a page's own URL.
fn favicon_for(origin: &str) -> Option<(String, Vec<u8>)> {
    if let Some(found) = fetch_icon(&format!("{origin}/favicon.ico")) {
        return Some(found);
    }
    let root = format!("{origin}/");
    let (_, body) = get(&root, FAVICON_HTML_MAX)?;
    let href = declared_icon(&String::from_utf8_lossy(&body))?;
    let resolved = url::Url::parse(&root).ok()?.join(&href).ok()?;
    fetch_icon(resolved.as_str())
}

fn fetch_icon(url: &str) -> Option<(String, Vec<u8>)> {
    let (content_type, bytes) = get(url, FAVICON_MAX as u64 + 1)?;
    if bytes.is_empty() || bytes.len() > FAVICON_MAX {
        return None;
    }
    let mime = sniff_image(content_type.as_deref().unwrap_or(""), &bytes)?;
    Some((mime, bytes))
}

/// Magic numbers before the header: many servers answer `/favicon.ico` with
/// an HTML 404 page under a 200.
fn sniff_image(content_type: &str, bytes: &[u8]) -> Option<String> {
    if bytes.starts_with(b"\x89PNG") {
        return Some("image/png".into());
    }
    if bytes.starts_with(b"GIF8") {
        return Some("image/gif".into());
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg".into());
    }
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        return Some("image/webp".into());
    }
    if bytes.starts_with(&[0x00, 0x00, 0x01, 0x00]) {
        return Some("image/x-icon".into());
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(512)]).to_lowercase();
    if head.contains("<svg") {
        return Some("image/svg+xml".into());
    }
    if head.contains("<html") || head.contains("<!doctype html") {
        return None;
    }
    content_type
        .starts_with("image/")
        .then(|| {
            content_type
                .split(';')
                .next()
                .unwrap_or_default()
                .trim()
                .to_string()
        })
        .filter(|mime| !mime.is_empty())
}

/// The largest icon a document declares. `rel~="icon"` is a whole-word match,
/// so `apple-touch-icon` is skipped.
fn declared_icon(html: &str) -> Option<String> {
    let document = scraper::Html::parse_document(html);
    let selector = scraper::Selector::parse(r#"link[rel~="icon"]"#).ok()?;
    let mut best: Option<(u32, String)> = None;
    for link in document.select(&selector) {
        let Some(href) = link.value().attr("href").map(str::trim) else {
            continue;
        };
        if href.is_empty() {
            continue;
        }
        // "any" is what an SVG declares.
        let size = match link.value().attr("sizes").map(str::to_lowercase) {
            Some(s) if s.contains("any") => u32::MAX,
            Some(s) => s
                .split_whitespace()
                .filter_map(|pair| pair.split(['x', 'X']).next()?.parse::<u32>().ok())
                .max()
                .unwrap_or(0),
            None => 0,
        };
        if best.as_ref().is_none_or(|(seen, _)| size > *seen) {
            best = Some((size, href.to_string()));
        }
    }
    best.map(|(_, href)| href)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hop_needs_http_a_host_and_no_credentials() {
        for refused in [
            "file:///etc/passwd",
            "ftp://example.com/favicon.ico",
            "https://user:secret@example.com/favicon.ico",
            "data:image/png;base64,AAAA",
        ] {
            assert!(!allowed(&url::Url::parse(refused).unwrap()), "{refused}");
        }
        assert!(allowed(
            &url::Url::parse("https://example.com/favicon.ico").unwrap()
        ));
        assert!(allowed(&url::Url::parse("http://example.com/").unwrap()));
    }

    use std::io::Write;
    use std::net::{SocketAddr, TcpListener};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    /// A loopback server answering every request with `reply`, counting them.
    fn server(reply: String) -> (u16, Arc<AtomicUsize>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let hits = Arc::new(AtomicUsize::new(0));
        let seen = hits.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { return };
                seen.fetch_add(1, Ordering::SeqCst);
                let mut buf = [0u8; 2048];
                let _ = std::io::Read::read(&mut stream, &mut buf);
                let _ = stream.write_all(reply.as_bytes());
            }
        });
        (port, hits)
    }

    /// `public.test` stands in for a public host (it reaches loopback here);
    /// every other name goes through the real check.
    fn public_test(netloc: &str) -> std::io::Result<Vec<SocketAddr>> {
        match netloc.strip_prefix("public.test:") {
            Some(port) => Ok(vec![SocketAddr::from((
                [127, 0, 0, 1],
                port.parse().unwrap(),
            ))]),
            None => resolve_public(netloc),
        }
    }

    const PNG: &str = "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\n\u{89}PN";

    #[test]
    fn a_private_address_is_never_fetched() {
        let (port, hits) = server(PNG.into());
        for url in [
            format!("http://127.0.0.1:{port}/favicon.ico"),
            format!("http://localhost:{port}/favicon.ico"),
            format!("http://[::1]:{port}/favicon.ico"),
        ] {
            assert!(fetch_icon(&url).is_none(), "{url}");
        }
        assert!(favicon_for(&format!("http://127.0.0.1:{port}")).is_none());
        assert_eq!(hits.load(Ordering::SeqCst), 0);
        // The stand-in really serves, so the refusals above are the resolver's.
        let found = get_via(
            &format!("http://public.test:{port}/favicon.ico"),
            16,
            public_test,
        );
        assert_eq!(
            found.map(|(_, body)| body),
            Some("\u{89}PN".as_bytes().to_vec())
        );
    }

    #[test]
    fn a_redirect_to_a_private_address_is_never_followed() {
        let (private, private_hits) = server(PNG.into());
        for target in [
            format!("http://127.0.0.1:{private}/x.png"),
            format!("http://localhost:{private}/x.png"),
            "file:///etc/passwd".to_string(),
        ] {
            let (public, public_hits) = server(format!(
                "HTTP/1.1 302 Found\r\nLocation: {target}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            ));
            let got = get_via(
                &format!("http://public.test:{public}/favicon.ico"),
                16,
                public_test,
            );
            assert!(got.is_none(), "{target}");
            assert_eq!(public_hits.load(Ordering::SeqCst), 1, "{target}");
        }
        assert_eq!(private_hits.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn the_icon_is_the_largest_one_the_root_page_declares() {
        let html = r#"<head><link rel="icon" href="/a.png" sizes="16x16"><link rel="apple-touch-icon" href="/t.png" sizes="180x180"><link rel="icon" href="/b.png" sizes="32x32"></head>"#;
        assert_eq!(declared_icon(html).as_deref(), Some("/b.png"));
    }
}
