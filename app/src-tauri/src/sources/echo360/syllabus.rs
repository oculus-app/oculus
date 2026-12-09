//! A course's finished recordings, from the Echo360 syllabus API.

use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

use super::intro::{capture_secs, course_intro};
use super::media::download_url;
use super::slots::{slot, MAX_IN_FLIGHT};
use super::{Lecture, Session};
use crate::providers::ratelimit::hold;
use crate::sync::trace::span;

/// Every past lesson with a finished recording — one still processing has a
/// media id but its download 404s — each with the course's intro, read from
/// one lesson's classroom page (`intro::course_intro`; `ffmpeg` measures it
/// exactly). `course` labels the trace's spans.
pub fn syllabus(
    session: &Session,
    course: &str,
    ffmpeg: Option<&Path>,
) -> Result<Vec<Lecture>, String> {
    let url = format!("{}/section/{}/syllabus", session.base, session.section_id);
    let raw = {
        let _span = span("lectures", course, "syllabus");
        let _slot = slot();
        crate::sources::http::get(&url)
            .set("Cookie", &session.cookie_header())
            .call()
            .map_err(|e| e.to_string())?
            .into_string()
            .map_err(|e| e.to_string())?
    };
    let body: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;

    let items = body["data"].as_array().ok_or("syllabus: no data array")?;

    let mut out = Vec::new();
    // Lectures the syllabus had no file lists for, by index into `out`.
    let mut unknown = Vec::new();
    for item in items {
        let lesson = &item["lesson"];
        let inner = &lesson["lesson"];

        if !lesson["hasVideo"].as_bool().unwrap_or(false)
            || !lesson["medias"][0]["isAvailable"]
                .as_bool()
                .unwrap_or(false)
            || lesson["medias"][0]["isProcessing"]
                .as_bool()
                .unwrap_or(true)
            || !lesson["isPast"].as_bool().unwrap_or(false)
        {
            continue;
        }
        let media_id = lesson["medias"][0]["id"].as_str().unwrap_or("").to_string();
        if media_id.is_empty() {
            continue;
        }
        let (started, ended) = (
            lesson["captureStartedAt"].as_str().unwrap_or(""),
            lesson["captureEndedAt"].as_str().unwrap_or(""),
        );
        let raw_dur = duration_between(started, ended);
        let lesson_id = inner["id"].as_str().unwrap_or("").to_string();
        let hint = second_source_hint(lesson);
        let restricted = download_restricted(lesson);
        // A restricted lecture downloads nothing, its camera included, so
        // its download endpoint is never asked.
        if hint.is_none() && !restricted {
            unknown.push(out.len());
        }

        out.push(Lecture {
            id: media_id,
            lesson_id,
            title: inner["name"].as_str().unwrap_or("").to_string(),
            date: inner["timing"]["start"].as_str().unwrap_or("").to_string(),
            duration_seconds: raw_dur.max(0),
            capture_secs: capture_secs(started, ended),
            echo_intro_secs: None,
            has_second_source: hint.unwrap_or(false),
            restrict_download: restricted,
        });
    }
    if !unknown.is_empty() {
        let _span = span("lectures", course, "probes");
        let found = in_parallel(&unknown, |&i| {
            download_url(session, &out[i].id, &out[i].lesson_id, 2).is_ok()
        });
        for (i, has) in unknown.iter().zip(found) {
            out[*i].has_second_source = has;
        }
    }
    if let Some(first) = out.first() {
        let _span = span("lectures", course, "intro");
        let intro = course_intro(session, &first.lesson_id, ffmpeg);
        for lecture in &mut out {
            lecture.echo_intro_secs = intro;
        }
    }
    let dual = out.iter().filter(|l| l.has_second_source).count();
    elog!(
        "[oculus] echo360 syllabus: {} lectures ({dual} with a second source)",
        out.len()
    );
    if !unknown.is_empty() {
        elog!(
            "[oculus] warn: syllabus carried no file lists for {} lecture(s) — \
             fell back to probing the download endpoint",
            unknown.len()
        );
    }
    Ok(out)
}

