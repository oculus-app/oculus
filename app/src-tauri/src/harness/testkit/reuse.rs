//! A run's id is taken again once its rows go (a deleted chat, a rewind).
//! Neither what the consumer held of the old run nor its start step, which
//! may still be going, reaches the run that has the id next.

use crate::harness::app::proposal_context::{self, Audience};
use crate::harness::app::send::Sent;
use crate::harness::app::BusMsg;
use crate::harness::core::{Command, Kind};
use crate::harness::handoff::store as handoff;
use crate::harness::manager::policy::Mode;
use crate::harness::store::{self, RunStart};
use crate::harness::{HarnessEvent, Provider, SendOptions};

use super::commands::{command, ended, send, Bench};
use super::rig::Rig;
use super::scenario::Scenario;
use super::steering::bench::{accept, say};

/// A send decided and committed: the run it started.
fn start(bench: &mut Bench, id: &str, text: &str) -> RunStart {
    let (msg, got) = bench.send(id, text);
    bench.play(vec![msg]);
    bench.got(got).unwrap().run.expect("the run starts")
}

/// Delete the bench's chat and make another the bench's, with its first
/// message sent: the run it started, under the deleted run's id.
fn delete_and_send_elsewhere(bench: &mut Bench, old: RunStart) -> RunStart {
    let (delete, deleted) = bench.command("delete", Kind::DeleteThread);
    let (msg, got) = command("next", None, send("second"));
    bench.play(vec![delete, msg]);
    bench.got(deleted).unwrap();
    let sent = bench.got(got).unwrap();
    bench.thread = sent.thread_id;
    let run = sent.run.expect("the run starts");
    assert_eq!(run.run_id, old.run_id, "the id is taken again");
    run
}

fn stop(bench: &mut Bench, id: &str, run: RunStart) {
    let kind = Kind::Stop {
        run_id: Some(run.run_id),
    };
    let (msg, got) = bench.command(id, kind);
    bench.play(vec![msg]);
    bench.got(got).unwrap();
}

fn status(bench: &Bench, run: RunStart) -> String {
    bench
        .runtime
        .block_on(
            sqlx::query_scalar("SELECT execution_status FROM harness_runs WHERE id = ?1")
                .bind(run.run_id)
                .fetch_one(&bench.pool),
        )
        .unwrap()
}

/// The start step's report for `run` of the chat `thread_id`.
fn report(thread_id: i64, run: RunStart, outcome: Sent) -> BusMsg {
    BusMsg::Sent {
        thread_id,
        provider: Provider::Claude,
        run,
        outcome,
    }
}

#[test]
fn a_chat_deleted_before_its_provider_answers_does_not_hold_the_next_send() {
    let mut bench = Bench::new("reuse-delete");
    let old = start(&mut bench, "first", "first");
    delete_and_send_elsewhere(&mut bench, old);
    assert_eq!(
        bench.effects(),
        ["start first", "release Deleted", "start second"]
    );
}

/// Through Claude's recording and the real start step: a chat deleted while
/// its answer streams, then a message in another chat, which reaches the
/// agent and is answered.
#[test]
fn a_chat_deleted_mid_answer_leaves_the_next_chat_answered() {
    let mut scenario = Scenario::recorded("claude-ls").gate("terminal", |f| f["type"] == "result");
    let turn = scenario.fixture.expected_outbound[0].clone();
    scenario.fixture.expected_outbound.push(turn);
    let frames = scenario.frames.clone();
    let mut rig = Rig::start(scenario);
    rig.open();
    rig.until("terminal");
    let first = rig.thread;
    let old = open_run(&rig, first);

    // Made first: the rig copies the first chat's mode onto it.
    let (other, mut agent) = rig.second_chat();
    let delete = Kind::DeleteThread;
    rig.command(command_of("delete", first, delete)).unwrap();
    let sent = rig.command(command_of("next", other, send("Replay request")));
    let new = sent.unwrap().run.expect("the run starts");
    assert_eq!(Some(new.run_id), old, "the id is taken again");
    rig.drain();
    assert_eq!(rig.writes().len(), 2, "both messages reached an agent");

    for frame in &frames {
        (agent.inbound)(frame);
    }
    rig.drain();
    let done: String = rig
        .runtime
        .block_on(
            sqlx::query_scalar("SELECT execution_status FROM harness_runs WHERE id = ?1")
                .bind(new.run_id)
                .fetch_one(&rig.pool),
        )
        .unwrap();
    assert_eq!(done, "completed");
    rig.finish();
}

fn command_of(id: &str, thread: i64, kind: Kind) -> Command {
    Command {
        id: id.into(),
        thread_id: Some(thread),
        kind,
    }
}

fn open_run(rig: &Rig, thread: i64) -> Option<i64> {
    let open = store::queue::open(&rig.pool, thread);
    let open = rig.runtime.block_on(open).unwrap();
    open.map(|open| open.run.run_id)
}

