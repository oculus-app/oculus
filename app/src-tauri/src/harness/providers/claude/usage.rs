//! The account's plan windows, asked of a throwaway process between turns.

use std::path::Path;
use std::time::Duration;

use serde_json::Value;

use super::probe::{answer_of, control_probe};
use crate::harness::event::RateWindow;

/// For a CLI wedged on a login prompt or an update, not a slow one.
const USAGE_TIMEOUT: Duration = Duration::from_secs(20);

/// The usage ring's name for one of the CLI's window keys, shared with the
/// turn's `rate_limit_event`; `None` for a key the ring doesn't show.
pub(super) fn window_label(key: &str) -> Option<&'static str> {
    Some(match key {
        "five_hour" => "5-hour",
        "seven_day" => "Weekly",
        "seven_day_opus" => "Weekly Opus",
        "seven_day_sonnet" => "Weekly Sonnet",
        _ => return None,
    })
}

/// The 5-hour and weekly windows as `/usage` shows them, from the stream-json
/// `get_usage` control request: a read of the account's quota, no turn and
/// nothing billed.
pub fn read_usage(
    bin: &Path,
    cwd: &Path,
    env: &[(String, String)],
) -> Result<Vec<RateWindow>, String> {
    const REQUEST_ID: &str = "oculus-usage";
    let mut probe = control_probe(
        bin,
        cwd,
        env,
        &[(REQUEST_ID, "get_usage")],
        USAGE_TIMEOUT,
        "read its usage",
    );
    let line = probe.answers.remove(REQUEST_ID).ok_or_else(|| {
        probe
            .short
            .unwrap_or_else(|| "claude did not read its usage".into())
    })?;
    windows_from_usage(answer_of(&line)?)
}

/// `rate_limits` out of the answer: each known window that is present, its
/// `utilization` already a percentage and `resets_at` an RFC 3339 time.
fn windows_from_usage(answer: &Value) -> Result<Vec<RateWindow>, String> {
    if answer.get("rate_limits_available").and_then(Value::as_bool) == Some(false) {
        return Ok(Vec::new());
    }
    let limits = answer
        .get("rate_limits")
        .and_then(Value::as_object)
        .ok_or("claude's usage answer has no rate limits")?;
    let mut windows: Vec<RateWindow> = limits
        .iter()
        .filter_map(|(key, w)| {
            let label = window_label(key)?;
            let used = w
                .get("utilization_precise")
                .or_else(|| w.get("utilization"))
                .and_then(Value::as_f64)?;
            Some(RateWindow {
                label: label.to_string(),
                used_percent: used,
                resets_at: w
                    .get("resets_at")
                    .and_then(Value::as_str)
                    .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                    .map(|t| t.timestamp()),
            })
        })
        .collect();
    windows.sort_by(|a, b| a.label.cmp(&b.label));
    Ok(windows)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `get_usage` from CLI 2.1.332, cut to its windows.
    #[test]
    fn the_usage_answer_gives_the_present_windows() {
        let answer = serde_json::json!({
            "subscription_type": "max",
            "rate_limits_available": true,
            "rate_limits": {
                "five_hour": {"utilization": 3, "utilization_precise": 2.5,
                              "resets_at": "2026-12-09T01:40:00.318726+00:00"},
                "seven_day": {"utilization": 13, "utilization_precise": 12.3,
                              "resets_at": "2026-12-15T11:00:00.318754+00:00"},
                "seven_day_opus": null,
                "extra_usage": {"is_enabled": false, "utilization": null},
                "tangelo": null
            }
        });
        let windows = windows_from_usage(&answer).unwrap();
        assert_eq!(
            windows,
            vec![
                RateWindow {
                    label: "5-hour".into(),
                    used_percent: 2.5,
                    resets_at: Some(1_796_780_400),
                },
                RateWindow {
                    label: "Weekly".into(),
                    used_percent: 12.3,
                    resets_at: Some(1_797_332_400),
                },
            ]
        );
    }

    #[test]
    fn an_account_without_plan_windows_has_none() {
        let answer = serde_json::json!({"rate_limits_available": false, "rate_limits": null});
        assert!(windows_from_usage(&answer).unwrap().is_empty());
    }
}
