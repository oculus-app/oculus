//! The copyright intro an institution puts at the start of every Echo360
//! download, and how much of it a file on disk still has.
//!
//! Lecture time 0 is where the capture starts, and `file time = lecture time +
//! intro_secs`. Echo360's player streams the capture alone and plays the intro
//! as a separate clip, but the `hd1`/`hd2` downloads have it baked in. The
//! classroom page's player config states the intro, which belongs to the
//! institution, so a sync reads it once per course and measures its clip once
//! per process (docs/sync.md).

use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex};

use super::ffmpeg::duration_of;
use super::slots::slot;
use super::Session;
use crate::providers::ratelimit::hold;

/// A whole download's intro and the one the classroom page states should
/// agree this closely; further apart is worth a warning.
const AGREE_SECS: f64 = 0.1;

/// An intro clip is a few hundred KB; anything far larger is not one.
const MAX_CLIP_BYTES: u64 = 20_000_000;

/// The intro as the classroom page states it.
#[derive(Debug, PartialEq)]
pub(super) struct IntroClip {
    /// Its `duration`, which Echo360 rounds to whole seconds.
    pub stated_secs: f64,
    /// The smallest mp4 variant, public, to measure the exact length from.
    pub clip_url: Option<String>,
}

/// The institution's intro in seconds, from one lesson's classroom page: 0
/// when the player has none, `None` when the page could not be read (a
/// `warn` line says why). Never fails the sync.
pub fn course_intro(session: &Session, lesson_id: &str, ffmpeg: Option<&Path>) -> Option<f64> {
    let url = format!("{}/lesson/{lesson_id}/classroom", session.base);
    let page = {
        let _slot = slot();
        ureq::get(&url)
            .set("Cookie", &session.cookie_header())
            .call()
            .map_err(|e| e.to_string())
            .and_then(|r| r.into_string().map_err(|e| e.to_string()))
    };
    let html = match page {
        Ok(html) => html,
        Err(e) => {
            elog!("[oculus] warn: echo360 classroom page unavailable, intro unknown: {e}");
            return None;
        }
    };
    let clip = match intro_from_classroom(&html) {
        Ok(Some(clip)) => clip,
        Ok(None) => {
            elog!("[oculus] echo360 intro: none");
            return Some(0.0);
        }
        Err(e) => {
            elog!("[oculus] warn: echo360 classroom page unreadable, intro unknown: {e}");
            return None;
        }
    };
    let measured = match (&clip.clip_url, ffmpeg) {
        (Some(url), Some(ffmpeg)) => {
            measured_once(url, clip.stated_secs, || measure_clip(ffmpeg, url))
                .map_err(|e| elog!("[oculus] warn: echo360 intro clip not measured: {e}"))
                .ok()
        }
        _ => None,
    };
    let secs = measured.map_or(clip.stated_secs, |(secs, _)| secs);
    elog!(
        "[oculus] echo360 intro: {secs:.3} s ({})",
        match measured {
            Some((_, false)) => "measured",
            Some((_, true)) => "measured earlier",
            None => "as stated",
        }
    );
    Some(secs)
}

/// Intro clips measured in this process, by URL and stated length. Every
/// course of an institution plays the same clip, so the next course reuses
/// its length rather than downloading it again; a failure is not kept.
type Measured = HashMap<(String, u64), Arc<Mutex<Option<f64>>>>;
static MEASURED: LazyLock<Mutex<Measured>> = LazyLock::new(Default::default);

/// `measure`'s answer for this clip, run at most once per process even when
/// two courses ask at the same time; `true` when it was measured before.
pub(super) fn measured_once(
    url: &str,
    stated_secs: f64,
    measure: impl FnOnce() -> Result<f64, String>,
) -> Result<(f64, bool), String> {
    let entry = hold(&MEASURED)
        .entry((url.to_string(), stated_secs.to_bits()))
        .or_default()
        .clone();
    let mut known = hold(&entry);
    if let Some(secs) = *known {
        return Ok((secs, true));
    }
    let secs = measure()?;
    *known = Some(secs);
    Ok((secs, false))
}

