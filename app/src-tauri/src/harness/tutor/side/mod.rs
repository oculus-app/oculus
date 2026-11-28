//! The `?` side windows: a small chat about one finished question, saved in
//! `tutor_side_messages`. A question is its id and the row of its first block,
//! so a reused id starts a chat of its own. Each send is one tool-less turn
//! (`app/side.rs`) on the chat's agent and model, and the main chat's next prompt
//! carries what it has not been told (`prompt`). A rewind or a delete removes
//! the rows (`store/items.rs`, `store/threads.rs`) and stops the turn. See
//! docs/harness.md, "A finished question has a side window".

pub mod prompt;
pub mod store;

use serde::Deserialize;

/// Which side chat: one question of one thread.
#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SideChat {
    pub thread_id: i64,
    /// The row of the question's first block (`harness_items.id`).
    pub anchor: i64,
    /// The question's id as the tutor wrote it (`q2`).
    pub question: String,
}

/// A question as its card words it.
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Posed {
    pub id: String,
    /// Probe, prediction, check or practice.
    pub kind: String,
    pub stem: String,
    /// Multiple choice only.
    #[serde(default)]
    pub options: Vec<String>,
}

/// How the window's finished question went, as the app shows it.
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// The card's verdict, or `withdrawn` once it counts for nothing.
    pub verdict: String,
    /// Option numbers from 1.
    pub pick: Option<u32>,
    pub correct: Option<u32>,
    pub sure: Option<u32>,
    /// The student's thinking, or their written answer.
    pub answer: Option<String>,
    pub marks: Option<String>,
    pub why: Option<String>,
}

/// What a window's turn is told, read off the thread's cards by the webview.
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    pub question: Posed,
    pub outcome: Outcome,
    /// The question waiting for an answer in the main chat.
    pub open: Option<Posed>,
}
