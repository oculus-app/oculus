//! The side windows on the send path (`harness/tutor/side/`, `app/send.rs`):
//! which run tells the main chat what was asked in them, and when it is told
//! again.

use crate::harness::core::{Command, Kind};
use crate::harness::tutor::side::{store, SideChat};
use crate::harness::{Provider, SendError, SendOptions};

use super::card_audience::{execution, first_turn, turn};
use super::rig::Rig;

const SECTION: &str = "## Asked in side windows";

/// A question's row from the first turn, and a side window's exchange on it.
fn ask_aside(rig: &mut Rig, text: &str) -> SideChat {
    let row = sqlx::query_scalar(
        "SELECT id FROM harness_items WHERE thread_id = ?1 AND kind = 'assistant' LIMIT 1",
    )
    .bind(rig.thread)
    .fetch_one(&rig.pool);
    let chat = SideChat {
        thread_id: rig.thread,
        anchor: rig.runtime.block_on(row).unwrap(),
        question: "q1".into(),
    };
    let saved = async {
        let asked = store::begin(&rig.pool, &chat, "A stem", Some(text)).await?;
        store::reply(&rig.pool, asked.id, "Because.").await
    };
    assert!(rig.runtime.block_on(saved).unwrap());
    chat
}

#[test]
fn the_main_chat_is_told_each_side_message_once_and_again_after_a_rewind() {
    let (mut rig, _) = first_turn();
    let claude = rig.recording("claude-ls");
    ask_aside(&mut rig, "why not zero?");
    let heard = turn(&mut rig, &claude, "a", "Next.");
    turn(&mut rig, &claude, "b", "And next.");
    // With no session to ask, the rewind commits at once.
    let forget =
        sqlx::query("UPDATE harness_bindings SET native_session = NULL").execute(&rig.pool);
    rig.runtime.block_on(forget).unwrap();
    let item_id = heard.item_id;
    rig.command(Command {
        id: "back".into(),
        thread_id: Some(rig.thread),
        kind: Kind::Rewind { item_id },
    })
    .unwrap();
    turn(&mut rig, &claude, "c", "Again.");

    let prompts = rig.prompts();
    let said: Vec<bool> = prompts.iter().map(|p| p.contains(SECTION)).collect();
    assert_eq!(said, [true, false, true], "{prompts:#?}");
    assert!(prompts[0].contains("- Student: why not zero?\n- Side window: Because."));
    rig.finish();
}

#[test]
fn a_send_that_fails_leaves_the_side_messages_to_be_told() {
    let (mut rig, _) = first_turn();
    ask_aside(&mut rig, "why?");
    rig.harness
        .replay_spawn_result(rig.thread, Provider::Codex, |_, _| {
            Err(SendError::Unsent("sign in first".into()))
        });
    let sent = rig
        .say("a", Provider::Codex, "Next.", &SendOptions::default())
        .unwrap();
    rig.drain();
    assert_eq!(execution(&rig, sent.run.unwrap().run_id), "failed");
    let untold = rig.runtime.block_on(store::untold(&rig.pool, rig.thread));
    assert_eq!(untold.unwrap().len(), 2);
    rig.finish();
}
