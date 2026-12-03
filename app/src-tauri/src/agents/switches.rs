//! Which built-in and installed skills the student switched off in Settings
//! → Skills and MCP. The `agent_extras` settings row holds what is off (the harness owns
//! its full shape); this reads only its skill names, so linking can leave an
//! off skill unlinked on every call (sync, thread start, `oculus docs`). A
//! skill the brief names in every turn is locked on.

use std::path::Path;

use super::docs::SKILLS;

/// The `settings` key of what is switched off.
pub const EXTRAS_KEY: &str = "agent_extras";

/// The brief appended to every chat; a skill it names cannot go.
const BRIEF: &str = include_str!("../../templates/HARNESS.template.md");

/// The features that start a chat with a built-in skill, and what the row
/// says about it.
pub const USED_BY: &[(&str, &str)] = &[("oculus-studio", "Studio's New video uses this")];

/// Every built-in skill's name.
pub fn builtin_skills() -> impl Iterator<Item = &'static str> {
    SKILLS.iter().map(|s| s.name)
}

/// The built-in skills the brief names as a whole word: always on.
pub fn locked_skills() -> Vec<&'static str> {
    let word = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
    builtin_skills()
        .filter(|name| {
            BRIEF.match_indices(name).any(|(i, _)| {
                let before = BRIEF[..i].chars().next_back();
                let after = BRIEF[i + name.len()..].chars().next();
                !before.is_some_and(word) && !after.is_some_and(word)
            })
        })
        .collect()
}

/// The built-in skills among `names` that may be off: built in, not locked.
pub fn switchable_off(names: &[String]) -> Vec<String> {
    let locked = locked_skills();
    let mut out: Vec<String> = names
        .iter()
        .filter(|n| builtin_skills().any(|b| b == n.as_str()) && !locked.contains(&n.as_str()))
        .cloned()
        .collect();
    out.sort();
    out.dedup();
    out
}

/// The skill names in a stored row; an absent or unreadable row is none.
pub fn skills_in_row(raw: Option<&str>) -> Vec<String> {
    let Some(v) = raw.and_then(|r| serde_json::from_str::<serde_json::Value>(r).ok()) else {
        return Vec::new();
    };
    v.get("skills")
        .and_then(|s| s.as_array())
        .into_iter()
        .flatten()
        .filter_map(|s| s.as_str().map(str::to_string))
        .collect()
}

/// The skill names that are off in `data_dir`'s own database, built-in,
/// installed or the student's; the linking keeps only what it links. A
/// library with no database has everything on.
pub fn off_skills(data_dir: &Path) -> Vec<String> {
    let database = crate::library::paths::db_path(data_dir);
    let raw = crate::db::store::setting_blocking_at(&database, EXTRAS_KEY);
    skills_in_row(raw.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_skills_the_brief_names_are_locked() {
        let mut locked = locked_skills();
        locked.sort();
        assert_eq!(
            locked,
            vec![
                "oculus-plan",
                "oculus-revision",
                "oculus-tutor",
                "oculus-ui",
                "oculus-widgets"
            ]
        );
        assert_eq!(
            switchable_off(&[
                "oculus-plan".into(),
                "oculus-studio".into(),
                "notes-kit".into(),
                "oculus-studio".into()
            ]),
            vec!["oculus-studio"],
            "a locked or personal name never unlinks anything"
        );
        assert!(USED_BY
            .iter()
            .all(|(n, _)| builtin_skills().any(|b| b == *n)));
        assert_eq!(
            skills_in_row(Some(r#"{"skills":["a",1,"b"],"plugins":[]}"#)),
            vec!["a", "b"]
        );
        assert!(skills_in_row(Some("nope")).is_empty());
        let empty = crate::test_support::Scratch::new("agents-switches-nodb");
        assert!(off_skills(&empty).is_empty(), "no database: all on");
    }
}
