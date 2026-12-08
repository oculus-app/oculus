//! A throwaway, inert `claude -p` that answers control requests and is
//! killed afterwards: no turn, no model request, no hook (`disableAllHooks`),
//! no MCP server (`--strict-mcp-config`), no session persisted. The model
//! catalogue, the usage ring's windows and Settings → Skills and MCP ask
//! through it.

use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde_json::Value;

use crate::harness::child::ChildProc;

/// What came back: each answered request's whole `control_response` line by
/// its request id, and why the probe stopped short when it did.
pub struct ProbeAnswers {
    pub answers: HashMap<String, Value>,
    pub short: Option<String>,
}

/// Send each `(request_id, subtype)` in order, the next once the last is
/// answered, all within one `deadline`; then kill the process. `what` ends
/// the sentence a short stop is reported in ("list its models").
pub fn control_probe(
    bin: &Path,
    cwd: &Path,
    env: &[(String, String)],
    requests: &[(&str, &str)],
    deadline: Duration,
    what: &str,
) -> ProbeAnswers {
    let mut out = ProbeAnswers {
        answers: HashMap::new(),
        short: None,
    };
    let spawned = crate::runtime::platform::cli_command(bin).and_then(|mut cmd| {
        cmd.arg("-p")
            .args(["--input-format", "stream-json"])
            .args(["--output-format", "stream-json"])
            .arg("--verbose")
            .arg("--no-session-persistence")
            .arg("--strict-mcp-config")
            .args(["--settings", r#"{"disableAllHooks":true}"#])
            .current_dir(cwd)
            .env_clear()
            .envs(env.iter().map(|(k, v)| (k, v)))
            .env("CLAUDE_CODE_ENTRYPOINT", "cli");
        // stdin stays open until the kill: an early EOF may make the CLI
        // leave unanswered.
        ChildProc::spawn("claude", &mut cmd, true)
    });
    let (proc, stdout) = match spawned {
        Ok(spawned) => spawned,
        Err(e) => {
            out.short = Some(e);
            return out;
        }
    };

    let ids: Vec<String> = requests.iter().map(|(id, _)| id.to_string()).collect();
    let (tx, rx) = mpsc::channel::<Option<(String, Value)>>();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if v.get("type").and_then(Value::as_str) != Some("control_response") {
                continue;
            }
            let Some(id) = v.pointer("/response/request_id").and_then(Value::as_str) else {
                continue;
            };
            if ids.iter().any(|i| i == id) && tx.send(Some((id.to_string(), v.clone()))).is_err() {
                return;
            }
        }
        let _ = tx.send(None);
    });

    let end = Instant::now() + deadline;
    let mut exited = false;
    'requests: for (id, subtype) in requests {
        let written = proc.write_line(&serde_json::json!({
            "type": "control_request",
            "request_id": id,
            "request": { "subtype": subtype },
        }));
        if let Err(e) = written {
            out.short = Some(e);
            break;
        }
        while !out.answers.contains_key(*id) {
            let left = end.saturating_duration_since(Instant::now());
            match rx.recv_timeout(left) {
                Ok(Some((got, v))) => {
                    out.answers.insert(got, v);
                }
                Ok(None) | Err(mpsc::RecvTimeoutError::Disconnected) => {
                    exited = true;
                    break 'requests;
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    out.short = Some(format!(
                        "claude did not {what} within {}s",
                        deadline.as_secs()
                    ));
                    break 'requests;
                }
            }
        }
    }
    let code = proc.kill();
    if exited {
        out.short = Some(proc.with_tail(format!(
            "claude exited (code {code:?}) before it could {what}"
        )));
    }
    out
}

/// The answer inside a `control_response` line: `Ok(response.response)`, or
/// the CLI's refusal.
pub fn answer_of(line: &Value) -> Result<&Value, String> {
    if line.pointer("/response/subtype").and_then(Value::as_str) == Some("error") {
        let why = line
            .pointer("/response/error")
            .and_then(Value::as_str)
            .unwrap_or("refused");
        return Err(why.to_string());
    }
    line.pointer("/response/response")
        .ok_or_else(|| "an empty answer".to_string())
}
