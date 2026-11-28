//! The side windows at the edge of the app: a send runs one tool-less turn on
//! the chat's agent and model, outside the chat's own turns, so a window
//! answers while the main chat works and two windows answer at once. The reply
//! arrives whole. See docs/harness.md, "A finished question has a side
//! window".

use tauri::State;

use crate::harness::jobs::JobSelection;
use crate::harness::tutor::side::{prompt, store, Context, SideChat};
use crate::harness::{opencode, store as threads};
use crate::runtime::blocking::run as blocking;

use super::HarnessState;

/// The longest message a window takes, in characters.
const MESSAGE_CAP: usize = 8000;

/// Send `text` in `chat`, or with none ask its unanswered message again, and
/// save the reply. False when the turn was stopped, so nothing came of it; a
/// failed turn is the error. The student's message stays saved either way.
#[tauri::command]
pub async fn tutor_side_ask(
    state: State<'_, HarnessState>,
    chat: SideChat,
    context: Context,
    text: Option<String>,
) -> Result<bool, String> {
    let text = text.as_deref().map(str::trim);
    if text.is_some_and(str::is_empty) {
        return Err("write a question first".into());
    }
    if text.is_some_and(|t| t.chars().count() > MESSAGE_CAP) {
        return Err(format!(
            "that message is over {MESSAGE_CAP} characters; shorten it"
        ));
    }
    // Opened first, so a Stop right behind the send finds the turn, and so
    // does a rewind that takes the message once it is saved.
    let scope = state.harness.side_scope(chat.clone())?;
    let pool = crate::db::store::open_pool().await?;
    let row = threads::thread(&pool, chat.thread_id).await?;
    let selection = JobSelection {
        provider: row.provider,
        // Empty: the provider's own default.
        model: row.model.unwrap_or_default(),
        reasoning_effort: row.effort,
    };
    let asked = store::begin(&pool, &chat, &context.question.stem, text).await?;
    let earlier = store::history(&pool, &chat, asked.id).await?;
    let sent = prompt::turn(&context, &earlier, &asked.text);
    let reply = blocking(move || {
        scope.one_turn(
            &selection,
            prompt::INSTRUCTIONS,
            opencode::SIDE_AGENT,
            &sent,
        )
    })
    .await?;
    match reply {
        Some(reply) => store::reply(&pool, asked.id, reply.trim()).await,
        None => Ok(false),
    }
}

/// Stop the reply `chat`'s window is waiting for, if it still is.
#[tauri::command]
pub async fn tutor_side_stop(state: State<'_, HarnessState>, chat: SideChat) -> Result<(), String> {
    let harness = state.harness.clone();
    blocking(move || {
        harness.stop_side(&chat);
        Ok(())
    })
    .await
}