/// Download the intro clip to a temporary file and read its duration.
fn measure_clip(ffmpeg: &Path, url: &str) -> Result<f64, String> {
    // Courses sync side by side, so two clips can be measured in one second.
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let tmp = std::env::temp_dir().join(format!(
        "oculus-echo-intro-{}-{}-{}.mp4",
        std::process::id(),
        crate::runtime::clock::now_secs(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let result = (|| {
        let mut bytes = Vec::new();
        {
            let _slot = slot();
            ureq::get(url)
                .call()
                .map_err(|e| e.to_string())?
                .into_reader()
                .take(MAX_CLIP_BYTES)
                .read_to_end(&mut bytes)
                .map_err(|e| e.to_string())?;
        }
        std::fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
        duration_of(ffmpeg, &tmp).ok_or_else(|| "ffmpeg read no duration".to_string())
    })();
    std::fs::remove_file(&tmp).ok();
    result
}

/// The intro the classroom page's player config states. `Ok(None)` when the
/// config has no branding or no `Intro` entry; an error when the page holds
/// no readable config at all.
pub(super) fn intro_from_classroom(html: &str) -> Result<Option<IntroClip>, String> {
    let config = player_config(html)?;
    let Some(branding) = super::syllabus::find_key(&config, "playerBranding") else {
        return Ok(None);
    };
    let Some(intro) = branding["branding"].as_array().and_then(|entries| {
        entries
            .iter()
            .find(|e| e["brandingType"].as_str() == Some("Intro"))
    }) else {
        return Ok(None);
    };
    let stated_secs = intro["duration"]
        .as_str()
        .and_then(iso_duration)
        .ok_or("the intro has no readable duration")?;
    let base = intro["baseUri"]
        .as_str()
        .or_else(|| branding["baseUri"].as_str());
    let smallest = intro["variants"].as_array().and_then(|variants| {
        variants
            .iter()
            .filter(|v| {
                v["fileName"]
                    .as_str()
                    .is_some_and(|f| f.to_ascii_lowercase().ends_with(".mp4"))
            })
            .min_by_key(|v| v["sizeInBytes"].as_u64().unwrap_or(u64::MAX))
    });
    let clip_url = smallest
        .and_then(|v| v["fileName"].as_str())
        .and_then(|file| join_url(base, file));
    Ok(Some(IntroClip {
        stated_secs,
        clip_url,
    }))
}

/// The JSON the page hands `Echo["echoPlayerV2FullApp"](…)`: a JSON string
/// literal whose text is itself JSON.
fn player_config(html: &str) -> Result<serde_json::Value, String> {
    const CALL: &str = "Echo[\"echoPlayerV2FullApp\"](";
    let start = html.find(CALL).ok_or("no player config on the page")? + CALL.len();
    let rest = html[start..].trim_start();
    if !rest.starts_with('"') {
        return Err("the player config is not a string".to_string());
    }
    let mut escaped = false;
    let end = rest
        .char_indices()
        .skip(1)
        .find(|&(_, c)| {
            let closes = c == '"' && !escaped;
            escaped = c == '\\' && !escaped;
            closes
        })
        .map(|(i, _)| i)
        .ok_or("the player config string never closes")?;
    let text: String = serde_json::from_str(&rest[..=end]).map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

/// `baseUri` and a variant's `fileName`, whether or not the base ends in `/`.
fn join_url(base: Option<&str>, file: &str) -> Option<String> {
    if file.starts_with("http://") || file.starts_with("https://") {
        return Some(file.to_string());
    }
    let base = base?.trim_end_matches('/');
    (!base.is_empty()).then(|| format!("{base}/{}", file.trim_start_matches('/')))
}

/// An ISO-8601 duration in seconds: `PT14S`, `PT14.08S`, `PT1M2.5S`,
/// `PT1H`, `P1DT2S`. Years and months, which have no fixed length, are
/// refused.
pub(super) fn iso_duration(s: &str) -> Option<f64> {
    let rest = s.trim().strip_prefix('P')?;
    let (date, time) = match rest.split_once('T') {
        Some((d, t)) => (d, Some(t)),
        None => (rest, None),
    };
    let mut secs = 0.0;
    let mut any = false;
    let mut add = |part: &str, units: &[(char, f64)]| -> Option<()> {
        let mut num = String::new();
        for c in part.chars() {
            if c.is_ascii_digit() || c == '.' {
                num.push(c);
                continue;
            }
            let scale = units.iter().find(|(u, _)| *u == c)?.1;
            secs += num.parse::<f64>().ok()? * scale;
            num.clear();
            any = true;
        }
        num.is_empty().then_some(())
    };
    add(date, &[('W', 604_800.0), ('D', 86_400.0)])?;
    if let Some(time) = time {
        if time.is_empty() {
            return None;
        }
        add(time, &[('H', 3600.0), ('M', 60.0), ('S', 1.0)])?;
    }
    any.then_some(secs)
}

/// Seconds between two Echo360 capture stamps (`2026-07-27T12:05:00.009`),
/// milliseconds kept.
pub(super) fn capture_secs(start: &str, end: &str) -> Option<f64> {
    fn at(s: &str) -> Option<chrono::NaiveDateTime> {
        chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S%.f")
            .ok()
            .or_else(|| {
                chrono::DateTime::parse_from_rfc3339(s)
                    .ok()
                    .map(|t| t.naive_utc())
            })
    }
    let ms = (at(end)? - at(start)?).num_milliseconds();
    (ms >= 0).then(|| ms as f64 / 1000.0)
}

/// What is left of the intro in a file: its length past the capture's,
/// clamped at 0. A whole download keeps the whole intro; an older one, cut on
/// a keyframe, keeps 0 to the whole of it.
pub fn leftover(file_secs: f64, capture_secs: f64) -> f64 {
    (file_secs - capture_secs).max(0.0)
}

/// The `intro_secs` a lecture gets once a download is written. A download cut
/// to match its other source (`cut > 0`) shares that source's leftover;
/// a whole one has the stated intro, or its own leftover when none is known.
pub(super) fn after_download(
    cut: f64,
    measured: Option<f64>,
    sibling: Option<f64>,
    stated: Option<f64>,
) -> Option<f64> {
    if cut > 0.0 {
        return sibling.or(measured);
    }
    stated.or(measured)
}

/// [`after_download`] for the file just written to `file`, with its other
/// source at `sibling`; a whole file whose leftover disagrees with the
/// stated intro gets a `warn` line.
pub fn download_intro(
    ffmpeg: &Path,
    file: &Path,
    sibling: &Path,
    cut: f64,
    capture: Option<f64>,
    stated: Option<f64>,
) -> Option<f64> {
    let capture = capture?;
    let probe = |p: &Path| {
        p.exists()
            .then(|| duration_of(ffmpeg, p))
            .flatten()
            .map(|d| leftover(d, capture))
    };
    let measured = probe(file);
    let sibling = (cut > 0.0).then(|| probe(sibling)).flatten();
    if let (Some(m), Some(s)) = (measured, stated) {
        if cut <= 0.0 && (m - s).abs() > AGREE_SECS {
            elog!(
                "[oculus] warn: {} holds {m:.3} s before its capture, Echo360 states a \
                 {s:.3} s intro",
                file.display()
            );
        }
    }
    after_download(cut, measured, sibling, stated)
}
