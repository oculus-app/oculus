//! The one reader of MCP server config. Config holds secrets in `env`,
//! `args`, `headers` and URL paths and queries, so an entry is cut down here,
//! where it is parsed, to its transport and a command's file name or a URL's
//! host. Nothing else from a config file leaves this module: not in a
//! `Serialize` struct, an error string or `elog!`.

use std::path::Path;

use serde_json::Value;

#[derive(serde::Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Transport {
    Command,
    Remote,
}

/// What may be shown of one server.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct McpEntry {
    pub transport: Transport,
    /// A command's file name (`uvx`) or a URL's host (`mcp.example.com`).
    pub runs: Option<String>,
}

/// One server's config, cut down; `None` when it is switched off in the
/// file (`enabled: false` or `disabled: true`) or names no transport.
pub fn entry(v: &Value) -> Option<McpEntry> {
    if v.get("enabled").and_then(Value::as_bool) == Some(false)
        || v.get("disabled").and_then(Value::as_bool) == Some(true)
    {
        return None;
    }
    let command = match v.get("command") {
        Some(Value::String(c)) => Some(c.as_str()),
        // opencode's form: the command and its arguments in one array.
        Some(Value::Array(parts)) => parts.first().and_then(Value::as_str),
        _ => None,
    };
    if let Some(command) = command.filter(|c| !c.trim().is_empty()) {
        return Some(McpEntry {
            transport: Transport::Command,
            runs: command_name(command),
        });
    }
    let url = ["url", "serverUrl", "httpUrl"]
        .iter()
        .find_map(|k| v.get(*k).and_then(Value::as_str));
    if let Some(url) = url {
        return Some(McpEntry {
            transport: Transport::Remote,
            runs: host(url),
        });
    }
    match v.get("type").and_then(Value::as_str) {
        Some("stdio" | "local") => Some(McpEntry {
            transport: Transport::Command,
            runs: None,
        }),
        Some("http" | "sse" | "streamable-http" | "remote" | "ws") => Some(McpEntry {
            transport: Transport::Remote,
            runs: None,
        }),
        _ => None,
    }
}

/// Every server in a `{ name: config }` object, cut down, in file order.
pub fn entries(map: Option<&Value>) -> Vec<(String, McpEntry)> {
    let Some(map) = map.and_then(Value::as_object) else {
        return Vec::new();
    };
    map.iter()
        .filter_map(|(name, v)| entry(v).map(|e| (name.clone(), e)))
        .collect()
}

/// The file name of the program a command runs. Only the first word: a
/// command written with its arguments in one string keeps none of them, and
/// a first word that sets a variable is not shown at all.
fn command_name(command: &str) -> Option<String> {
    let trimmed = command.trim();
    let first = if Path::new(trimmed).is_file() {
        trimmed
    } else {
        trimmed.split_whitespace().next()?
    };
    if first.contains('=') || first.contains('$') {
        return None;
    }
    let name = first.rsplit(['/', '\\']).next()?.trim_matches(['"', '\'']);
    (!name.is_empty()).then(|| name.to_string())
}

/// A URL's host alone: no scheme, user, port, path or query.
fn host(raw: &str) -> Option<String> {
    let url = url::Url::parse(raw.trim()).ok()?;
    url.host_str().map(str::to_string)
}

/// A JSON file's value. A missing, empty or malformed file is `None` and
/// says only which file, never what is in it.
pub fn read_json(path: &Path) -> Option<Value> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return None,
        Err(_) => {
            elog!("[oculus] extras: cannot read {}", path.display());
            return None;
        }
    };
    if text.trim().is_empty() {
        return None;
    }
    match serde_json::from_str(&strip_jsonc(&text)) {
        Ok(v) => Some(v),
        Err(_) => {
            elog!("[oculus] extras: {} is not valid JSON", path.display());
            None
        }
    }
}

