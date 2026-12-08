use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use serde_json::{json, Value};

use super::event::{filter_headers, sanitize_url};
use super::Trace;
use crate::sources::canvas::Canvas;
use crate::sources::ed::Ed;
use crate::sync::{Engine, Silent, Subject, SyncOptions};
use crate::test_support::{FakeKeyd, FakeServer, Reply, Scratch};

fn read_events(dir: &Path) -> Vec<Value> {
    let raw = std::fs::read_to_string(dir.join("trace.ndjson")).expect("read trace.ndjson");
    raw.lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| serde_json::from_str(l).expect("valid json line"))
        .collect()
}

fn answer(status: u16, headers: &[(&str, &str)], body: &[u8]) -> (Value, Vec<u8>) {
    let headers: Vec<[&str; 2]> = headers.iter().map(|(k, v)| [*k, *v]).collect();
    (json!({"status": status, "headers": headers}), body.to_vec())
}

#[test]
fn headers_keep_only_the_allowlist_and_sanitize_tickets() {
    let kept = filter_headers(&[
        ("Content-Type".into(), "application/json".into()),
        ("Set-Cookie".into(), "secret=1".into()),
        ("X-Request-Cost".into(), "0.42".into()),
        ("X-Rate-Limit-Remaining".into(), "650.0".into()),
        ("Authorization".into(), "Bearer nope".into()),
        (
            "Location".into(),
            "https://sahara.au.edstem.org/download/secret-ticket-123".into(),
        ),
    ]);
    assert_eq!(
        kept.get("content-type").map(String::as_str),
        Some("application/json")
    );
    assert_eq!(kept.get("x-request-cost").map(String::as_str), Some("0.42"));
    assert_eq!(
        kept.get("x-rate-limit-remaining").map(String::as_str),
        Some("650.0")
    );
    assert_eq!(
        kept.get("location").map(String::as_str),
        Some("https://sahara.au.edstem.org/download/<ticket>")
    );
    assert!(!kept.contains_key("set-cookie"));
    assert!(!kept.contains_key("authorization"));

    assert_eq!(
        sanitize_url("https://sahara.au.edstem.org/download/abcDEF123"),
        "https://sahara.au.edstem.org/download/<ticket>"
    );
    assert_eq!(
        sanitize_url("wss://sahara.us.edstem.org/connect?ticket=tok999&foo=bar"),
        "wss://sahara.us.edstem.org/connect?ticket=<ticket>&foo=bar"
    );
    assert_eq!(
        sanitize_url("https://canvas.example.edu/files/9/download?download_frd=1"),
        "https://canvas.example.edu/files/9/download?download_frd=1"
    );
}