#[test]
fn a_stop_of_a_deleted_run_does_not_swallow_the_next_runs_stop() {
    let mut bench = Bench::new("reuse-stop");
    let old = start(&mut bench, "first", "first");
    accept(&mut bench, old, "1");
    stop(&mut bench, "stop-1", old);
    let new = delete_and_send_elsewhere(&mut bench, old);
    bench.clear();
    accept(&mut bench, new, "2");
    assert!(bench.effects().is_empty(), "nobody stopped this one");
    stop(&mut bench, "stop-2", new);
    assert_eq!(bench.effects(), ["interrupt"]);
}

#[test]
fn a_restart_steer_of_a_deleted_run_does_not_swallow_the_next_runs() {
    let mut bench = Bench::new("reuse-steer");
    bench.steer_by(false, true);
    let old = start(&mut bench, "first", "first");
    accept(&mut bench, old, "1");
    say(&mut bench, "steer-1", "correction", Mode::Steer).unwrap();
    let new = delete_and_send_elsewhere(&mut bench, old);
    bench.clear();
    accept(&mut bench, new, "2");
    say(&mut bench, "steer-2", "correction", Mode::Steer).unwrap();
    assert_eq!(bench.effects(), ["interrupt"]);
}

/// Text still waiting for its draft write belonged to the deleted chat.
#[test]
fn a_deleted_runs_streamed_text_does_not_reach_the_next_run() {
    let mut bench = Bench::new("reuse-draft");
    let old = start(&mut bench, "first", "first");
    accept(&mut bench, old, "1");
    let delta = |text: &str| HarnessEvent::AssistantDelta {
        text: text.into(),
        item: None,
    };
    let said = bench.session(delta("private to the deleted chat"));
    bench.play(vec![said]);
    let new = delete_and_send_elsewhere(&mut bench, old);
    accept(&mut bench, new, "2");
    let said = bench.session(delta("new text"));
    bench.play(vec![said]);
    let draft: String = bench
        .runtime
        .block_on(
            sqlx::query_scalar("SELECT text FROM harness_stream_drafts WHERE run_id = ?1")
                .bind(new.run_id)
                .fetch_one(&bench.pool),
        )
        .unwrap();
    assert_eq!(draft, "new text");
}

/// A deleted chat's start step may report long after: a CLI can take a
/// minute. Its report says nothing about the run that has the id now.
#[test]
fn a_late_report_for_a_deleted_run_leaves_the_next_runs_handoff() {
    let mut bench = Bench::new("reuse-late-delete");
    let first = bench.thread;
    let old = start(&mut bench, "first", "first");
    let new = delete_and_send_elsewhere(&mut bench, old);
    let pending = sqlx::query(
        "INSERT INTO harness_handoffs
           (thread_id, run_id, to_binding_id, kind, covered_from, covered_to, items, omitted,
            bytes, status)
         VALUES (?1, ?2, ?3, 'full', 1, 1, '[]', 0, 0, 'pending')",
    )
    .bind(bench.thread)
    .bind(new.run_id)
    .bind(new.binding_id)
    .execute(&bench.pool);
    bench.runtime.block_on(pending).unwrap();
    bench.play(vec![report(first, old, Sent::Failed("gone".into()))]);
    let handoff: String = bench
        .runtime
        .block_on(sqlx::query_scalar("SELECT status FROM harness_handoffs").fetch_one(&bench.pool))
        .unwrap();
    assert_eq!(handoff, "pending");
}

/// The same in one chat: a turn can end before its start step reports, and
/// an edit then asks again under the removed run's id.
#[test]
fn a_late_report_for_a_rewound_run_does_not_end_the_edits_run() {
    let mut bench = Bench::new("reuse-late-rewind");
    let old = start(&mut bench, "first", "first");
    let question: i64 = bench.count("SELECT MAX(id) FROM harness_items WHERE kind = 'user'");
    let over = bench.app(ended("completed"));
    let edit = Kind::EditResend {
        item_id: question,
        text: "again".into(),
        options: SendOptions::default(),
        provider: None,
    };
    let (edited, sent) = bench.command("edit", edit);
    bench.play(vec![over, edited]);
    let new = bench.got(sent).unwrap().run.expect("the edit's run");
    assert_eq!(new.run_id, old.run_id, "the id is taken again");
    assert_eq!(bench.effects(), ["start first", "start again"]);

    let late = report(bench.thread, old, Sent::Failed("too late".into()));
    bench.play(vec![late]);
    assert_eq!(status(&bench, new), "starting");
    assert_eq!(
        bench.count("SELECT COUNT(*) FROM harness_items WHERE kind = 'error'"),
        0
    );
}

