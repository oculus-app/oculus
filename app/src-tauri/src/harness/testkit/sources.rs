//! A chat's study sources on the send path (`harness/sources.rs`,
//! `app/sources.rs`): the section a plain send, a lecture moment and a card's
//! continuation carry, and the row each send keeps.

use crate::harness::core::{Command, Kind};
use crate::harness::sources::{ChatSources, Source, SourceSetting};
use crate::harness::SendOptions;

use super::card_audience::{first_turn, sonnet, turn};
use super::continuation::{prompt_for, seed_card};
use super::rig::Rig;

const HEADING: &str = "## Study sources for this chat";
const FILE: &str = "courses/COMP1/Course/L05.pdf";

/// A file the rig's chat, which has no subject, can name.
fn add_file(rig: &Rig) {
    rig.runtime
        .block_on(
            sqlx::raw_sql(
                "INSERT INTO subjects (id, code, name) VALUES (1, 'COMP1', 'a');
                 INSERT INTO files (id, subject_id, filename, relative_path, file_type)
                   VALUES (10, 1, 'L05.pdf', 'courses/COMP1/Course/L05.pdf', 'pdf');",
            )
            .execute(&rig.pool),
        )
        .unwrap();
}

fn set(rig: &mut Rig, receipt: &str, setting: SourceSetting) {
    let sources = ChatSources {
        setting,
        items: vec![Source {
            file_id: Some(10),
            path: FILE.into(),
        }],
    };
    rig.command(Command {
        id: receipt.into(),
        thread_id: Some(rig.thread),
        kind: Kind::SetSources { sources },
    })
    .unwrap();
}

/// Every run of a chat naming sources carries them after the student's words,
/// the row keeps only the words, and the whole subject sends nothing.
#[test]
fn a_send_carries_the_sources_until_the_chat_returns_to_the_whole_subject() {
    let (mut rig, _) = first_turn();
    add_file(&rig);
    let claude = rig.recording("claude-ls");
    set(&mut rig, "only", SourceSetting::Only);
    turn(&mut rig, &claude, "a", "Explain limits.");
    set(&mut rig, "focus", SourceSetting::Focus);
    turn(&mut rig, &claude, "b", "And continuity?");
    set(&mut rig, "subject", SourceSetting::Subject);
    turn(&mut rig, &claude, "c", "Thanks.");

    let prompts = rig.prompts();
    for (prompt, typed, setting) in [
        (&prompts[0], "Explain limits.", "Setting: Only these."),
        (&prompts[1], "And continuity?", "Setting: Focus on these."),
    ] {
        assert!(
            prompt.starts_with(&format!("{typed}\n\n---\n\n{HEADING}\n\n{setting}")),
            "{prompt}"
        );
        assert!(prompt.contains(&format!("- `{FILE}`")), "{prompt}");
    }
    assert!(!prompts[2].contains(HEADING), "{}", prompts[2]);

    let rows: Vec<String> = rig
        .runtime
        .block_on(
            sqlx::query_scalar(
                "SELECT content FROM harness_items WHERE thread_id = ?1 AND kind = 'user'
                  ORDER BY id DESC LIMIT 3",
            )
            .bind(rig.thread)
            .fetch_all(&rig.pool),
        )
        .unwrap();
    assert_eq!(rows, ["Thanks.", "And continuity?", "Explain limits."]);
    rig.finish();
}

/// What the student had open comes first, then the sources.
#[test]
fn a_lecture_moment_keeps_the_sources_after_it() {
    let (mut rig, _) = first_turn();
    add_file(&rig);
    let claude = rig.recording("claude-ls");
    set(&mut rig, "only", SourceSetting::Only);
    rig.expect_turn(&claude);
    let moment = SendOptions {
        context: Some("At 12:40, on the squeeze theorem.".into()),
        ..sonnet()
    };
    rig.say("a", rig.provider, "What is this?", &moment)
        .unwrap();
    for frame in &claude.frames {
        rig.feed(frame);
    }
    rig.drain();

    let prompt = &rig.prompts()[0];
    let open = prompt.find("## What the student had open").unwrap();
    let sources = prompt.find(HEADING).unwrap();
    assert!(open < sources, "{prompt}");
    rig.finish();
}

/// A continuation's prompt is the card's, and still carries the sources, ahead
/// of the cards in the thread.
#[test]
fn a_continuation_carries_the_sources() {
    let (mut rig, _) = first_turn();
    add_file(&rig);
    set(&mut rig, "only", SourceSetting::Only);
    let prompt = rig.runtime.block_on(async {
        let card = seed_card(&rig.pool, rig.thread).await;
        prompt_for(&rig.pool, rig.thread, &card).await
    });
    let sources = prompt.find(HEADING).expect(&prompt);
    assert!(prompt.contains(&format!("- `{FILE}`")), "{prompt}");
    if let Some(cards) = prompt.find("## Cards in this thread") {
        assert!(sources < cards, "{prompt}");
    }
    rig.finish();
}
