//! Offline site lookup tests with scripted requests and a scratch cache.

use std::cell::Cell;
use std::fs;
use std::sync::{Arc, Mutex};

use super::*;
use crate::test_support::Scratch;

const DAY: u64 = 24 * 60 * 60;
const ICO: &[u8] = &[0, 0, 1, 0];
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";
const ICON: &str = "data:image/x-icon;base64,AAABAA==";

#[test]
fn site_of_keeps_registrable_labels() {
    for (host, site) in [
        ("mcp.linear.app", "linear.app"),
        ("mcp.example.co.uk", "example.co.uk"),
        ("sub.example.org.au", "example.org.au"),
        ("stripe.com", "stripe.com"),
        ("example.co.uk", "example.co.uk"),
        ("co.uk", "co.uk"),
        ("sub.example.alpha.uk", "alpha.uk"),
    ] {
        assert_eq!(site_of(host), site, "{host}");
    }
}

#[test]
fn only_plain_dns_names_are_accepted() {
    for host in [
        "127.0.0.1",
        "0x7f.1",
        "::1",
        "[::1]",
        "localhost",
        "intranet",
        "host.local",
        "host.internal",
        "host.localhost",
        "host.lan",
        "host.home.arpa",
        "home.arpa",
        "example.com:443",
        "example.com/",
        "user@example.com",
        "ex ample.com",
        "ex_ample.com",
        "example..com",
        "-example.com",
        "example-.com",
        "example.com.",
    ] {
        assert!(!dns_name(host), "{host}");
    }
    assert!(dns_name("MCP.Example.com"));
    assert!(dns_name("xn--bcher-kva.example"));
}

fn link(html: &str) -> Option<image::Link> {
    image::choose(
        &Url::parse("https://www.example.com/main/").unwrap(),
        html.as_bytes(),
    )
}

fn remote(url: &str) -> Option<image::Link> {
    Some(image::Link::Remote(Url::parse(url).unwrap()))
}

#[test]
fn svg_beats_png_and_uses_the_final_page_url() {
    assert_eq!(
        link(
            r#"
          <link rel="icon" sizes="32x32" href="/32.png">
          <link rel="shortcut ICON" href="assets/logo.SVG?v=1">
          <link rel="icon" type="image/svg+xml" href="/second">
        "#
        ),
        remote("https://www.example.com/main/assets/logo.SVG?v=1")
    );
    assert_eq!(
        link(
            r#"<link rel="icon" type="image/svg+xml" href="/vector"><link rel="icon" href="/first.ico">"#
        ),
        remote("https://www.example.com/vector")
    );
}

#[test]
fn the_smallest_eligible_png_includes_apple_touch_icons() {
    assert_eq!(
        link(
            r#"
          <link rel="icon" sizes="16x16" href="/16.png">
          <link rel="icon" sizes="64x64" href="/64.png">
          <link rel="apple-touch-icon" sizes="16x16 32x32" href="/32.png">
          <link rel="icon" sizes="48x48" href="/48.png">
        "#
        ),
        remote("https://www.example.com/32.png")
    );
}

#[test]
fn unavailable_schemes_are_skipped_and_http_links_use_https() {
    assert_eq!(
        link(
            r#"
          <link rel="shortcut" href="/ignored.svg">
          <link rel="icon" type="image/svg+xml" href="javascript:void(0)">
          <link rel="icon" type="image/svg+xml" href="data:text/html,wrong">
          <link rel="icon" href="http://static.example.net/icon.ico">
          <link rel="icon" href="/later.ico">
        "#
        ),
        remote("https://static.example.net/icon.ico")
    );
}

