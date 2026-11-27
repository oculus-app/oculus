//! The tutor mode at the edge of the app: the command that changes it, and
//! the lines it puts before a run's prompt, never in the stored row. See
//! docs/harness.md, "A chat can stay in tutor mode".

use sqlx::SqlitePool;
use tauri::State;

use crate::harness::core::{Command, Kind};
use crate::harness::tutor::{self, TutorMode};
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
    Ok(match lines(provider, mode, picked, ended) {
        Some(lines) => format!("{lines}\n\n{prompt}"),
        None => prompt,
    })
}

/// A tutoring run names the skill (unless the student's pick already did) and
/// the mode; a Chat run says a session ended when it `ended` one and the
/// student is not picking the skill again.
fn lines(provider: Provider, mode: TutorMode, picked: bool, ended: bool) -> Option<String> {
    let name = match mode {
        TutorMode::Chat => return (ended && !picked).then(|| ENDED.to_string()),
        TutorMode::Learn => "Learn",
        TutorMode::Practice => "Practice",
    };
    let line = format!(
        "Tutor mode: {name}. The student set this in the app, and it stays until they change \
         it. Carry on this chat's {name} session, or start one if none has begun; after one has \
         finished, wait until they ask for another. Read the skill's files again only if you no \
         longer have them."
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tutoring_run_names_the_skill_and_its_mode() {
        for (mode, name) in [
            (TutorMode::Learn, "Learn"),
            (TutorMode::Practice, "Practice"),
        ] {
            let text = lines(Provider::Codex, mode, false, false).unwrap();
            assert!(text.starts_with("Use the oculus-tutor skill."), "{text}");
            assert!(text.contains(&format!("\nTutor mode: {name}.")), "{text}");
        }
    }

    #[test]
    fn a_picked_skill_is_not_named_twice() {
        let text = lines(Provider::Claude, TutorMode::Learn, true, false).unwrap();
        assert!(text.starts_with("Tutor mode: Learn."), "{text}");
        assert!(!text.contains("Use the"), "{text}");
    }

    #[test]
    fn chat_says_nothing_unless_a_session_just_ended() {
        assert_eq!(lines(Provider::Claude, TutorMode::Chat, false, false), None);
        assert_eq!(
            lines(Provider::Claude, TutorMode::Chat, false, true).as_deref(),
            Some(ENDED)
        );
        assert_eq!(lines(Provider::Claude, TutorMode::Chat, true, true), None);
    }
}
