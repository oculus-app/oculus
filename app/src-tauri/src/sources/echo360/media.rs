//! Transcripts and video downloads, and where they live on disk.

use super::transcripts::{
    captions_for_status, captions_from_body, Captions, FetchError, NOT_READY,
};
use super::{Session, SourceNum};
use crate::runtime::stream::CANCELLED;

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

const MIN_VIDEO_BYTES: u64 = 1_000_000;

/// A lecture's Echo360 captions (`transcripts::Captions`): a 404 or an empty
/// answer is captions not published yet, a 401 or 403 a refused session.
pub fn fetch_transcript(
    session: &Session,
    lesson_id: &str,
    media_id: &str,
) -> Result<Captions, FetchError> {
    let url = format!(
        "{}/api/ui/echoplayer/lessons/{lesson_id}/medias/{media_id}/transcript-file?format=vtt",
        session.base
    );
    let answer = crate::sources::http::get(&url)
        .set("Cookie", &session.cookie_header())
        .set("Authorization", &format!("Bearer {}", session.jwt))
        .call();
    let mut vtt = String::new();
    match answer {
        Ok(response) => response
            .into_reader()
            .read_to_string(&mut vtt)
            .map_err(|e| FetchError::Failed(e.to_string()))?,
        Err(ureq::Error::Status(code, _)) => return captions_for_status(code),
        Err(e) => return Err(FetchError::Failed(e.to_string())),
    };
    captions_from_body(vtt)
}

/// `fetch_transcript` for one lecture asked for by name: captions not
/// published yet are an error here.
pub fn transcript(session: &Session, lesson_id: &str, media_id: &str) -> Result<String, String> {
    match fetch_transcript(session, lesson_id, media_id) {
        Ok(Captions::Vtt(vtt)) => Ok(vtt),
        Ok(Captions::NotReady) => Err(NOT_READY.to_string()),
        Err(e) => Err(e.to_string()),
    }
}

/// The signed CDN URL from the download endpoint's 302 (redirects disabled).
/// Doubles as the availability probe: a missing source answers 500, not a
/// redirect.
pub fn download_url(
    session: &Session,
    media_id: &str,
    lesson_id: &str,
    source: SourceNum,
) -> Result<String, String> {
    let url = format!(
        "{}/media/download/{media_id}/hd{source}.mp4?lessonId={lesson_id}",
        session.base
    );
    let agent = crate::sources::http::agent().redirects(0).build();
    match agent
        .get(&url)
        .set("Cookie", &session.cookie_header())
        .call()
    {
        Ok(r) => {
            let status = r.status();
            if (301..=303).contains(&status) {
                r.header("location")
                    .map(str::to_string)
                    .ok_or_else(|| "Download redirect missing Location header".to_string())
            } else {
                Err(format!("Expected a redirect from Echo360, got {status}"))
            }
        }
        Err(ureq::Error::Status(code, _)) => {
            Err(format!("Echo360 download endpoint returned HTTP {code}"))
        }
        Err(e) => Err(format!("Download redirect request failed: {e}")),
    }
}

/// Stream `url` to `dest`, reporting whole-percent progress; `should_cancel`
/// is polled per 64 KB chunk and ends it with [`CANCELLED`].
pub fn stream_to_file(
    url: &str,
    dest: &Path,
    on_progress: &dyn Fn(u8),
    should_cancel: &dyn Fn() -> bool,
) -> Result<u64, String> {
    let resp = crate::sources::http::get(url)
        .call()
        .map_err(|e| format!("HTTP request failed: {e}"))?;
    let total = resp
        .header("content-length")
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);

    let mut reader = resp.into_reader();
    let mut file =
        std::fs::File::create(dest).map_err(|e| format!("Failed to create file: {e}"))?;
    let mut buf = [0u8; 65536];
    let mut done = 0u64;
    let mut last_pct = u8::MAX;

    loop {
        if should_cancel() {
            return Err(CANCELLED.to_string());
        }
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                file.write_all(&buf[..n])
                    .map_err(|e| format!("Write error after {done} bytes: {e}"))?;
                done += n as u64;
                if let Some(pct) = (done * 100).checked_div(total).map(|p| p as u8) {
                    if pct != last_pct {
                        last_pct = pct;
                        on_progress(pct);
                    }
                }
            }
            Err(e) => return Err(format!("Network read error after {done} bytes: {e}")),
        }
    }

    // A truncated download still looks like a file.
    if done < MIN_VIDEO_BYTES {
        return Err(format!("Download incomplete: {done} bytes received"));
    }
    Ok(done)
}

/// Remove untrimmed `raw*.mp4` downloads left by an interrupted run.
pub fn cleanup_partial_downloads(data_dir: &Path) {
    for lecture in crate::library::layout::recording_dirs(data_dir) {
        let Ok(files) = std::fs::read_dir(&lecture) else {
            continue;
        };
        for file in files.flatten() {
            let name = file.file_name();
            let name = name.to_string_lossy();
            if is_partial_download(&name) {
                elog!(
                    "[oculus] cleanup: removing orphaned {}",
                    file.path().display()
                );
                std::fs::remove_file(file.path()).ok();
            }
        }
    }
}

/// Where a trimmed stream lives.
pub fn source_path(dir: &Path, source: SourceNum) -> PathBuf {
    dir.join(format!("source{source}.mp4"))
}

/// True for a file name `partial_path` gives: a download not yet trimmed.
pub fn is_partial_download(name: &str) -> bool {
    name.starts_with("raw") && name.ends_with(".mp4")
}

/// The untrimmed download, one per source so both can run at once.
pub fn partial_path(dir: &Path, source: SourceNum) -> PathBuf {
    dir.join(format!("raw{source}.mp4"))
}
