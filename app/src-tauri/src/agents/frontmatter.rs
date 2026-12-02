//! A `SKILL.md`'s frontmatter, read the one way the composer's skill scan,
//! Settings and the installer all read it. A hand-written subset of YAML:
//! `key: value` pairs, quoted values, indented continuations and `>`/`|`
//! blocks; anything else makes the block unreadable.

use std::collections::HashMap;

/// The `key: value` pairs between a leading `---` and the next `---`. A
/// value may continue on indented lines (joined by a space) and may be
/// quoted, or a `>`/`|` block. None when there is no closed block or a line
/// is neither a pair, a continuation, a comment nor blank.
pub fn frontmatter(text: &str) -> Option<HashMap<String, String>> {
    let mut lines = text.trim_start_matches('\u{feff}').lines();
    if lines.next()?.trim_end() != "---" {
        return None;
    }
    let mut out: HashMap<String, String> = HashMap::new();
    let mut current: Option<String> = None;
    for line in lines {
        let trimmed = line.trim_end();
        if trimmed == "---" || trimmed == "..." {
            return Some(out);
        }
        if trimmed.trim_start().is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if line.starts_with([' ', '\t']) {
            let key = current.as_ref()?;
            let value = out.entry(key.clone()).or_default();
            if !value.is_empty() {
                value.push(' ');
            }
            value.push_str(trimmed.trim());
            continue;
        }
        let (key, value) = trimmed.split_once(':')?;
        let key = key.trim();
        if key.is_empty()
            || !key
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return None;
        }
        let value = value.trim();
        let value = match value {
            ">" | ">-" | "|" | "|-" | ">+" | "|+" => "",
            _ => unquote(value),
        };
        out.insert(key.to_string(), value.to_string());
        current = Some(key.to_string());
    }
    None
}

fn unquote(value: &str) -> &str {
    for q in ['"', '\''] {
        if value.len() >= 2 && value.starts_with(q) && value.ends_with(q) {
            return &value[1..value.len() - 1];
        }
    }
    value
}
