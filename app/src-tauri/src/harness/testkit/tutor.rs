//! A chat's tutor mode and question types on the send path
//! (`harness/tutor.rs`, `app/tutor.rs`): the frames each send writes to its
//! provider, and the row it keeps.

use crate::harness::core::{Command, Kind};
use crate::harness::store;
use crate::harness::tutor::{TutorMode, TutorType};

use super::card_audience::{execution, first_turn, sonnet, turn};
use super::rig::Rig;

const ENDED: &str = "Tutor mode is off";

fn set(rig: &mut Rig, receipt: &str, mode: TutorMode) {
    rig.command(Command {
        id: receipt.into(),
        thread_id: Some(rig.thread),
        kind: Kind::SetTutorMode { mode },
    })
    .unwrap();
}

fn choose(rig: &mut Rig, receipt: &str, types: Option<&[TutorType]>) -> bool {
    rig.command(Command {
        id: receipt.into(),
        thread_id: Some(rig.thread),
        kind: Kind::SetTutorTypes {
            types: types.map(<[TutorType]>::to_vec),
        },
    })
    .is_ok()
}

/// The rewind's commit, once the provider took the turn back.
fn rewind(rig: &Rig, item_id: i64) {
    rig.runtime.block_on(async {
        let mut tx = rig.pool.begin().await.unwrap();
        store::bindings::rewound(
            &mut tx,
            rig.thread,
            item_id,
            crate::harness::providers::capabilities::Rewind::Native,
        )
        .await
        .unwrap();
        store::truncate(&mut tx, rig.thread, item_id).await.unwrap();
        tx.commit().await.unwrap();
    });
}

/// Every run in a tutoring chat names the skill and the mode, the row keeps
/// only the student's words, and going back to Chat ends the session once.
#[test]
fn a_mode_travels_with_each_run_and_its_end_is_said_once() {
    let (mut rig, _) = first_turn();
    let claude = rig.recording("claude-ls");
    set(&mut rig, "learn", TutorMode::Learn);
    turn(&mut rig, &claude, "a", "Teach me limits.");
    turn(&mut rig, &claude, "b", "About 40.");
    set(&mut rig, "practice", TutorMode::Practice);
    turn(&mut rig, &claude, "c", "Drill me.");
    set(&mut rig, "chat", TutorMode::Chat);
    turn(&mut rig, &claude, "d", "What is due?");
    let last = turn(&mut rig, &claude, "e", "Thanks.");
    assert_eq!(execution(&rig, last.run_id), "completed");

    let prompts = rig.prompts();
    for (prompt, mode, typed) in [
        (&prompts[0], "Learn", "Teach me limits."),
        (&prompts[1], "Learn", "About 40."),
        (&prompts[2], "Practice", "Drill me."),
    ] {
        assert!(
            prompt.starts_with("Use the oculus-tutor skill."),
            "{prompt}"
        );
        assert!(prompt.contains(&format!("Tutor mode: {mode}.")), "{prompt}");
        assert!(prompt.contains(typed), "{prompt}");
    }
    assert!(prompts[3].starts_with(ENDED), "{}", prompts[3]);
    assert!(prompts[3].contains("What is due?"), "{}", prompts[3]);
    assert!(prompts[4].starts_with("Thanks."), "{}", prompts[4]);

    let rows: Vec<String> = rig
        .runtime
        .block_on(
            sqlx::query_scalar(
                "SELECT content FROM harness_items WHERE thread_id = ?1 AND kind = 'user'
                  ORDER BY id DESC LIMIT 5",
            )
            .bind(rig.thread)
            .fetch_all(&rig.pool),
        )
        .unwrap();
    assert_eq!(
        rows,
        [
            "Thanks.",
            "What is due?",
            "Drill me.",
            "About 40.",
            "Teach me limits."
        ]
    );
    rig.finish();
}

/// A message that waits behind a turn takes the mode the chat has when it
/// starts.
#[test]
fn a_queued_message_takes_the_mode_in_force_when_it_starts() {
    let (mut rig, _) = first_turn();
    let claude = rig.recording("claude-ls");
    rig.expect_turn(&claude);
    rig.say("a", rig.provider, "First.", &sonnet()).unwrap();
    let queued = rig.say("b", rig.provider, "Second.", &sonnet()).unwrap();
    assert!(queued.queued.is_some(), "it waits");
    set(&mut rig, "learn", TutorMode::Learn);
    rig.expect_turn(&claude);
    for _ in 0..2 {
        for frame in &claude.frames {
            rig.feed(frame);
        }
        rig.drain();
    }
    let prompts = rig.prompts();
    assert!(prompts[0].starts_with("First."), "{}", prompts[0]);
    assert!(prompts[1].contains("Tutor mode: Learn."), "{}", prompts[1]);
    rig.finish();
}

/// Each tutoring run carries the types the chat has when it starts, Suggested
/// until the student chooses; Chat carries none, and a rewind keeps them.
#[test]
fn the_question_types_travel_with_each_tutoring_run() {
    let (mut rig, _) = first_turn();
    let claude = rig.recording("claude-ls");
    set(&mut rig, "learn", TutorMode::Learn);
    turn(&mut rig, &claude, "a", "Teach me limits.");
    let chosen = [TutorType::Numeric, TutorType::Choice];
    assert!(choose(&mut rig, "pick", Some(&chosen)));
    assert!(!choose(&mut rig, "empty", Some(&[])), "refused");
    let accepted = turn(&mut rig, &claude, "b", "Use these question types.");
    rewind(&rig, accepted.item_id);
    turn(&mut rig, &claude, "c", "About 40.");
    assert!(choose(&mut rig, "suggest", None));
    turn(&mut rig, &claude, "d", "Again.");
    set(&mut rig, "chat", TutorMode::Chat);
    turn(&mut rig, &claude, "e", "What is due?");

    let prompts = rig.prompts();
    let line = |prompt: &str| {
        prompt
            .lines()
            .find(|line| line.starts_with("Question types:"))
            .map(str::to_string)
    };
    let says = |i: usize, start: &str| {
        let line = line(&prompts[i]).unwrap_or_default();
        assert!(line.starts_with(start), "{}", prompts[i]);
    };
    says(0, "Question types: Suggested.");
    says(1, "Question types: choice, numeric.");
    says(2, "Question types: choice, numeric.");
    says(3, "Question types: Suggested.");
    assert_eq!(line(&prompts[4]), None, "{}", prompts[4]);
    rig.finish();
}

/// Rewinding past every tutoring turn leaves no session to end; rewinding
/// only the turn that ended one says it again.
#[test]
fn a_rewind_takes_back_what_the_agent_heard_of_the_mode() {
    let (mut rig, _) = first_turn();
    let claude = rig.recording("claude-ls");
    set(&mut rig, "learn", TutorMode::Learn);
    let lesson = turn(&mut rig, &claude, "a", "Teach me limits.");
    set(&mut rig, "chat", TutorMode::Chat);
    let ending = turn(&mut rig, &claude, "b", "Enough.");
    rewind(&rig, ending.item_id);
    turn(&mut rig, &claude, "c", "Enough, again.");
    rewind(&rig, lesson.item_id);
    turn(&mut rig, &claude, "d", "Hello.");

    let prompts = rig.prompts();
    assert!(prompts[1].starts_with(ENDED), "{}", prompts[1]);
    assert!(prompts[2].starts_with(ENDED), "{}", prompts[2]);
    assert!(prompts[3].starts_with("Hello."), "{}", prompts[3]);
    rig.finish();
}
