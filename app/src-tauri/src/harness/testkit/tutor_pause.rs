//! Pause to ask on the send path (`harness/tutor/pause.rs`, `app/send.rs`):
//! what each run is told, when the pause settles, and what waits for it.

use crate::harness::core::decide::steer::PAUSE_WAITS;
use crate::harness::core::{Command, Kind};
use crate::harness::manager::policy::Mode;
use crate::harness::tutor::TutorMode;
use crate::harness::{Provider, SendError, SendOptions};

use super::card_audience::{execution, first_turn, sonnet, turn};
use super::rig::{Recording, Rig};

const LINE: &str = "\nThe student paused:";

fn command(rig: &mut Rig, receipt: &str, kind: Kind) -> Result<(), String> {
    let command = Command {
        id: receipt.into(),
        thread_id: Some(rig.thread),
        kind,
    };
    rig.command(command).map(|_| ())
}

fn learn(rig: &mut Rig) {
    let mode = TutorMode::Learn;
    command(rig, "learn", Kind::SetTutorMode { mode }).unwrap();
}

fn pause(rig: &mut Rig, receipt: &str, paused: bool) {
    command(rig, receipt, Kind::SetTutorPaused { paused }).unwrap();
}

fn stored(rig: &Rig) -> Option<String> {
    let paused = sqlx::query_scalar("SELECT tutor_paused FROM harness_threads WHERE id = ?1")
        .bind(rig.thread)
        .fetch_one(&rig.pool);
    rig.runtime.block_on(paused).unwrap()
}

fn lifting() -> SendOptions {
    SendOptions {
        lift_pause: true,
        ..sonnet()
    }
}

/// A send that ends the pause, answered in full.
fn lift(rig: &mut Rig, recording: &Recording, receipt: &str, text: &str) {
    rig.expect_turn(recording);
    rig.say(receipt, Provider::Claude, text, &lifting())
        .unwrap();
    for frame in &recording.frames {
        rig.feed(frame);
    }
    rig.drain();
}

#[test]
fn a_pause_travels_with_each_run_until_a_send_lifts_it() {
    let (mut rig, _) = first_turn();
    let claude = rig.recording("claude-ls");
    learn(&mut rig);
    turn(&mut rig, &claude, "a", "Teach me limits.");
    pause(&mut rig, "on", true);
    pause(&mut rig, "off", false);
    assert_eq!(stored(&rig), None);
    pause(&mut rig, "again", true);
    assert_eq!(stored(&rig).as_deref(), Some("new"));
    turn(&mut rig, &claude, "b", "Pause to ask");
    assert_eq!(stored(&rig).as_deref(), Some("told"));
    pause(&mut rig, "too-late", false);
    turn(&mut rig, &claude, "c", "What is a limit?");
    lift(&mut rig, &claude, "d", "Continue lesson");
    assert_eq!(stored(&rig), None);
    turn(&mut rig, &claude, "e", "About 40.");

    let prompts = rig.prompts();
    let said: Vec<bool> = prompts.iter().map(|p| p.contains(LINE)).collect();
    assert_eq!(said, [false, true, true, false, false], "{prompts:#?}");
    // The webview hears each change, the run's own included.
    let told: Vec<String> = rig
        .envelopes()
        .iter()
        .map(ToString::to_string)
        .filter(|e| e.contains("tutor_paused"))
        .collect();
    assert_eq!(told.len(), 6, "{told:#?}");
    rig.finish();
}

#[test]
fn a_send_that_fails_leaves_the_chat_paused() {
    let (mut rig, _) = first_turn();
    let claude = rig.recording("claude-ls");
    learn(&mut rig);
    pause(&mut rig, "on", true);
    turn(&mut rig, &claude, "a", "Pause to ask");
    // The student moves to a provider whose session cannot start.
    rig.harness
        .replay_spawn_result(rig.thread, Provider::Codex, |_, _| {
            Err(SendError::Unsent("sign in first".into()))
        });
    let sent = rig
        .say(
            "b",
            Provider::Codex,
            "Continue lesson",
            &SendOptions {
                lift_pause: true,
                ..SendOptions::default()
            },
        )
        .unwrap();
    rig.drain();
    assert_eq!(execution(&rig, sent.run.unwrap().run_id), "failed");
    assert_eq!(stored(&rig).as_deref(), Some("told"));
    rig.finish();
}

/// A steer carries no prompt lines, so a message the running turn must not
/// take for the pause's sake waits for a run of its own.
#[test]
fn a_message_sent_as_a_pause_begins_waits_for_its_own_run() {
    let (mut rig, _) = first_turn();
    let claude = rig.recording("claude-ls");
    learn(&mut rig);
    rig.expect_turn(&claude);
    rig.say("a", Provider::Claude, "Teach me limits.", &sonnet())
        .unwrap();
    rig.drain();
    pause(&mut rig, "on", true);
    let queued = rig
        .command(Command {
            id: "b".into(),
            thread_id: Some(rig.thread),
            kind: Kind::Send {
                provider: Provider::Claude,
                text: "Wait.".into(),
                options: sonnet(),
                mode: Mode::Steer,
            },
        })
        .unwrap();
    let run_id = queued.queued.expect("it waits");
    let now = command(&mut rig, "now", Kind::SteerQueued { run_id });
    assert_eq!(now.unwrap_err(), PAUSE_WAITS);
    assert_eq!(stored(&rig).as_deref(), Some("new"), "the turn heard none");
    rig.expect_turn(&claude);
    for _ in 0..2 {
        for frame in &claude.frames {
            rig.feed(frame);
        }
        rig.drain();
    }
    assert_eq!(stored(&rig).as_deref(), Some("told"));
    let prompts = rig.prompts();
    assert!(!prompts[0].contains(LINE), "{}", prompts[0]);
    assert!(prompts[1].contains(LINE), "{}", prompts[1]);
    rig.finish();
}

#[test]
fn a_rewind_command_ends_the_pause() {
    let (mut rig, _) = first_turn();
    let claude = rig.recording("claude-ls");
    learn(&mut rig);
    pause(&mut rig, "on", true);
    let asked = turn(&mut rig, &claude, "a", "Pause to ask");
    // With no session to ask, the rewind commits at once.
    let forget =
        sqlx::query("UPDATE harness_bindings SET native_session = NULL").execute(&rig.pool);
    rig.runtime.block_on(forget).unwrap();
    let item_id = asked.item_id;
    command(&mut rig, "back", Kind::Rewind { item_id }).unwrap();
    assert_eq!(stored(&rig), None);
    rig.finish();
}
