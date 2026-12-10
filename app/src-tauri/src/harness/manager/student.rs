//! The student's own instructions from Settings → Instructions: how they
//! like to study with an agent, in their words. Kept in the app's state
//! folder (`.oculus/instructions.md`), outside the agents' workspace, so it
//! is the student's to change and no agent is pointed at it; the brief
//! carries its text into every new chat ([`section`]).

use std::path::{Path, PathBuf};

/// The most the brief carries, in characters; Settings caps the field at
/// the same length, so this only bounds a file edited by hand.
pub const MAX_CHARS: usize = 4000;

/// Where the text is kept.
pub fn path(data_dir: &Path) -> PathBuf {
    crate::library::paths::state_dir(data_dir).join("instructions.md")
}

/// The saved text, trimmed; empty when there is none.
pub fn read(data_dir: &Path) -> String {
    std::fs::read_to_string(path(data_dir))
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

/// Saves `text`, or removes the file when it is blank. Written aside and
/// renamed, so a chat starting meanwhile never reads half of it.
pub fn write(data_dir: &Path, text: &str) -> Result<(), String> {
    let path = path(data_dir);
    let text = text.trim();
    if text.is_empty() {
        return match std::fs::remove_file(&path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                Err(format!("{}: {e}", path.display()))
            }
            _ => Ok(()),
        };
    }
    if text.chars().count() > MAX_CHARS {
        return Err(format!(
            "Instructions are limited to {MAX_CHARS} characters."
        ));
    }
    let dir = path.parent().ok_or("no state folder")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let part = path.with_extension("md.part");
    std::fs::write(&part, format!("{text}\n")).map_err(|e| format!("{}: {e}", part.display()))?;
    std::fs::rename(&part, &path).map_err(|e| format!("{}: {e}", path.display()))
}

/// The brief's section for the saved text, or nothing when there is none.
pub fn section(data_dir: &Path) -> String {
    let text = read(data_dir);
    if text.is_empty() {
        return String::new();
    }
    let text: String = text.chars().take(MAX_CHARS).collect();
    format!(
        "\n\n## How this student likes to study\n\n\
         The student wrote this in Settings → Instructions, in their own words. Follow it \
         in how you teach, plan and answer, unless their message asks for something else. \
         It does not change the rules above about files, the sandbox or output.\n\n\
         <student-instructions>\n{text}\n</student-instructions>\n"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blank_text_removes_the_file_and_the_section() {
        let root = crate::test_support::Scratch::new("student-instructions");
        assert_eq!(section(&root), "");

        write(&root, "  I learn best from worked examples first.  \n").unwrap();
        assert_eq!(read(&root), "I learn best from worked examples first.");
        let s = section(&root);
        assert!(s.contains("## How this student likes to study"), "{s}");
        assert!(s.contains("<student-instructions>\nI learn best from worked examples first.\n</student-instructions>"));

        write(&root, "   ").unwrap();
        assert!(!path(&root).exists());
        assert_eq!(section(&root), "");
    }

    #[test]
    fn text_past_the_cap_is_refused() {
        let root = crate::test_support::Scratch::new("student-instructions-cap");
        let long = "a".repeat(MAX_CHARS + 1);
        assert!(write(&root, &long).is_err());
        assert!(!path(&root).exists());
    }
}
