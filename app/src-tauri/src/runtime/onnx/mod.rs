//! Model packs the app's local models share, downloaded at a pinned size and
//! sha256: S1-mini's dictation cleanup is the user (`transcribe::cleanup`).
//! Models are downloaded on request, never bundled.

mod pack;

pub use pack::{
    cancel, delete, download, downloading, is_present, status, Pack, PackFile, Status, CANCELLED,
};
