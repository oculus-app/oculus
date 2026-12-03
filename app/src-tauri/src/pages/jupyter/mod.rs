//! A Jupyter notebook (`.ipynb`, nbformat 4) as markdown for agents
//! (`oculus read`): markdown cells as written; code cells fenced in the
//! kernel's language under `In [n]:`; text outputs (streams, results'
//! `text/plain`, error tracebacks with their ANSI colours stripped) in plain
//! fences; pictures as a one-line note; an HTML output by its `text/plain`
//! alternative, else left out. Nothing runs. An older notebook is refused
//! plainly. The app's viewer reads the JSON itself (docs/viewers.md).

#[cfg(test)]
mod tests;

use serde_json::Value;

/// A Jupyter notebook by name, in any case.
pub fn is_jupyter(rel: &str) -> bool {
    rel.to_ascii_lowercase().ends_with(".ipynb")
}

/// `bytes` (the notebook named `name`) as markdown, or a sentence saying why
/// not.
pub fn markdown(name: &str, bytes: &[u8]) -> Result<String, String> {
    let unreadable = || format!("{name} isn't a Jupyter notebook Oculus can read.");
    let notebook: Value = serde_json::from_slice(bytes).map_err(|_| unreadable())?;
    let version = notebook
        .get("nbformat")
        .and_then(Value::as_u64)
        .ok_or_else(unreadable)?;
    if version < 4 {
        return Err(format!(
            "{name} is a version {version} notebook; open it in Jupyter to upgrade it."
        ));
    }
    let language = language(&notebook);
    let cells = notebook
        .get("cells")
        .and_then(Value::as_array)
        .ok_or_else(unreadable)?;
    let blocks: Vec<String> = cells
        .iter()
        .filter_map(|cell| cell_markdown(cell, &language))
        .collect();
    Ok(blocks.join("\n\n") + "\n")
}

/// The kernel's language, for the code fences.
fn language(notebook: &Value) -> String {
    let metadata = notebook.get("metadata");
    let pick = |path: [&str; 2]| {
        metadata
            .and_then(|m| m.get(path[0]))
            .and_then(|m| m.get(path[1]))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };
    pick(["kernelspec", "language"])
        .or_else(|| pick(["language_info", "name"]))
        .unwrap_or_default()
}

/// A multiline field: one string, or the list of lines nbformat writes.
fn text_of(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(lines)) => lines.iter().filter_map(Value::as_str).collect(),
        _ => String::new(),
    }
}

fn cell_markdown(cell: &Value, language: &str) -> Option<String> {
    let source = text_of(cell.get("source"));
    match cell.get("cell_type").and_then(Value::as_str)? {
        "markdown" => Some(source.trim_end().to_string()).filter(|s| !s.is_empty()),
        "raw" => (!source.trim().is_empty()).then(|| fenced(&source, "")),
        "code" => {
            let count = cell
                .get("execution_count")
                .and_then(Value::as_u64)
                .map_or(" ".to_string(), |n| n.to_string());
            let mut parts = vec![format!("In [{count}]:"), fenced(&source, language)];
            let outputs = cell.get("outputs").and_then(Value::as_array);
            parts.extend(outputs.into_iter().flatten().filter_map(output_markdown));
            Some(parts.join("\n\n"))
        }
        _ => None,
    }
}

fn output_markdown(output: &Value) -> Option<String> {
    match output.get("output_type").and_then(Value::as_str)? {
        "stream" => Some(fenced(&text_of(output.get("text")), "")),
        "error" => {
            let traceback = output
                .get("traceback")
                .and_then(Value::as_array)
                .map(|lines| {
                    lines
                        .iter()
                        .filter_map(Value::as_str)
                        .collect::<Vec<_>>()
                        .join("\n")
                })
                .filter(|t| !t.trim().is_empty())
                .unwrap_or_else(|| {
                    let field = |k: &str| output.get(k).and_then(Value::as_str).unwrap_or("");
                    format!("{}: {}", field("ename"), field("evalue"))
                });
            Some(fenced(&strip_ansi(&traceback), ""))
        }
        "execute_result" | "display_data" => {
            let data = output.get("data")?.as_object()?;
            let label = output
                .get("execution_count")
                .and_then(Value::as_u64)
                .map(|n| format!("Out [{n}]:\n\n"))
                .unwrap_or_default();
            let picture = data.keys().find(|k| k.starts_with("image/"));
            let body = if let Some(kind) = picture {
                format!("[figure: {kind}]")
            } else if let Some(text) = data.get("text/plain") {
                fenced(&strip_ansi(&text_of(Some(text))), "")
            } else {
                text_of(Some(data.get("text/markdown")?))
                    .trim_end()
                    .to_string()
            };
            Some(label + &body)
        }
        _ => None,
    }
}

/// `text` in a fence longer than any backtick run inside it.
fn fenced(text: &str, language: &str) -> String {
    let mut longest = 0;
    let mut run = 0;
    for c in text.chars() {
        run = if c == '`' { run + 1 } else { 0 };
        longest = longest.max(run);
    }
    let fence = "`".repeat((longest + 1).max(3));
    format!(
        "{fence}{language}\n{}\n{fence}",
        text.trim_end_matches('\n')
    )
}

/// `text` without terminal escape sequences: CSI (colours, cursor moves),
/// OSC (titles, links) and two-character escapes.
fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\u{1b}' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('[') => {
                for c in chars.by_ref() {
                    if ('\u{40}'..='\u{7e}').contains(&c) {
                        break;
                    }
                }
            }
            Some(']') => {
                while let Some(c) = chars.next() {
                    if c == '\u{7}' {
                        break;
                    }
                    if c == '\u{1b}' && chars.peek() == Some(&'\\') {
                        chars.next();
                        break;
                    }
                }
            }
            _ => {}
        }
    }
    out
}