/// `text` without `//` and `/* */` comments or trailing commas, so a
/// `.jsonc` file parses; strings are left alone. Plain JSON passes through.
fn strip_jsonc(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    let mut in_string = false;
    while let Some(c) = chars.next() {
        if in_string {
            out.push(c);
            match c {
                '\\' => {
                    if let Some(next) = chars.next() {
                        out.push(next);
                    }
                }
                '"' => in_string = false,
                _ => {}
            }
            continue;
        }
        match (c, chars.peek()) {
            ('"', _) => {
                in_string = true;
                out.push(c);
            }
            ('/', Some('/')) => {
                for c in chars.by_ref() {
                    if c == '\n' {
                        out.push('\n');
                        break;
                    }
                }
            }
            ('/', Some('*')) => {
                chars.next();
                let mut last = ' ';
                for c in chars.by_ref() {
                    if last == '*' && c == '/' {
                        break;
                    }
                    last = c;
                }
            }
            (',', _) => {
                let rest: String = chars.clone().collect();
                let next = strip_leading_comments(&rest);
                if !next.starts_with(['}', ']']) {
                    out.push(c);
                }
            }
            _ => out.push(c),
        }
    }
    out
}

/// What follows a comma once whitespace and comments are skipped.
fn strip_leading_comments(mut rest: &str) -> &str {
    loop {
        rest = rest.trim_start();
        if let Some(r) = rest.strip_prefix("//") {
            rest = r.split_once('\n').map_or("", |(_, after)| after);
        } else if let Some(r) = rest.strip_prefix("/*") {
            rest = r.split_once("*/").map_or("", |(_, after)| after);
        } else {
            return rest;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const SECRETS: [&str; 6] = [
        "sk-planted-env",
        "planted-arg-token",
        "Bearer planted-header",
        "planted-path",
        "planted-query",
        "planted-user",
    ];

    fn assert_clean(found: &[(String, McpEntry)]) {
        let shown = format!("{found:?}");
        for secret in SECRETS {
            assert!(!shown.contains(secret), "{secret} leaked: {shown}");
        }
    }

    #[test]
    fn a_server_keeps_only_its_transport_and_what_it_runs() {
        let config = json!({
            "local": {
                "type": "stdio",
                "command": "/opt/tools/bin/uvx",
                "args": ["--token", "planted-arg-token"],
                "env": { "API_KEY": "sk-planted-env" }
            },
            "remote": {
                "type": "http",
                "url": "https://planted-user:pw@mcp.example.com:8443/planted-path?key=planted-query",
                "headers": { "Authorization": "Bearer planted-header" }
            },
            "opencode-local": {
                "type": "local",
                "command": ["npx", "-y", "planted-arg-token"],
                "environment": { "TOKEN": "sk-planted-env" }
            },
            "agy-remote": { "serverUrl": "https://agy.example.com/planted-path?k=planted-query" },
            "one-string": { "command": "node server.js --key planted-arg-token" },
            "env-prefixed": { "command": "API_KEY=sk-planted-env node" },
            "off": { "command": "uvx", "enabled": false },
            "agy-off": { "command": "uvx", "disabled": true },
            "nothing": { "note": "no transport" }
        });
        let found = entries(Some(&config));
        assert_clean(&found);
        let summary: Vec<_> = found
            .iter()
            .map(|(n, e)| (n.as_str(), e.transport, e.runs.as_deref()))
            .collect();
        assert_eq!(
            summary,
            vec![
                ("local", Transport::Command, Some("uvx")),
                ("remote", Transport::Remote, Some("mcp.example.com")),
                ("opencode-local", Transport::Command, Some("npx")),
                ("agy-remote", Transport::Remote, Some("agy.example.com")),
                ("one-string", Transport::Command, Some("node")),
                ("env-prefixed", Transport::Command, None),
            ]
        );
    }

    #[test]
    fn a_missing_empty_or_malformed_file_reads_as_nothing() {
        let dir = crate::test_support::Scratch::new("extras-mcp-json");
        assert!(read_json(&dir.join("absent.json")).is_none());
        std::fs::write(dir.join("empty.json"), "").unwrap();
        assert!(read_json(&dir.join("empty.json")).is_none());
        std::fs::write(dir.join("bad.json"), "{ \"mcpServers\": ").unwrap();
        assert!(read_json(&dir.join("bad.json")).is_none());
        assert!(entries(None).is_empty());
        assert!(entries(Some(&json!(["not", "an", "object"]))).is_empty());
    }

    #[test]
    fn jsonc_comments_and_trailing_commas_are_dropped_outside_strings() {
        let text = r#"{
  // a comment
  "mcp": { /* inline */ "a": { "url": "https://x.example.com//keep" }, },
  "s": "has // and /* inside",
}"#;
        let v: Value = serde_json::from_str(&strip_jsonc(text)).unwrap();
        assert_eq!(v["s"], "has // and /* inside");
        assert_eq!(v["mcp"]["a"]["url"], "https://x.example.com//keep");
    }
}
