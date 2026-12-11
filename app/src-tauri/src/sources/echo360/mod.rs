//! Echo360 lecture capture, independent of Tauri. Access is an LTI launch:
//! POSTing Canvas's OAuth-signed tool form to Echo360 mints the session and the
//! CloudFront cookies the media CDN accepts. Echo360's own cookies live in this
//! process only; the Canvas page that carries the form comes through
//! oculus-keyd, which holds the Canvas session. The launch lands on the
//! university's Echo360 region, which every later call uses. Videos embedded
//! in Canvas pages launch per link instead (`embed/`).

mod auth;
pub mod cache;
pub mod embed;
mod ffmpeg;
mod intro;
mod media;
mod slots;
mod store;
mod superseded;
mod syllabus;
pub mod timeline;
pub mod transcripts;

#[cfg(test)]
mod superseded_tests;
#[cfg(test)]
mod sync_tests;
#[cfg(test)]
mod tests;

pub use auth::connect;
pub use ffmpeg::{compress_download, find_ffmpeg, sibling_cut};
pub use intro::{download_intro, leftover};
pub use media::{
    cleanup_partial_downloads, download_url, fetch_transcript, is_partial_download, partial_path,
    source_path, stream_to_file, transcript,
};
pub use store::save_lectures;
pub use superseded::merge_superseded;
pub use syllabus::syllabus;

/// `connect`'s answer for a course with no Echo360 tool — no lectures, not a
/// failure.
pub const NO_TOOL: &str = "this course has no Echo360 tool";

/// The refusal for a recording whose copyright settings turn download off,
/// course lecture and embedded video alike; the frontend matches it verbatim.
pub const DOWNLOAD_OFF: &str = "Download is turned off for this video";

pub struct Session {
    /// `https://host` of the Echo360 region the launch landed on.
    pub base: String,
    pub jwt: String,
    play_session: String,
    cf_key_pair_id: String,
    cf_policy: String,
    cf_signature: String,
    cf_tracking: String,
    pub section_id: String,
}

impl Session {
    pub fn cookie_header(&self) -> String {
        format!(
            "ECHO_JWT={}; PLAY_SESSION={}; CloudFront-Key-Pair-Id={}; \
             CloudFront-Policy={}; CloudFront-Signature={}; CloudFront-Tracking2={}",
            self.jwt,
            self.play_session,
            self.cf_key_pair_id,
            self.cf_policy,
            self.cf_signature,
            self.cf_tracking
        )
    }

    pub fn clone_fields(&self) -> Session {
        Session {
            base: self.base.clone(),
            jwt: self.jwt.clone(),
            play_session: self.play_session.clone(),
            cf_key_pair_id: self.cf_key_pair_id.clone(),
            cf_policy: self.cf_policy.clone(),
            cf_signature: self.cf_signature.clone(),
            cf_tracking: self.cf_tracking.clone(),
            section_id: self.section_id.clone(),
        }
    }
}

#[derive(Debug, serde::Serialize, serde::Deserialize, Clone)]
pub struct Lecture {
    pub id: String,
    pub lesson_id: String,
    pub title: String,
    pub date: String,
    /// Whole seconds of capture: lecture time, which leaves out the intro.
    pub duration_seconds: i64,
    /// The capture's length to the millisecond, for the leftover rule
    /// (`intro::leftover`); `None` when Echo360 gave no capture times.
    pub capture_secs: Option<f64>,
    /// The institution's intro as Echo360 states it, the same for every
    /// lecture of a course; `None` when the classroom page could not be read.
    pub echo_intro_secs: Option<f64>,
    /// A room-camera stream alongside the Presenter screen (`second_source_hint`).
    pub has_second_source: bool,
    /// Echo360's copyright settings turn download off (`download_restricted`):
    /// it streams on Echo360 and is never downloaded.
    #[serde(default)]
    pub restrict_download: bool,
}

/// `hd1.mp4` is the Presenter screen, `hd2.mp4` the room camera if any — two
/// files under one media id.
pub type SourceNum = u8;