/// The old start step cannot take the run that has its run's id now, nor
/// mark it as sent.
#[test]
fn a_start_step_cannot_claim_the_run_that_took_its_runs_id() {
    let mut bench = Bench::new("reuse-claim");
    let old = start(&mut bench, "first", "first");
    let new = delete_and_send_elsewhere(&mut bench, old);
    let claim = |run: RunStart| {
        bench
            .runtime
            .block_on(store::claim_start(&bench.pool, &run))
            .unwrap()
    };
    assert!(!claim(old));
    assert_eq!(status(&bench, new), "starting");
    assert!(claim(new));
    bench
        .runtime
        .block_on(store::mark_sent(&bench.pool, &old))
        .unwrap();
    assert_eq!(
        bench.count(
            "SELECT COUNT(*) FROM harness_runs r JOIN harness_attempts a ON a.run_id = r.id
              WHERE r.started_at IS NOT NULL OR a.started_at IS NOT NULL"
        ),
        0
    );
}

/// The old start step's handoff read, once a run in another chat has its
/// run's id and a handoff of its own: none of that chat's history.
#[test]
fn a_start_step_does_not_read_the_handoff_of_the_run_that_took_its_runs_id() {
    let mut bench = Bench::new("reuse-handoff");
    let old = start(&mut bench, "first", "first");
    let new = delete_and_send_elsewhere(&mut bench, old);
    let pending = sqlx::query(
        "INSERT INTO harness_handoffs
           (thread_id, run_id, to_binding_id, kind, covered_from, covered_to, items, omitted,
            bytes, status)
         VALUES (?1, ?2, ?3, 'full', 1, 1, '[]', 0, 0, 'pending')",
    )
    .bind(bench.thread)
    .bind(new.run_id)
    .bind(new.binding_id)
    .execute(&bench.pool);
    bench.runtime.block_on(pending).unwrap();
    let outgoing = |run: RunStart| {
        let read = handoff::outgoing(&bench.pool, &run);
        bench.runtime.block_on(read).unwrap()
    };
    assert_eq!(outgoing(old), None);
    assert!(outgoing(new).is_some(), "the new run keeps its own");
}

/// The old start step's Antigravity restart cannot rebind the run that has
/// its run's id now.
#[test]
fn a_start_step_cannot_restart_the_run_that_took_its_runs_id() {
    let mut bench = Bench::new("reuse-restart");
    let old = start(&mut bench, "first", "first");
    let new = delete_and_send_elsewhere(&mut bench, old);
    let claimed = store::claim_start(&bench.pool, &new);
    assert!(bench.runtime.block_on(claimed).unwrap());
    let restart = handoff::restart(&bench.pool, &old, "first");
    assert!(!bench.runtime.block_on(restart).unwrap());
    let binding = bench.count(&format!(
        "SELECT binding_id FROM harness_runs WHERE id = {}",
        new.run_id
    ));
    assert_eq!(binding, new.binding_id);
}

/// A turn can settle and be rewound before its start step marks the cards
/// it listed, and the edit's run takes its id: the card stays untold.
#[test]
fn a_rewound_runs_start_step_does_not_mark_a_card_told_by_the_edits_run() {
    let mut bench = Bench::new("reuse-cards");
    start(&mut bench, "first", "first");
    let over = bench.app(ended("completed"));
    bench.play(vec![over]);
    let state = r#"{"title":"Week 3","task":"Summarise week 3","job":{"phase":"complete","result":"DFAs"}}"#;
    let card = sqlx::query(
        "INSERT INTO chat_proposals
           (item_id, block, thread_id, kind, status, state, initial_state)
         SELECT MAX(id), 0, ?1, 'Subagent', 'created', ?2, ?2 FROM harness_items",
    )
    .bind(bench.thread)
    .bind(state)
    .execute(&bench.pool);
    bench.runtime.block_on(card).unwrap();

    let old = start(&mut bench, "second", "second");
    let listed = cards(&bench);
    let over = bench.app(ended("completed"));
    let edit = Kind::EditResend {
        item_id: old.item_id,
        text: "again".into(),
        options: SendOptions::default(),
        provider: None,
    };
    let (edited, sent) = bench.command("edit", edit);
    bench.play(vec![over, edited]);
    let new = bench.got(sent).unwrap().run.expect("the edit's run");
    assert_eq!(new.run_id, old.run_id, "the id is taken again");

    let told = |bench: &Bench| {
        let read = sqlx::query_scalar("SELECT told_run_id FROM chat_proposals");
        let told: Option<i64> = bench.runtime.block_on(read.fetch_one(&bench.pool)).unwrap();
        told
    };
    let mark = proposal_context::accepted(&bench.pool, listed, &old);
    bench.runtime.block_on(mark).unwrap();
    assert_eq!(told(&bench), None);
    let mark = proposal_context::accepted(&bench.pool, cards(&bench), &new);
    bench.runtime.block_on(mark).unwrap();
    assert_eq!(told(&bench), Some(new.run_id));
}

/// The cards the bench chat's next prompt lists, for a session that has
/// heard nothing.
fn cards(bench: &Bench) -> proposal_context::Cards {
    let read = proposal_context::read(&bench.pool, bench.thread, None, Audience::NEW);
    bench.runtime.block_on(read).unwrap()
}