#[test]
fn inline_images_keep_their_encoding_and_respect_the_decoded_size_cap() {
    let href = "data:image/svg+xml,%3Csvg%2F%3E";
    assert_eq!(
        link(&format!(r#"<link rel="icon" href="{href}">"#)),
        Some(image::Link::Inline(href.into()))
    );
    let prefix = r#"<link rel="icon" href="data:image/png;base64,"#;
    let closing = r#"">"#;
    use base64::{engine::general_purpose::STANDARD, Engine};
    let full = STANDARD.encode(vec![0; ICON_BYTES as usize]);
    assert!(link(&format!("{prefix}{full}{closing}")).is_some());
    let too_large = STANDARD.encode(vec![0; ICON_BYTES as usize + 1]);
    assert_eq!(link(&format!("{prefix}{too_large}{closing}")), None);
}

#[test]
fn downloaded_icons_are_sniffed_and_capped() {
    for (bytes, mime) in [
        (PNG, "image/png"),
        (&b"\xff\xd8\xff\xe0"[..], "image/jpeg"),
        (&b"GIF89a"[..], "image/gif"),
        (&b"GIF87a"[..], "image/gif"),
        (&b"RIFF\x04\x00\x00\x00WEBP"[..], "image/webp"),
        (ICO, "image/x-icon"),
        (
            &b"<?xml version=\"1.0\"?>\n<!-- logo -->\n<svg/>"[..],
            "image/svg+xml",
        ),
    ] {
        assert!(image::encode(bytes)
            .unwrap()
            .starts_with(&format!("data:{mime};base64,")));
    }
    for html in [
        &b"<!doctype html><html><body>Not found</body></html>"[..],
        &b"<html><svg/></html>"[..],
        &b"<svg-looking-tag>"[..],
    ] {
        assert!(image::encode(html).is_none());
    }
    let mut oversized = PNG.to_vec();
    oversized.resize(ICON_BYTES as usize + 1, 0);
    assert!(image::encode(&oversized).is_none());
}

fn response(url: &Url, bytes: &[u8]) -> Response {
    Response {
        url: url.clone(),
        body: bytes.to_vec(),
    }
}

struct Cache {
    _scratch: Scratch,
    path: PathBuf,
    time: Cell<u64>,
}

impl Cache {
    fn new() -> Self {
        let scratch = Scratch::new("extras-site-icon-cache");
        Self {
            path: scratch.join("site-icons/example.com.json"),
            _scratch: scratch,
            time: Cell::new(1_000),
        }
    }

    fn lookup(&self, fetch: &impl Get) -> Option<String> {
        cache::lookup(&self.path, "example.com", &[], fetch, &|| self.time.get())
    }

    fn advance(&self, seconds: u64) {
        self.time.set(self.time.get() + seconds);
    }

    fn json(&self) -> serde_json::Value {
        serde_json::from_slice(&fs::read(&self.path).unwrap()).unwrap()
    }
}

fn no_request(_: &Url, _: u64) -> Result<Option<Response>, ()> {
    panic!("a cache hit needs no request")
}

fn ico(url: &Url, _: u64) -> Result<Option<Response>, ()> {
    Ok((url.path() == "/favicon.ico").then(|| response(url, ICO)))
}

#[test]
fn a_hit_lasts_thirty_days_and_then_refetches() {
    let cache = Cache::new();
    assert_eq!(cache.lookup(&ico).as_deref(), Some(ICON));
    assert_eq!(
        cache.json(),
        serde_json::json!({"fetchedAt": 1000, "icon": ICON})
    );
    cache.advance(30 * DAY - 1);
    assert_eq!(cache.lookup(&no_request).as_deref(), Some(ICON));
    cache.advance(1);
    assert_eq!(cache.lookup(&ico).as_deref(), Some(ICON));
    assert_eq!(cache.json()["fetchedAt"], 1000 + 30 * DAY);
}

#[test]
fn a_reachable_miss_lasts_seven_days() {
    let cache = Cache::new();
    assert!(cache.lookup(&|_: &Url, _| Ok(None)).is_none());
    assert_eq!(
        cache.json(),
        serde_json::json!({"fetchedAt": 1000, "icon": null})
    );
    cache.advance(7 * DAY - 1);
    assert!(cache.lookup(&no_request).is_none());
    cache.advance(1);
    assert_eq!(cache.lookup(&ico).as_deref(), Some(ICON));
}

#[test]
fn an_unreachable_site_is_not_cached() {
    let cache = Cache::new();
    assert!(cache.lookup(&|_: &Url, _| Err(())).is_none());
    assert!(!cache.path.exists());
    assert_eq!(cache.lookup(&ico).as_deref(), Some(ICON));
}

#[test]
fn corrupt_cache_records_are_ignored() {
    let cache = Cache::new();
    fs::create_dir_all(cache.path.parent().unwrap()).unwrap();
    for json in ["not json", r#"{"fetchedAt": 1000}"#] {
        fs::write(&cache.path, json).unwrap();
        assert_eq!(cache.lookup(&ico).as_deref(), Some(ICON));
    }
}

#[test]
fn fallback_tries_the_site_page_and_ico_before_the_host() {
    let cache = Cache::new();
    let calls = Mutex::new(Vec::new());
    let fetch = |url: &Url, limit| {
        calls
            .lock()
            .unwrap()
            .push((url.as_str().to_string(), limit));
        Ok(match (url.host_str().unwrap(), url.path()) {
            ("example.com", "/") => Some(response(url, b"<html>nothing</html>")),
            ("example.com", "/favicon.ico") => Some(response(url, b"<html>not an icon</html>")),
            ("mcp.example.com", "/") => Some(Response {
                url: Url::parse("https://www.example.com/redirected/").unwrap(),
                body: br#"<link rel="icon" href="logo.png">"#.to_vec(),
            }),
            ("www.example.com", "/redirected/logo.png") => Some(response(url, PNG)),
            _ => panic!("unexpected request {url}"),
        })
    };
    let icon = cache::lookup(
        &cache.path,
        "example.com",
        &["mcp.example.com".into()],
        &fetch,
        &|| cache.time.get(),
    )
    .unwrap();
    assert!(icon.starts_with("data:image/png;base64,"));
    assert_eq!(
        calls.into_inner().unwrap(),
        [
            ("https://example.com/".into(), PAGE_BYTES),
            ("https://example.com/favicon.ico".into(), ICON_BYTES + 1),
            ("https://mcp.example.com/".into(), PAGE_BYTES),
            (
                "https://www.example.com/redirected/logo.png".into(),
                ICON_BYTES + 1
            ),
        ]
    );
}

#[tokio::test]
async fn a_site_fetch_is_shared_and_the_answer_keeps_original_keys() {
    let root = Scratch::new("extras-site-icon-batch");
    let hits = Arc::new(Mutex::new(Vec::new()));
    let hosts = vec![
        "MCP.Example.com".into(),
        "mcp.example.com".into(),
        "other.example.com".into(),
        "example.com:443".into(),
    ];
    let rows = lookup(
        hosts.clone(),
        root.to_path_buf(),
        {
            let hits = Arc::clone(&hits);
            move |url: &Url, limit| {
                hits.lock().unwrap().push(url.as_str().to_string());
                ico(url, limit)
            }
        },
        || 1000,
    )
    .await;
    assert_eq!(
        serde_json::to_value(&rows).unwrap(),
        serde_json::json!({
            "MCP.Example.com": ICON,
            "mcp.example.com": ICON,
            "other.example.com": ICON,
            "example.com:443": null
        })
    );
    assert_eq!(
        *hits.lock().unwrap(),
        ["https://example.com/", "https://example.com/favicon.ico"]
    );
    assert_eq!(
        lookup(hosts, root.to_path_buf(), no_request, || 1000).await,
        rows
    );
}

#[tokio::test]
async fn only_forty_distinct_hosts_are_fetched() {
    let root = Scratch::new("extras-site-icon-cap");
    let hits = Arc::new(Mutex::new(Vec::new()));
    let mut hosts: Vec<_> = (0..42).map(|n| format!("site{n}.example")).collect();
    hosts.insert(1, "SITE0.example".into());
    let rows = lookup(
        hosts,
        root.to_path_buf(),
        {
            let hits = Arc::clone(&hits);
            move |url: &Url, _| {
                hits.lock()
                    .unwrap()
                    .push(url.host_str().unwrap().to_string());
                Ok(Some(response(
                    url,
                    br#"<link rel="icon" href="data:image/svg+xml,%3Csvg/%3E">"#,
                )))
            }
        },
        || 1000,
    )
    .await;
    assert_eq!(rows.len(), 43);
    assert_eq!(rows.values().filter(|icon| icon.is_some()).count(), 41);
    assert!(rows["site40.example"].is_none());
    assert!(rows["site41.example"].is_none());
    assert_eq!(hits.lock().unwrap().len(), 40);
}
