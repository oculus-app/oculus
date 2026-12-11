//! Show me, the student's switch for whether an answer shows the slide and
//! lecture clips it rests on: the line it puts before a run's prompt when it
//! is on, never in the stored row. The chat instructions ("Showing a slide or
//! a lecture clip") read a message with no line as off, so the agent never
//! decides by itself. See docs/harness.md, "Show me is the student's switch".

use sqlx::SqlitePool;

use crate::harness::SendOptions;

/// The `settings` row the app keeps the switch in (`showMeStore.ts`): `on`,
/// else off, so a new install is off.
const KEY: &str = "chat.showMe";

/// The most an answer shows; the app draws any more as chips
/// (`course/cap.ts`).
const SLIDES: usize = 1;
const CLIPS: usize = 3;

/// Whether this run shows: the value its send carried, else the saved one
/// (a card's continuation, or a send made before the app read the switch).
pub(super) async fn on(pool: &SqlitePool, opts: &SendOptions) -> bool {
    if let Some(on) = opts.show_me {
        return on;
    }
    match crate::db::store::setting(pool, KEY).await {
        Ok(saved) => saved.as_deref() == Some("on"),
        Err(e) => {
            elog!("[oculus] show me: {e}");
            false
        }
    }
}

/// `prompt` under the switch's line when it is on; as it is when off, which
/// the instructions spell out, so no run carries an off line. A slash command
/// stays first, as its CLI reads it (`handoff/store.rs`).
pub(super) fn with_line(on: bool, prompt: String) -> String {
    if !on || prompt.trim_start().starts_with('/') {
        return prompt;
    }
    format!(
        "Show me: on. The student turned this on in the app. Show what the answer rests on as \
         pictures (\"Showing a slide or a lecture clip\"): at most {SLIDES} slide and up to \
         {CLIPS} lecture clips; cite everything else as chips. If none of their slides or \
         lectures cover the question, say so in one sentence, then answer in text; never show \
         the nearest clip instead.\n\n{prompt}"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn on_puts_its_line_first_and_off_leaves_the_prompt_alone() {
        let on = with_line(true, "Why is partition O(n)?".into());
        assert!(on.starts_with("Show me: on."), "{on}");
        assert!(on.ends_with("\n\nWhy is partition O(n)?"), "{on}");
        assert_eq!(with_line(false, "Why?".into()), "Why?");
    }

    #[test]
    fn a_slash_command_stays_first() {
        for on in [true, false] {
            assert_eq!(with_line(on, "/compact".into()), "/compact");
        }
    }

    #[test]
    fn on_caps_the_pictures_and_says_when_nothing_matches() {
        let on = with_line(true, String::new());
        assert!(
            on.contains("at most 1 slide and up to 3 lecture clips"),
            "{on}"
        );
        assert!(on.contains("say so in one sentence"), "{on}");
    }

    /// The chat instructions' rule for pictures follows the line: off
    /// unless a message carries it or asks to see, and no judgement or
    /// standing preference of the agent's own.
    #[test]
    fn the_chat_instructions_follow_the_switch() {
        let brief = include_str!("../../../templates/HARNESS.template.md");
        let start = brief.find("### Showing a slide or a lecture clip").unwrap();
        let rest = &brief[start + 4..];
        let rule = rest[..rest.find("\n### ").unwrap()]
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        for said in [
            "No `Show me:` line: Show me is off",
            "whatever an earlier message's line said",
            "show no slide or clip",
            "that message itself asks to see one",
            "`Show me: on.`",
            "say so in one sentence",
            "does not change it",
        ] {
            assert!(rule.contains(said), "the rule lacks {said:?}: {rule}");
        }
        assert_eq!(
            rule.matches("at most one slide and up to three clips")
                .count(),
            2,
            "both states cap the pictures: {rule}"
        );
        for gone in [
            "Answer with these defaults",
            "beats them",
            "one line in `TASTE.md`",
        ] {
            assert!(!rule.contains(gone), "the rule still says {gone:?}");
        }
    }

    #[tokio::test]
    async fn a_send_without_the_switch_reads_the_saved_one() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::query("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            .execute(&pool)
            .await
            .unwrap();
        let none = SendOptions::default();
        assert!(!on(&pool, &none).await, "a new install is off");
        crate::db::store::set_setting(&pool, KEY, "on")
            .await
            .unwrap();
        assert!(on(&pool, &none).await);
        let carried = SendOptions {
            show_me: Some(false),
            ..SendOptions::default()
        };
        assert!(!on(&pool, &carried).await, "the send's own value wins");
    }
}
