//! Event structs, header filtering, and URL ticket redaction for sync traces.

use std::collections::BTreeMap;
use std::time::Duration;

use serde::Serialize;

/// Response headers retained in `req` events; all others are dropped.
const KEEP_HEADERS: &[&str] = &[
    "content-type",
    "content-length",
    "link",
    "location",
    "retry-after",
    "x-request-cost",
    "x-rate-limit-remaining",
    "x-runtime",
    "etag",
    "last-modified",
    "content-disposition",
];

#[derive(Serialize)]
pub(super) struct StartEvent<'a> {
    pub kind: &'static str,
    pub wall: &'a str,
    pub version: u32,
    pub record: bool,
}

#[derive(Serialize)]
pub(super) struct EndEvent {
    pub kind: &'static str,
    pub t: f64,
}

#[derive(Serialize)]
pub(super) struct ReqEvent<'a> {
    pub kind: &'static str,
    pub t: f64,
    pub route: &'a str,
    pub method: &'a str,
    pub url: String,
    pub status: Option<u16>,
    pub ttfb_ms: Option<f64>,
    pub total_ms: f64,
    pub bytes: u64,
    pub attempt: u32,
    pub headers: BTreeMap<String, String>,
    pub body: Option<String>,
    pub error: Option<String>,
    pub thread: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub req_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub req_body: Option<String>,
}

#[derive(Serialize)]
pub(super) struct SpanEvent<'a> {
    pub kind: &'static str,
    pub t: f64,
    pub dur_ms: f64,
    pub name: &'a str,
    pub course: &'a str,
    pub label: &'a str,
    pub thread: String,
}

/// Milliseconds with microsecond resolution so fast spans do not truncate to zero.
pub fn ms(d: Duration) -> f64 {
    (d.as_micros() as f64) / 1000.0
}

pub fn thread_id() -> String {
    format!("{:?}", std::thread::current().id())
}

/// Keep only the allowlisted response headers, lowercased; redact tickets in `location`.
pub fn filter_headers(headers: &[(String, String)]) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for (k, v) in headers {
        let lower = k.to_ascii_lowercase();
        if !KEEP_HEADERS.contains(&lower.as_str()) {
            continue;
        }
        let val = if lower == "location" {
            sanitize_url(v)
        } else {
            v.clone()
        };
        out.entry(lower)
            .and_modify(|existing: &mut String| {
                existing.push_str(", ");
                existing.push_str(&val);
            })
            .or_insert(val);
    }
    out
}

/// Replace any workspace/socket ticket carried in a URL path or query with `<ticket>`.
pub fn sanitize_url(raw: &str) -> String {
    let Ok(mut parsed) = url::Url::parse(raw) else {
        return raw.to_string();
    };
    let mut changed = false;

    let is_sahara = parsed
        .host_str()
        .is_some_and(|h| h.to_ascii_lowercase().starts_with("sahara."));
    if let Some(rest) = parsed.path().strip_prefix("/download/") {
        if !rest.is_empty()
            && !rest.contains('/')
            && (is_sahara || !rest.chars().all(|c| c.is_ascii_digit()))
        {
            parsed.set_path("/download/<ticket>");
            changed = true;
        }
    }

    if let Some(query) = parsed.query() {
        let pairs: Vec<(String, String)> = parsed
            .query_pairs()
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();
        if pairs.iter().any(|(k, _)| k == "ticket") {
            let mut rebuilt = String::with_capacity(query.len());
            for (i, (k, v)) in pairs.into_iter().enumerate() {
                if i > 0 {
                    rebuilt.push('&');
                }
                let ek: String = url::form_urlencoded::byte_serialize(k.as_bytes()).collect();
                rebuilt.push_str(&ek);
                rebuilt.push('=');
                if k == "ticket" {
                    rebuilt.push_str("<ticket>");
                } else {
                    let ev: String = url::form_urlencoded::byte_serialize(v.as_bytes()).collect();
                    rebuilt.push_str(&ev);
                }
            }
            parsed.set_query(Some(&rebuilt));
            changed = true;
        }
    }

    if changed {
        // `Url::set_path` percent-encodes `<` and `>`, so restore the literal placeholder.
        parsed.as_str().replace("%3Cticket%3E", "<ticket>")
    } else {
        raw.to_string()
    }
}
