//! The driver's start step: a run that is already written goes out to its
//! provider.
//! The thread row decides model, subject and lecture, its link decides the
//! Studio video, then the send runs on a blocking thread.

use sqlx::SqlitePool;

use crate::harness::core::effect::{Runtime, Start};
use crate::harness::store::RunStart;
use crate::harness::tutor::pause::{self, Carried};
use crate::harness::tutor::side;
use crate::harness::tutor::{self, TutorMode};
use crate::harness::{handoff, store};
use crate::harness::{LectureBrief, SendError, SendOptions, StudioBrief};
use crate::runtime::blocking::run as blocking;

use super::proposal_context::{self, Audience, Cards};
use super::{sinks_for, BusMsg};

/// Send a run the consumer has written as `starting`, and tell the
/// consumer how it went (`BusMsg::Sent`): accepted by the provider,
/// withdrawn because the run was stopped or is gone before the provider
/// heard of it, or failed, which the consumer commits as the run's failure
/// so nothing waiting behind it is stranded.
pub(in crate::harness) async fn start(rt: &Runtime, start: Start) {
    let (thread_id, provider, run) = (start.thread_id, start.provider, start.run);
    let outcome = match send(rt, start).await {
        Ok(true) => Sent::Accepted,
        Ok(false) => Sent::Withdrawn,
        Err(Failure::Unsent(e)) => {
            elog!("[oculus] harness send: {e}");
            Sent::Failed(e)
        }
        Err(Failure::Unknown(e)) => {
            elog!("[oculus] harness send: {e}");
            Sent::Unknown(e)
        }
    };
    let _ = rt.bus.send(BusMsg::Sent {
        thread_id,
        provider,
        run,
        outcome,
    });
}

/// How a run's start step ended.
#[derive(Debug)]
pub(in crate::harness) enum Sent {
    /// The provider has the message; its turn will report.
    Accepted,
    /// The run was no longer `starting`, or was asked to stop: the provider
    /// was not called.
    Withdrawn,
    /// The send failed before the provider could hear of it.
    Failed(String),
    /// The write to the provider failed, so whether it has the message is
    /// not known. The run fails the same way; a handoff it carried stays
    /// unconfirmed (`handoff/`).
    Unknown(String),
}

/// The lecture section of a thread's brief, read off its row on every
/// send (chapters can land after the conversation started). Needed
/// before *any* spawn, a rewind's included: the brief binds at start.
/// Chapters are given in lecture time, as `transcript.vtt` and the player
/// count.
pub(super) async fn lecture_brief(
    pool: &SqlitePool,
    row: &store::ThreadRow,
) -> Option<LectureBrief> {
    let l = row.lecture.as_ref()?;
    let chapters = crate::db::store::chapters(pool, &l.id)
        .await
        .unwrap_or_default();
    let intro = crate::db::store::lecture_intro_secs(pool, &l.id)
        .await
        .unwrap_or_default();
    Some(LectureBrief {
        id: l.id.clone(),
        title: l.title.clone(),
        date: l.date.clone(),
        folder: l.folder.clone(),
        has_transcript: l.has_transcript,
        chapters: crate::sources::echo360::timeline::chapters_in_lecture_time(chapters, intro),
    })
}

/// The Studio section of a thread's brief, read off the video's link and
/// folder on every send. `None` for a thread that makes no video, or whose
/// video's folder is gone.
pub(super) async fn studio_brief(pool: &SqlitePool, row: &store::ThreadRow) -> Option<StudioBrief> {
    let link = crate::db::store::studio_link_of_thread(pool, row.id)
        .await
        .ok()
        .flatten()?;
    let child = row.parent_thread_id.is_some();
    StudioBrief::read(&crate::studio::videos::videos_dir(), &link, child)
}

/// Why a start step did not hand its run to the provider.
enum Failure {
    /// The provider heard nothing of it.
    Unsent(String),
    /// The write to the provider failed: it may or may not have the message.
    Unknown(String),
}

impl From<String> for Failure {
    fn from(error: String) -> Self {
        Failure::Unsent(error)
    }
}