#[test]
fn scrape_traces_requests_retries_redirects_spans_and_recorded_bodies() {
    let pdf_bytes = b"%PDF-1.4\nfake lecture notes\n".to_vec();
    let served_pdf = pdf_bytes.clone();
    let cdn = FakeServer::start(move |_| {
        Reply::bytes(served_pdf.clone()).with_header("Content-Type", "application/pdf")
    });
    let cdn_target = format!("{}/signed/week1.pdf?sig=abc", cdn.origin());

    let data_dir = Scratch::new("tr1");
    let trace_dir = Scratch::new("tr1o");
    crate::sources::institution::save(&data_dir, &crate::sources::institution::unimelb()).unwrap();

    let front_page_hits = Arc::new(AtomicUsize::new(0));
    let fp_hits = Arc::clone(&front_page_hits);
    let keyd = FakeKeyd::start(&data_dir, move |header, _| {
        if header["op"] != "forward" {
            return (
                json!({"canvas": true, "sso": false, "ed": false, "authenticated": true, "signed_out": false}),
                vec![],
            );
        }
        let path = header["path"].as_str().unwrap_or("");
        match path {
            p if p.starts_with("/api/v1/courses/42?include") => answer(
                200,
                &[
                    ("content-type", "application/json"),
                    ("x-request-cost", "0.25"),
                    ("x-rate-limit-remaining", "699.75"),
                    ("set-cookie", "canvas_session=secret"),
                ],
                br#"{"id":42,"name":"Algorithms","syllabus_body":"<p>Welcome</p>"}"#,
            ),
            "/api/v1/courses/42/front_page" => {
                // First attempt 503 so retry produces two `req` events.
                if fp_hits.fetch_add(1, Ordering::SeqCst) == 0 {
                    answer(503, &[("content-type", "text/plain")], b"busy")
                } else {
                    answer(
                        200,
                        &[("content-type", "application/json")],
                        br#"{"body":"<p>Home body</p>"}"#,
                    )
                }
            }
            p if p.starts_with("/api/v1/courses/42/modules") => answer(
                200,
                &[("content-type", "application/json")],
                br#"[{"id":1,"name":"Week 1","position":1,"items":[
                    {"type":"File","title":"Slides","content_id":99}
                ]}]"#,
            ),
            "/api/v1/files/99" => answer(
                200,
                &[("content-type", "application/json")],
                br#"{"id":99,"display_name":"week1.pdf","content-type":"application/pdf","size":28,"modified_at":"2026-03-01T00:00:00Z","url":"/files/99/download"}"#,
            ),
            "/api/v1/files/99/public_url" => answer(404, &[], b"{}"),
            "/files/99/download" => answer(302, &[("location", &cdn_target)], b""),
            p if p.starts_with("/api/v1/courses/42/files") => {
                answer(200, &[("content-type", "application/json")], b"[]")
            }
            _ => answer(200, &[("content-type", "application/json")], b"[]"),
        }
    });

    let guard = Trace::to(&trace_dir, true);
    let options = SyncOptions {
        announcements: false,
        assignments: false,
        modules: true,
        ed: false,
        ed_lessons: false,
    };
    let engine = Engine::new(&data_dir, Box::new(Silent))
        .with_pdf_parsing(false)
        .with_options(options);
    engine.scrape(&[Subject {
        id: 42,
        code: "COMP10001".into(),
    }]);
    guard.finish();

    let events = read_events(&trace_dir);
    assert_eq!(events.first().unwrap()["kind"], "start");
    assert_eq!(events.first().unwrap()["version"], 1);
    assert_eq!(events.first().unwrap()["record"], true);
    assert_eq!(events.last().unwrap()["kind"], "end");

    let reqs: Vec<&Value> = events.iter().filter(|e| e["kind"] == "req").collect();
    let canvas_reqs: Vec<&Value> = reqs
        .iter()
        .copied()
        .filter(|e| e["route"] == "canvas")
        .collect();
    let direct_reqs: Vec<&Value> = reqs
        .iter()
        .copied()
        .filter(|e| e["route"] == "direct")
        .collect();

    let forwards = keyd
        .requests()
        .into_iter()
        .filter(|(h, _)| h["op"] == "forward")
        .count();
    assert_eq!(
        canvas_reqs.len(),
        forwards,
        "one canvas req event per forward keyd saw"
    );

    // Retry on front_page shows as two events with attempt 0 then 1.
    let fp_reqs: Vec<&Value> = canvas_reqs
        .iter()
        .copied()
        .filter(|e| e["url"].as_str().unwrap_or("").ends_with("/front_page"))
        .collect();
    assert_eq!(fp_reqs.len(), 2, "{fp_reqs:?}");
    assert_eq!(fp_reqs[0]["status"], 503);
    assert_eq!(fp_reqs[0]["attempt"], 0);
    assert_eq!(fp_reqs[1]["status"], 200);
    assert_eq!(fp_reqs[1]["attempt"], 1);

    // Redirect to fake non-Canvas host shows canvas 302 followed by direct 200.
    let dl_idx = reqs
        .iter()
        .position(|e| {
            e["route"] == "canvas"
                && e["url"]
                    .as_str()
                    .unwrap_or("")
                    .ends_with("/files/99/download")
        })
        .expect("canvas download hop");
    assert_eq!(reqs[dl_idx]["status"], 302);
    assert_eq!(reqs[dl_idx + 1]["route"], "direct");
    assert_eq!(reqs[dl_idx + 1]["status"], 200);
    assert_eq!(direct_reqs.len(), 1);

    // Recorded body bytes equal what the fake CDN served.
    let body_rel = direct_reqs[0]["body"].as_str().expect("recorded body path");
    assert!(body_rel.starts_with("bodies/"));
    let saved = std::fs::read(trace_dir.join(body_rel)).expect("read saved body");
    assert_eq!(saved, pdf_bytes);

    // Headers allowlist respected: set-cookie is stripped, x-request-cost is kept.
    let course_req = canvas_reqs
        .iter()
        .find(|e| {
            e["url"]
                .as_str()
                .unwrap_or("")
                .contains("/courses/42?include")
        })
        .unwrap();
    assert_eq!(course_req["headers"]["x-request-cost"], "0.25");
    assert!(course_req["headers"].get("set-cookie").is_none());

    // Spans recorded for course, phases, html_to_md, write, manifest_save, agent_docs.
    let span_names: Vec<&str> = events
        .iter()
        .filter(|e| e["kind"] == "span")
        .filter_map(|e| e["name"].as_str())
        .collect();
    for expected in [
        "course",
        "phase",
        "html_to_md",
        "write",
        "manifest_save",
        "agent_docs",
    ] {
        assert!(
            span_names.contains(&expected),
            "missing span {expected} in {span_names:?}"
        );
    }
}

