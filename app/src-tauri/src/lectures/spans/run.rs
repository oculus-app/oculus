//! The two steps: cut a lecture (local), and embed its frames (billed).

use std::path::Path;

use serde::Serialize;
use sqlx::SqlitePool;

use super::cut::{pause_starts, slide_starts, spans};
use super::frames::grab;
use super::FRAMES_DIR;
use crate::db::store::{pending_span_frames, save_spans, set_span_vector, NewSpan};
use crate::embed;
use crate::embed::raster::image_page;
use crate::embed::SPAN_FRAMES_PER_REQUEST;
use crate::lectures::chapters::{cue_gaps, detect, sweep_orphans, DEAD_SOURCE};

/// A stream whose slides last less than this on average is a camera or a
/// video, which crosses the diff threshold every few seconds; its stretches
/// are cut at pauses instead and carry no frame.
const MIN_MEAN_SLIDE_SECS: u32 = 15;

#[derive(Debug, Serialize)]
pub struct CutOutcome {
    pub title: String,
    pub duration_seconds: u32,
    /// The stream the slide changes were read from.
    pub source: crate::sources::echo360::SourceNum,
    /// `slide` or `pause`, as stored on every span of the lecture.
    pub cut: &'static str,
    pub spans: usize,
    pub frames: usize,
}

/// Decode the slide stream, cut the lecture into spans, grab a frame per
/// slide span and store them, replacing any earlier cut and its vectors.
/// Blocking and a minute or more long. Sends nothing anywhere.
pub fn cut(
    rt: &tokio::runtime::Handle,
    pool: &SqlitePool,
    data_dir: &Path,
    ffmpeg: &Path,
    lecture_id: &str,
    on_grab: impl Fn(usize, usize),
) -> Result<CutOutcome, String> {
    let source = rt.block_on(crate::lectures::lecture_jobs::source(pool, lecture_id))?;
    let video = source.video()?;
    let vtt = source.transcript_vtt();
    let gaps = vtt.as_deref().map(cue_gaps).unwrap_or_default();
    let folder = rt.block_on(crate::db::store::recording_folder(
        pool, data_dir, lecture_id,
    ))?;
    let recording = crate::library::layout::recording_dir(data_dir, &folder)?;

    let detected = detect(
        ffmpeg,
        &recording,
        &video,
        &gaps,
        source.duration,
        None,
        |_| {},
    )?;
    let duration = if source.duration > 0 {
        source.duration
    } else {
        detected.diffs.last().map_or(0, |(second, _)| second + 1)
    };
    let slides = slide_starts(&detected.diffs, duration);
    let mean = duration / slides.len().max(1) as u32;
    let is_slides = detected.candidates.len() > DEAD_SOURCE && mean >= MIN_MEAN_SLIDE_SECS;

    let (starts, cut) = if is_slides {
        (slides, "slide")
    } else {
        (pause_starts(&gaps, duration), "pause")
    };
    let cut_spans = spans(&starts, duration);
    let new: Vec<NewSpan> = if is_slides {
        let total = starts.len();
        grab(ffmpeg, &detected.video, &recording, &starts, |done| {
            on_grab(done, total)
        })?;
        cut_spans
            .iter()
            .map(|&span| NewSpan {
                start: span.start,
                end: span.end,
                cut,
                frame: Some(format!("{folder}/{FRAMES_DIR}/{}.jpg", span.start)),
            })
            .collect()
    } else {
        // No frame is any good here; old ones would only mislead.
        sweep_orphans(&recording.join(FRAMES_DIR), &[]);
        cut_spans
            .iter()
            .map(|&span| NewSpan {
                start: span.start,
                end: span.end,
                cut,
                frame: None,
            })
            .collect()
    };
    rt.block_on(save_spans(pool, lecture_id, &new))?;
    Ok(CutOutcome {
        title: source.title,
        duration_seconds: duration,
        source: detected.source,
        cut,
        spans: new.len(),
        frames: new.iter().filter(|s| s.frame.is_some()).count(),
    })
}

#[derive(Debug, Serialize)]
pub struct EmbedOutcome {
    pub lecture_id: String,
    /// Frames embedded by this call; already-embedded ones are skipped.
    pub frames_embedded: usize,
    pub model: String,
    pub dim: usize,
}

/// Embed a lecture's cut frames that have no vector in the current space,
/// through the configured backend, as PDF pages are. Billed. `on_progress`
/// gets (done, total) after each stored request.
pub fn embed(
    rt: &tokio::runtime::Handle,
    pool: &SqlitePool,
    data_dir: &Path,
    lecture_id: &str,
    on_progress: impl Fn(usize, usize),
) -> Result<EmbedOutcome, String> {
    let backend = embed::backend().map_err(|e| e.to_string())?;
    // Before anything is sent; also names the space the vectors are stamped with.
    let health = embed::preflight(backend.as_ref()).map_err(|e| e.to_string())?;
    let dim = health.dim as i64;
    let todo = rt.block_on(pending_span_frames(pool, lecture_id, &health.model, dim))?;
    let total = todo.len();
    let mut done = 0;
    for chunk in todo.chunks(SPAN_FRAMES_PER_REQUEST) {
        let pages = chunk
            .iter()
            .enumerate()
            .map(|(i, (_, frame))| image_page(&data_dir.join(frame), i as u32))
            .collect::<Result<Vec<_>, _>>()?;
        let vectors = backend
            .embed_images(&pages, &|_| {})
            .map_err(|e| e.to_string())?;
        if vectors.len() != chunk.len() {
            return Err(format!(
                "{} vectors for {} frames",
                vectors.len(),
                chunk.len()
            ));
        }
        for ((id, _), vector) in chunk.iter().zip(vectors) {
            let blob = embed::pack_vector(&vector).map_err(|e| e.to_string())?;
            rt.block_on(set_span_vector(pool, *id, &blob, &health.model, dim))?;
        }
        done += chunk.len();
        on_progress(done, total);
    }
    Ok(EmbedOutcome {
        lecture_id: lecture_id.to_string(),
        frames_embedded: done,
        model: health.model,
        dim: health.dim,
    })
}