/// False when the run was not this start's to send any more.
async fn send(rt: &Runtime, start: Start) -> Result<bool, Failure> {
    let Start {
        thread_id,
        provider,
        run,
        text,
        options: opts,
        model,
        effort,
    } = start;
    let pool = rt.pools.open().await?;
    let row = store::thread(&pool, thread_id).await?;
    // The row, not the payload, decides subject, lecture and video; the
    // run, not the row, decides provider, model and reasoning level, since
    // the chat's selection may have moved on. What that does to a live
    // session is `Harness::ensure`'s call (`manager/transition.rs`).
    let lecture = lecture_brief(&pool, &row).await;
    let studio_brief = studio_brief(&pool, &row).await;
    let permission_mode = crate::harness::requests::store::mode(&pool, thread_id).await?;
    // A chat that makes a Studio video never tutors.
    let tutor_mode = match studio_brief {
        Some(_) => None,
        None => Some(tutor::mode(&pool, thread_id).await?),
    };
    let opts = SendOptions {
        model,
        reasoning_effort: effort,
        permission_mode,
        scope: row.subject_code,
        lecture,
        studio_brief,
        ..opts
    };
    // The session to resume is the run's binding's, the provider's current
    // one in this chat when the run was written.
    let binding = store::bindings::of_run(&pool, run.run_id).await?;
    let mut resume = binding.as_ref().and_then(|b| b.native_session.clone());
    let typed = text;
    // Which cards the prompt lists depends on whether this send reaches the
    // session that heard the binding's earlier runs (`proposal_context`).
    let keeps = {
        let (h, opts) = (rt.harness.clone(), opts.clone());
        blocking(move || Ok(h.keeps_session(thread_id, provider, &opts))).await?
    };
    let audience = Audience {
        binding: binding.map(|b| b.id),
        fresh: resume.is_none() && !keeps,
    };
    let ids = (thread_id, run.run_id);
    let mut ready = run_prompt(&pool, ids, provider, tutor_mode, &typed, &opts, audience).await?;
    // Claim once; recovery below is safe only before the provider heard a
    // prompt. A failed prompt write is uncertain and is never retried.
    if !store::claim_start(&pool, &run).await? {
        return Ok(false);
    }
    let mut recovered = false;
    loop {
        let outgoing = match handoff::store::outgoing(&pool, &run).await? {
            Some(block) => handoff::history::with_block(&block, &ready.text),
            None => ready.text.clone(),
        };
        let (h, sinks) = (rt.harness.clone(), sinks_for(&rt.bus, thread_id, provider));
        let (send_opts, send_resume) = (opts.clone(), resume.clone());
        let sent = blocking(move || {
            Ok(h.send(
                thread_id,
                provider,
                send_resume.as_deref(),
                &send_opts,
                &outgoing,
                &sinks,
            ))
        })
        .await?;
        match sent {
            Ok(()) => break,
            // Any provider whose saved session could not be loaded, once.
            Err(SendError::ResumeFailed(e)) if !recovered => {
                elog!(
                    "[oculus] {}: starting a fresh session after load failed: {e}",
                    provider.label()
                );
                if !handoff::store::restart(&pool, &run, &ready.text).await? {
                    return Ok(false);
                }
                recovered = true;
                resume = None;
                // A new binding and a session that has heard nothing.
                ready = run_prompt(
                    &pool,
                    ids,
                    provider,
                    tutor_mode,
                    &typed,
                    &opts,
                    Audience::NEW,
                )
                .await?;
            }
            Err(SendError::Unsent(e) | SendError::ResumeFailed(e)) => {
                return Err(Failure::Unsent(e))
            }
            Err(SendError::Unknown(e)) => {
                // The agent may be tutoring now, so Chat must still end it.
                if let Some(mode) = tutor_mode.filter(|m| *m != TutorMode::Chat) {
                    note_tutor_mode(&pool, &run, mode).await;
                }
                return Err(Failure::Unknown(e));
            }
        }
    }
    if recovered {
        (super::sink_for(&rt.bus, thread_id, provider))(
            crate::harness::HarnessEvent::SessionRestarted {
                text: format!(
                    "{} started a new session because the saved conversation could not be loaded.",
                    provider.label()
                ),
            },
        );
    }
    if let Err(e) = store::mark_sent(&pool, &run).await {
        elog!("[oculus] harness run {}: {e}", run.run_id);
    }
    if let Some(mode) = tutor_mode {
        note_tutor_mode(&pool, &run, mode).await;
    }
    if let Err(e) = side::store::told(&pool, &run, &ready.sides).await {
        elog!("[oculus] harness run {}: side windows: {e}", run.run_id);
    }
    match pause::accepted(&pool, thread_id, ready.carried).await {
        Ok(Some(paused)) => (super::sink_for(&rt.bus, thread_id, provider))(
            crate::harness::HarnessEvent::TutorPaused { paused },
        ),
        Ok(None) => {}
        Err(e) => elog!("[oculus] harness run {}: tutor pause: {e}", run.run_id),
    }
    proposal_context::accepted(&pool, ready.cards, &run).await?;
    Ok(true)
}