#[test]
fn streamed_download_records_eof_bytes_and_body_across_redirect() {
    let payload = vec![0xABu8; 64 * 1024 + 13];
    let served = payload.clone();
    let cdn = FakeServer::start(move |_| {
        Reply::bytes(served.clone())
            .with_header("Content-Type", "video/mp4")
            .with_header("Content-Length", &served.len().to_string())
    });
    let target = format!("{}/signed/clip.mp4?sig=xyz", cdn.origin());

    let data_dir = Scratch::new("tr2");
    let trace_dir = Scratch::new("tr2o");
    crate::sources::institution::save(&data_dir, &crate::sources::institution::unimelb()).unwrap();
    let _keyd = FakeKeyd::start(&data_dir, move |_, _| {
        answer(302, &[("location", &target)], b"")
    });

    let guard = Trace::to(&trace_dir, true);
    let canvas = Canvas::open(&data_dir);
    let dest = data_dir.join("clip.mp4");
    let n = canvas
        .download_to("/files/7/download", &dest, &|_| {}, &|| false)
        .unwrap();
    assert_eq!(n, payload.len() as u64);
    guard.finish();

    let events = read_events(&trace_dir);
    let reqs: Vec<&Value> = events.iter().filter(|e| e["kind"] == "req").collect();
    assert_eq!(reqs.len(), 2, "{reqs:?}");
    assert_eq!(reqs[0]["route"], "canvas");
    assert_eq!(reqs[0]["status"], 302);
    assert_eq!(reqs[1]["route"], "direct");
    assert_eq!(reqs[1]["status"], 200);
    assert_eq!(reqs[1]["bytes"], payload.len() as u64);
    let body_rel = reqs[1]["body"].as_str().expect("streamed body recorded");
    assert_eq!(std::fs::read(trace_dir.join(body_rel)).unwrap(), payload);
}

#[test]
fn ed_records_post_body_429_wait_span_and_skips_bodies_when_record_off() {
    let data_dir = Scratch::new("tr3");
    let trace_dir = Scratch::new("tr3o");
    let hits = Arc::new(AtomicUsize::new(0));
    let seen = Arc::clone(&hits);
    let _keyd = FakeKeyd::start(&data_dir, move |header, _| {
        if header["op"] != "forward" {
            return (json!({}), vec![]);
        }
        if seen.fetch_add(1, Ordering::SeqCst) == 0 {
            answer(429, &[("retry-after", "2")], b"{}")
        } else {
            answer(
                200,
                &[("content-type", "application/json")],
                br#"{"workspace_id":"w1","ticket":"secret-tok"}"#,
            )
        }
    });

    // Record on: POST body is saved as `req_body`, 429 retry emits two `req` events + `ed_429_wait`.
    let guard = Trace::to(&trace_dir, true);
    let ed = Ed::open(&data_dir);
    let connected = ed.connect(77).unwrap();
    assert_eq!(connected.workspace_id, "w1");
    guard.finish();

    let events = read_events(&trace_dir);
    let reqs: Vec<&Value> = events.iter().filter(|e| e["kind"] == "req").collect();
    assert_eq!(reqs.len(), 2);
    assert_eq!(reqs[0]["route"], "ed");
    assert_eq!(reqs[0]["method"], "POST");
    assert_eq!(reqs[0]["status"], 429);
    assert_eq!(reqs[0]["attempt"], 0);
    assert_eq!(reqs[0]["req_bytes"], 2);
    let req_body = reqs[0]["req_body"].as_str().expect("req_body recorded");
    assert_eq!(std::fs::read(trace_dir.join(req_body)).unwrap(), b"{}");
    assert_eq!(reqs[1]["status"], 200);
    assert_eq!(reqs[1]["attempt"], 1);

    let waits: Vec<&Value> = events
        .iter()
        .filter(|e| e["kind"] == "span" && e["name"] == "ed_429_wait")
        .collect();
    assert_eq!(waits.len(), 1);

    // Record off: body is null and no `bodies` directory is created.
    let no_rec_dir = Scratch::new("tr3n");
    let guard = Trace::to(&no_rec_dir, false);
    let _ = ed.connect(77).unwrap();
    guard.finish();
    let events = read_events(&no_rec_dir);
    assert_eq!(events[0]["record"], false);
    let req = events.iter().find(|e| e["kind"] == "req").unwrap();
    assert!(req["body"].is_null());
    assert!(req.get("req_body").is_none());
    assert!(!no_rec_dir.join("bodies").exists());
}
