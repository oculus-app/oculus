//! Study sources at the edge of the app: the command that saves them, and the
//! section they put in a run's prompt, never in the stored row. See
//! docs/harness.md, "A chat can name its sources".

use sqlx::SqlitePool;
use tauri::State;

use crate::harness::core::{Command, Kind};
use crate::harness::sources::{self, ChatSources, Named, SourceSetting};

use super::HarnessState;

/// What the chat's next run is told to draw on.
#[tauri::command]
pub async fn harness_set_sources(
    state: State<'_, HarnessState>,
    command_id: String,
    thread_id: i64,
    sources: ChatSources,
) -> Result<(), String> {
    let set = state.command(Command {
        id: command_id,
        thread_id: Some(thread_id),
        kind: Kind::SetSources { sources },
    });
    set.await.map(|_| ())
}

/// The prompt's section for the chat's sources, read when the run starts;
/// empty when it names none.
pub(super) async fn section(pool: &SqlitePool, thread_id: i64) -> Result<String, String> {
    let named = sources::named(pool, thread_id).await?;
    Ok(named.map_or_else(String::new, |named| text(&named)))
}

fn text(named: &Named) -> String {
    let rest = if named.general { "library" } else { "subject" };
    let rule = match named.setting {
        SourceSetting::Only => "Setting: Only these. Use these and nothing else. If they do not \
             cover what is asked, say what is missing and ask before going further."
            .to_string(),
        SourceSetting::Focus => format!(
            "Setting: Focus on these. Read these first, then the rest of the {rest} where they \
             fall short."
        ),
        // `sources::named` names nothing on the whole subject.
        SourceSetting::Subject => return String::new(),
    };
    let list: String = named
        .paths
        .iter()
        .map(|path| format!("- `{path}`\n"))
        .collect();
    format!(
        "\n\n---\n\n## Study sources for this chat\n\n{rule}\n\n{list}\nThe student set this \
         in the app, so it wins over what their messages say about sources. It holds for this \
         message and anything added while you answer it. A later message without this section \
         has no such limit from the app."
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn named(setting: SourceSetting, general: bool) -> Named {
        Named {
            setting,
            general,
            paths: vec![
                "courses/A/Course/L05 Limits.pdf".into(),
                "courses/A/Course/Week 3/".into(),
            ],
        }
    }

    #[test]
    fn only_lists_the_paths_and_asks_before_going_further() {
        let text = text(&named(SourceSetting::Only, false));
        assert!(
            text.starts_with("\n\n---\n\n## Study sources for this chat\n\nSetting: Only these."),
            "{text}"
        );
        assert!(text.contains("ask before going further"), "{text}");
        assert!(
            text.contains("\n- `courses/A/Course/L05 Limits.pdf`\n- `courses/A/Course/Week 3/`\n"),
            "{text}"
        );
    }

    #[test]
    fn focus_falls_back_to_the_subject_or_in_general_the_library() {
        let subject = text(&named(SourceSetting::Focus, false));
        assert!(subject.contains("the rest of the subject"), "{subject}");
        let general = text(&named(SourceSetting::Focus, true));
        assert!(general.contains("the rest of the library"), "{general}");
        assert!(!general.contains("nothing else"), "{general}");
    }
}
