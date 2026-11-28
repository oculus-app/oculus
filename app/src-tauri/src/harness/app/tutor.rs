//! The tutor settings at the edge of the app: the commands that change them,
//! and the lines they put before a run's prompt, never in the stored row. See
//! docs/harness.md, "A chat can stay in tutor mode".

use sqlx::SqlitePool;
use tauri::State;

use crate::harness::core::{Command, Kind};
use crate::harness::tutor::{self, TutorMode, TutorType};
use crate::harness::Provider;

use super::{skills, HarnessState};

/// The skill a Learn or Practice run names (`agents::docs::SKILLS`).
const SKILL: &str = "oculus-tutor";

const ENDED: &str = "Tutor mode is off: the student switched this chat to Chat, so the \
    tutoring session has ended. Answer normally and do not resume it unless they ask.";

/// What the chat's next run is: a chat, or a lesson or practice session.
#[tauri::command]
pub async fn harness_set_tutor_mode(
    state: State<'_, HarnessState>,
    command_id: String,
    thread_id: i64,
    mode: TutorMode,
) -> Result<(), String> {
    let set = state.command(Command {
        id: command_id,
        thread_id: Some(thread_id),
        kind: Kind::SetTutorMode { mode },
    });
    set.await.map(|_| ())
}

/// The question types a tutoring chat may ask from its next run; none is
/// Suggested.
#[tauri::command]
pub async fn harness_set_tutor_types(
    state: State<'_, HarnessState>,
    command_id: String,
    thread_id: i64,
    types: Option<Vec<TutorType>>,
) -> Result<(), String> {
    let set = state.command(Command {
        id: command_id,
        thread_id: Some(thread_id),
        kind: Kind::SetTutorTypes { types },
    });
    set.await.map(|_| ())
}

/// `prompt` under `mode`'s lines, for the run `run_id`. `picked` are the
/// send's skill chips, already named in `prompt` (`typed` is the row's text).
pub(super) async fn with_mode(
    pool: &SqlitePool,
    (thread_id, run_id): (i64, i64),
    provider: Provider,
    mode: TutorMode,
    (typed, picked): (&str, &[String]),
    prompt: String,
) -> Result<String, String> {
    let picked =
        picked.iter().any(|name| name == SKILL) && skills::has_word(typed, &format!("/{SKILL}"));
    let ended = mode == TutorMode::Chat && tutor::left_tutoring(pool, thread_id, run_id).await?;
    let types = match mode {
        TutorMode::Chat => None,
        TutorMode::Learn | TutorMode::Practice => tutor::types(pool, thread_id).await?,
    };
    Ok(
        match lines(provider, mode, types.as_deref(), picked, ended) {
            Some(lines) => format!("{lines}\n\n{prompt}"),
            None => prompt,
        },
    )
}

/// A tutoring run names the skill (unless the student's pick already did), the
/// mode and the question types; a Chat run says a session ended when it
/// `ended` one and the student is not picking the skill again.
fn lines(
    provider: Provider,
    mode: TutorMode,
    types: Option<&[TutorType]>,
    picked: bool,
    ended: bool,
) -> Option<String> {
    let name = match mode {
        TutorMode::Chat => return (ended && !picked).then(|| ENDED.to_string()),
        TutorMode::Learn => "Learn",
        TutorMode::Practice => "Practice",
    };
    let line = format!(
        "Tutor mode: {name}. The student set this in the app, and it stays until they change \
         it. Carry on this chat's {name} session, or start one if none has begun; after one has \
         finished, wait until they ask for another. Read the skill's files again only if you no \
         longer have them.\n{}",
        types_line(types)
    );
    if picked {
        return Some(line);
    }
    let path = crate::agents::skills_dir(&crate::library::paths::data_dir())
        .join(SKILL)
        .join("SKILL.md");
    let invoke = skills::invoke_skill(provider, SKILL, &path);
    Some(format!("{invoke}\n{line}"))
}

/// The `Question types:` line, in the ids the skill and its card use.
fn types_line(types: Option<&[TutorType]>) -> String {
    let Some(types) = types else {
        return "Question types: Suggested. The student has chosen none yet: propose types in \
                a tutor-types block, and pose no question until they press Use these."
            .to_string();
    };
    let names: Vec<&str> = types.iter().map(|t| t.as_str()).collect();
    format!(
        "Question types: {}. The student chose these in the app: every question you pose from \
         now is one of them.",
        names.join(", ")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tutoring_run_names_the_skill_and_its_mode() {
        for (mode, name) in [
            (TutorMode::Learn, "Learn"),
            (TutorMode::Practice, "Practice"),
        ] {
            let text = lines(Provider::Codex, mode, None, false, false).unwrap();
            assert!(text.starts_with("Use the oculus-tutor skill."), "{text}");
            assert!(text.contains(&format!("\nTutor mode: {name}.")), "{text}");
        }
    }

    #[test]
    fn a_picked_skill_is_not_named_twice() {
        let text = lines(Provider::Claude, TutorMode::Learn, None, true, false).unwrap();
        assert!(text.starts_with("Tutor mode: Learn."), "{text}");
        assert!(!text.contains("Use the oculus-tutor"), "{text}");
        assert!(text.contains("\nQuestion types: Suggested."), "{text}");
    }

    #[test]
    fn the_types_line_follows_the_mode_line() {
        let chosen = [TutorType::Choice, TutorType::Multipart];
        for picked in [false, true] {
            let text = lines(
                Provider::Claude,
                TutorMode::Practice,
                Some(&chosen),
                picked,
                false,
            )
            .unwrap();
            let last = text.lines().last().unwrap();
            assert!(
                last.starts_with("Question types: choice, multipart."),
                "{text}"
            );
        }
    }

    #[test]
    fn chat_says_nothing_unless_a_session_just_ended() {
        let chat = |picked, ended| {
            let chosen = [TutorType::Code];
            lines(
                Provider::Claude,
                TutorMode::Chat,
                Some(&chosen),
                picked,
                ended,
            )
        };
        assert_eq!(chat(false, false), None);
        assert_eq!(chat(false, true).as_deref(), Some(ENDED));
        assert_eq!(chat(true, true), None);
    }
}