async fn note_tutor_mode(pool: &SqlitePool, run: &RunStart, mode: TutorMode) {
    if let Err(e) = tutor::heard(pool, run, mode).await {
        elog!("[oculus] harness run {}: tutor mode: {e}", run.run_id);
    }
}

/// A run's prompt, and what to settle once its provider has it.
struct Ready {
    text: String,
    cards: Cards,
    carried: Carried,
    /// The side window messages it tells the agent.
    sides: Vec<i64>,
}

/// [`prompt`] for a run, with the skills its send picked named, the Show me
/// line and, unless the chat never tutors (`mode` is None), its tutor mode's
/// lines above it and what they said of a pause.
async fn run_prompt(
    pool: &SqlitePool,
    (thread_id, run_id): (i64, i64),
    provider: crate::harness::Provider,
    mode: Option<TutorMode>,
    typed: &str,
    opts: &SendOptions,
    audience: Audience,
) -> Result<Ready, String> {
    let (text, cards, sides) = prompt(
        pool,
        thread_id,
        typed,
        opts.continuation.as_deref(),
        opts.context.as_deref(),
        audience,
    )
    .await?;
    let text = super::skills::name_picked_skills(provider, &opts.skills, text);
    let text = super::show_me::with_line(super::show_me::on(pool, opts).await, text);
    let (text, carried) = match mode {
        Some(mode) => {
            let ids = (thread_id, run_id);
            super::tutor::with_mode(pool, ids, provider, mode, (typed, opts), text).await?
        }
        None => (text, Carried::Nothing),
    };
    Ok(Ready {
        text,
        cards,
        carried,
        sides,
    })
}

/// What the provider is sent for a run, and the one place its text is
/// finalised. The row keeps only what the student typed; what they had open
/// (a lecture's moment, a notebook) rides the prompt, or the timeline would
/// show it. A continuation's row is its line ("Sync finished — continuing");
/// its prompt is the card's outcome and the agent's own follow-up. Every run,
/// a continuation too, then carries the chat's study sources and what was
/// asked in side windows since the agent was last told, whose ids are
/// returned. "Cards in this thread" comes last, read now (after any click made
/// while it waited) for the session `audience` names.
pub(in crate::harness) async fn prompt(
    pool: &SqlitePool,
    thread_id: i64,
    typed: &str,
    card: Option<&str>,
    context: Option<&str>,
    audience: Audience,
) -> Result<(String, Cards, Vec<i64>), String> {
    let text = match (card, context) {
        (Some(card), _) => super::continuation::prompt(pool, card).await?,
        (None, Some(c)) => {
            format!("{typed}\n\n---\n\n## What the student had open when this was sent\n\n{c}")
        }
        (None, None) => typed.to_string(),
    };
    let sources = super::sources::section(pool, thread_id).await?;
    let untold = side::store::untold(pool, thread_id).await?;
    let sides = side::prompt::section(&untold);
    let cards = proposal_context::read(pool, thread_id, card, audience).await?;
    let text = format!("{text}{sources}{sides}{}", cards.section);
    // Those left out for length are told of too, as a count, so each goes once.
    let told = untold.iter().map(|m| m.id).collect();
    Ok((text, cards, told))
}
