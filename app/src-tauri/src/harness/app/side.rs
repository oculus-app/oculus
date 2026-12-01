//! The side windows at the edge of the app: a send runs one tool-less turn on
//! the agent, model and level the window names (the chat's own until it picks
//! others), outside the chat's own turns, so a window answers while the main
//! chat works and two windows answer at once. The reply arrives whole. See
//! docs/harness.md, "A finished question has a side window".

use tauri::State;

use crate::harness::jobs::JobSelection;
use crate::harness::tutor::side::{prompt, store, Context, SideChat};
use crate::harness::{opencode, store as threads, Provider};
use crate::runtime::blocking::run as blocking;

use super::HarnessState;

/// The longest message a window takes, in characters.
const MESSAGE_CAP: usize = 8000;

/// What a window's turn runs on: the window's own pick, on any agent, or the
/// chat's selection where it has made none. An empty model is that agent's
/// default (`Harness::one_off`).
fn chosen(
    picked: Option<JobSelection>,
    provider: Provider,
    model: Option<String>,
    effort: Option<String>,
) -> JobSelection {
    picked.unwrap_or(JobSelection {
        provider,
        model: model.unwrap_or_default(),
        reasoning_effort: effort,
    })
}

/// Send `text` in `chat`, or with none ask its unanswered message again, and
/// save the reply. `selection` is the window's agent, model and level; none
/// is the chat's. False when the turn was stopped, so nothing came of it; a
/// failed turn is the error. The student's message stays saved either way.
#[tauri::command]
pub async fn tutor_side_ask(
    state: State<'_, HarnessState>,
    chat: SideChat,
    context: Context,
    text: Option<String>,
    selection: Option<JobSelection>,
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
    let selection = chosen(selection, row.provider, row.model, row.effort);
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

#[cfg(test)]
mod tests {
    use super::*;

    const AGENTS: [Provider; 4] = [
        Provider::Claude,
        Provider::Codex,
        Provider::Opencode,
        Provider::Antigravity,
    ];

    #[test]
    fn a_windows_pick_is_what_its_turn_runs_on_whichever_agent_it_names() {
        for provider in AGENTS {
            let picked = JobSelection {
                provider,
                model: "picked-model".into(),
                reasoning_effort: Some("high".into()),
            };
            let turn = chosen(
                Some(picked),
                Provider::Claude,
                Some("chat-model".into()),
                Some("low".into()),
            );
            assert_eq!(turn.provider, provider);
            assert_eq!(turn.model, "picked-model");
            assert_eq!(turn.effort(), Some("high"));
        }
    }

    #[test]
    fn a_window_that_picked_nothing_runs_on_the_chats_selection() {
        for provider in AGENTS {
            let turn = chosen(
                None,
                provider,
                Some("chat-model".into()),
                Some("low".into()),
            );
            assert_eq!(turn.provider, provider);
            assert_eq!(turn.model, "chat-model");
            assert_eq!(turn.effort(), Some("low"));
            // A chat that never chose a model leaves the agent's default.
            let unset = chosen(None, provider, None, None);
            assert_eq!((unset.model.as_str(), unset.effort()), ("", None));
        }
    }

    #[test]
    fn the_command_reads_the_pick_as_the_app_sends_it() {
        let sent = serde_json::json!({
            "provider": "codex", "model": "gpt-6.2-sol", "reasoningEffort": "medium",
        });
        let picked: JobSelection = serde_json::from_value(sent).unwrap();
        assert_eq!(picked.provider, Provider::Codex);
        assert_eq!(picked.effort(), Some("medium"));
        // A model with no level sends none.
        let bare =
            serde_json::json!({ "provider": "antigravity", "model": "", "reasoningEffort": null });
        let picked: JobSelection = serde_json::from_value(bare).unwrap();
        assert_eq!((picked.model.as_str(), picked.effort()), ("", None));
    }
}
