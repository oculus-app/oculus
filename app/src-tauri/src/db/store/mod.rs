//! The database access every module shares. In the app the frontend writes most
//! rows through tauri-plugin-sql; headless runs write the same rows with the
//! same SQL here. Schema ownership stays with the migrations: a missing
//! database is reported, never created.

mod calendar;
mod content_end;
mod echo_embeds;
mod external_calendars;
mod files;
mod lecture_spans;
mod lectures;
mod pool;
mod runs;
mod studio_exports;
mod studio_videos;
mod subjects;
mod superseded;
#[cfg(test)]
mod tests;

pub use calendar::*;
pub use content_end::*;
pub use echo_embeds::*;
pub use external_calendars::*;
pub use files::*;
pub use lecture_spans::*;
pub use lectures::*;
pub use pool::*;
pub use runs::*;
pub use studio_exports::*;
pub use studio_videos::*;
pub use subjects::*;
pub use superseded::*;
