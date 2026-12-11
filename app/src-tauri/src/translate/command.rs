use tauri::State;

use crate::harness::app::HarnessState;
use crate::harness::jobs::{self, Job};
use crate::harness::opencode;
use crate::runtime::blocking::run as blocking;

use super::prompt::{check_size, request, Kind, Mode, INSTRUCTIONS};

/// What a stopped request rejects with.
const STOPPED: &str = "The translation was stopped.";

/// One translation or explanation of `text`. `target` and `learning` are
/// language names; `request_id` is the webview's own id for
/// [`translate_cancel`]. An empty or oversized selection and a job with no
/// model are refused before any turn.
#[tauri::command]
pub async fn translate_selection(
    state: State<'_, HarnessState>,
    request_id: u64,
    text: String,
    mode: Mode,
    kind: Kind,
    target: String,
    learning: String,
) -> Result<String, String> {
    check_size(&text)?;
    if target.trim().is_empty() || learning.trim().is_empty() {
        return Err("Choose both languages in Settings → Translation.".into());
    }
    let message = request(&text, mode, kind, target.trim(), learning.trim());
    let pool = crate::db::store::open_pool().await?;
    let chain = jobs::chain(&pool, Job::Translation).await;
    let harness = state.harness.clone();
    blocking(move || {
        let scope = harness.stop_scope(request_id)?;
        let answered = jobs::try_each(Job::Translation, &chain, |sel| {
            scope.one_turn(sel, INSTRUCTIONS, opencode::TRANSLATE_AGENT, &message)
        })?;
        answered
            .map(|reply| reply.trim().to_string())
            .ok_or_else(|| STOPPED.to_string())
    })
    .await
}

/// Stop `request_id`'s turn, if it is still running; its call rejects with
/// "The translation was stopped." and no fallback model starts.
#[tauri::command]
pub async fn translate_cancel(
    state: State<'_, HarnessState>,
    request_id: u64,
) -> Result<(), String> {
    let h = state.harness.clone();
    blocking(move || {
        h.stop_one_off(request_id);
        Ok(())
    })
    .await
}