/// `probe` for each item on up to [`MAX_IN_FLIGHT`] threads, each call
/// holding an Echo360 slot; the answers come back in the items' order.
pub(super) fn in_parallel<T: Sync, R: Send>(items: &[T], probe: impl Fn(&T) -> R + Sync) -> Vec<R> {
    let next = AtomicUsize::new(0);
    let answers: Mutex<Vec<Option<R>>> = Mutex::new(items.iter().map(|_| None).collect());
    std::thread::scope(|scope| {
        for _ in 0..items.len().min(MAX_IN_FLIGHT) {
            scope.spawn(|| loop {
                let i = next.fetch_add(1, Ordering::SeqCst);
                let Some(item) = items.get(i) else { break };
                let answer = {
                    let _slot = slot();
                    probe(item)
                };
                hold(&answers)[i] = Some(answer);
            });
        }
    });
    answers
        .into_inner()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .into_iter()
        .map(|a| a.expect("every item is probed"))
        .collect()
}

/// Whether a lesson has a camera stream, from `primaryFiles`/`secondaryFiles`
/// (searched for, since their nesting is not stable). `None` when there are no
/// file lists at all — the caller then probes the download endpoint.
pub(super) fn second_source_hint(lesson: &serde_json::Value) -> Option<bool> {
    let non_empty = |v: &serde_json::Value| v.as_array().is_some_and(|a| !a.is_empty());
    if find_key(lesson, "secondaryFiles").is_some_and(non_empty) {
        return Some(true);
    }
    find_key(lesson, "primaryFiles").map(|_| false)
}

/// Whether Echo360's copyright settings turn download off for a lesson:
/// `restrictDownload` true in its `copyrightData`, as the player's properties
/// carry it (`embed/properties.rs`), searched for since the syllabus's nesting
/// is not stable; any `true` in the lesson restricts it. Absent is allowed, as
/// Echo360 shows a download button then.
pub(super) fn download_restricted(lesson: &serde_json::Value) -> bool {
    any_key(lesson, "restrictDownload", &|v| v.as_bool() == Some(true))
}

/// Whether any value under `key`, anywhere in the tree, satisfies `test`:
/// unlike `find_key`, a later match counts after an earlier one that fails.
fn any_key(v: &serde_json::Value, key: &str, test: &dyn Fn(&serde_json::Value) -> bool) -> bool {
    match v {
        serde_json::Value::Object(map) => map
            .iter()
            .any(|(k, child)| (k == key && test(child)) || any_key(child, key, test)),
        serde_json::Value::Array(items) => items.iter().any(|child| any_key(child, key, test)),
        _ => false,
    }
}

/// First value under `key` anywhere in the tree.
pub(super) fn find_key<'a>(v: &'a serde_json::Value, key: &str) -> Option<&'a serde_json::Value> {
    match v {
        serde_json::Value::Object(map) => {
            if let Some(hit) = map.get(key) {
                return Some(hit);
            }
            map.values().find_map(|child| find_key(child, key))
        }
        serde_json::Value::Array(items) => items.iter().find_map(|child| find_key(child, key)),
        _ => None,
    }
}

pub(super) fn duration_between(start: &str, end: &str) -> i64 {
    fn secs(s: &str) -> Option<i64> {
        let t = s.split('T').nth(1)?;
        // Keep only HH:MM:SS, dropping any fraction and zone.
        let t: String = t
            .chars()
            .take_while(|c| c.is_ascii_digit() || *c == ':')
            .collect();
        let p: Vec<i64> = t.split(':').filter_map(|x| x.parse().ok()).collect();
        (p.len() >= 3).then(|| p[0] * 3600 + p[1] * 60 + p[2])
    }
    let s = secs(start).unwrap_or(0);
    let e = secs(end).unwrap_or(0);
    if e >= s {
        e - s
    } else {
        e + 86400 - s
    }
}
