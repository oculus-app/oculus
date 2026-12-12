//! Translate a selection (docs/ui.md#translating-a-selection): one tool-less
//! turn on the Translation job's models ([`crate::harness::jobs::Job::Translation`]),
//! answering plain text or markdown. The window's modes, its per-mode cache
//! and the language pickers are the webview's; this is the model call and what
//! the model is told ([`prompt`]).

pub mod command;
pub mod prompt;

pub use prompt::INSTRUCTIONS;
