//! The CLI's model catalogue, asked of a throwaway process.

use std::path::Path;
use std::time::Duration;

use serde_json::Value;

use super::probe::control_probe;
use crate::harness::child::str_of;

/// One row of the CLI's `/model` catalogue, as `initialize` reports it. Raw
/// on purpose: `claudeAsModels` in `app/src/lib/harness/models.ts` adapts it.
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    /// An alias (`sonnet`, `opus[1m]`, `default`) or a full name.
    pub value: String,
    /// The concrete model the alias stands for today.
    pub resolved_model: String,
    pub display_name: String,
    pub description: String,
    /// Empty for a model that takes no `--effort` (Haiku).
    pub supported_effort_levels: Vec<String>,
}

/// The CLI's "Default (recommended)" alias, which hides which model a run
/// gets. Never passed to `--model`: `concrete_model` swaps it for what it
/// resolves to.
pub fn is_default_alias(model: &str) -> bool {
    model.trim().eq_ignore_ascii_case("default")
}

/// The model to pass to `--model`: `model` itself unless it is missing or the
/// default alias, else the concrete model the catalogue says the default
/// resolves to today. The catalogue is asked only in that case.
pub fn concrete_model(
    model: Option<&str>,
    catalogue: impl FnOnce() -> Result<Vec<ModelInfo>, String>,
) -> Result<String, String> {
    if let Some(m) = model.filter(|m| !m.trim().is_empty() && !is_default_alias(m)) {
        return Ok(m.to_string());
    }
    catalogue()?
        .into_iter()
        .find(|m| is_default_alias(&m.value) && !m.resolved_model.is_empty())
        .map(|m| m.resolved_model)
        .ok_or_else(|| "Claude Code names no default model; choose one in Settings".into())
}

/// For a CLI wedged on a login prompt or an update, not a slow one.
const MODELS_TIMEOUT: Duration = Duration::from_secs(20);

/// Ask the installed CLI which models it offers, without starting a turn or
/// making an API call: the catalogue rides the answer to the stream-json
/// `initialize` control request, asked of [`control_probe`]'s inert process.
pub fn list_models(
    bin: &Path,
    cwd: &Path,
    env: &[(String, String)],
) -> Result<Vec<ModelInfo>, String> {
    const REQUEST_ID: &str = "oculus-models";
    let mut probe = control_probe(
        bin,
        cwd,
        env,
        &[(REQUEST_ID, "initialize")],
        MODELS_TIMEOUT,
        "list its models",
    );
    match probe.answers.remove(REQUEST_ID) {
        Some(line) => models_from_response(&line, REQUEST_ID)
            .unwrap_or_else(|| Err("claude's initialize answer is not one".into())),
        None => Err(probe
            .short
            .unwrap_or_else(|| "claude did not list its models".into())),
    }
}

/// The catalogue out of one stdout line, or None when it is not the answer to
/// `request_id`. A missing field reads as empty; a row with no name is skipped.
fn models_from_response(v: &Value, request_id: &str) -> Option<Result<Vec<ModelInfo>, String>> {
    if v.get("type").and_then(|t| t.as_str()) != Some("control_response")
        || v.pointer("/response/request_id").and_then(|s| s.as_str()) != Some(request_id)
    {
        return None;
    }
    if v.pointer("/response/subtype").and_then(|s| s.as_str()) == Some("error") {
        let why = v
            .pointer("/response/error")
            .and_then(|e| e.as_str())
            .unwrap_or("refused");
        return Some(Err(format!("claude would not initialize: {why}")));
    }
    let Some(rows) = v
        .pointer("/response/response/models")
        .and_then(|m| m.as_array())
    else {
        return Some(Err("claude's initialize answer has no models".into()));
    };
    Some(Ok(rows
        .iter()
        .map(|m| ModelInfo {
            value: str_of(m, "value"),
            resolved_model: str_of(m, "resolvedModel"),
            display_name: str_of(m, "displayName"),
            description: str_of(m, "description"),
            supported_effort_levels: m
                .get("supportedEffortLevels")
                .and_then(|a| a.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default(),
        })
        .filter(|m| !m.value.is_empty() || !m.resolved_model.is_empty())
        .collect()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::harness::event::Provider;

    /// `initialize` from CLI 2.1.281, cut to its models. Haiku declares no
    /// effort levels and must still arrive.
    #[test]
    fn the_initialize_answer_lists_the_models() {
        let line = r#"{"type":"control_response","response":{"subtype":"success","request_id":"oculus-models","response":{"models":[
            {"value":"default","resolvedModel":"claude-opus-5-5[1m]","displayName":"Default (recommended)","description":"Opus 5.5 with 1M context · Best for everyday, complex tasks","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"]},
            {"value":"claude-fable-5-1[1m]","resolvedModel":"claude-fable-5-1","displayName":"Fable","description":"Fable 5.1 · Most capable for your hardest and longest-running tasks","supportedEffortLevels":["low","medium","high","xhigh","max"]},
            {"value":"haiku","resolvedModel":"claude-haiku-4-5-20251001","displayName":"Haiku","description":"Haiku 4.5 · Fastest for quick answers"},
            {"displayName":"nameless"}
        ]}}}"#;
        let v: Value = serde_json::from_str(line).unwrap();

        assert!(
            models_from_response(&v, "someone-else").is_none(),
            "another request's answer"
        );
        let models = models_from_response(&v, "oculus-models").unwrap().unwrap();
        assert_eq!(
            models.len(),
            3,
            "a row with neither name is dropped, not fatal"
        );
        assert_eq!(models[0].value, "default");
        assert_eq!(models[0].resolved_model, "claude-opus-5-5[1m]");
        assert_eq!(models[0].supported_effort_levels.len(), 5);
        assert_eq!(models[1].value, "claude-fable-5-1[1m]");
        assert_eq!(models[2].resolved_model, "claude-haiku-4-5-20251001");
        assert!(models[2].supported_effort_levels.is_empty());

        let refused: Value = serde_json::from_str(
            r#"{"type":"control_response","response":{"subtype":"error","request_id":"oculus-models","error":"not logged in"}}"#,
        )
        .unwrap();
        assert!(models_from_response(&refused, "oculus-models")
            .unwrap()
            .is_err());
    }

    #[test]
    fn the_default_alias_is_swapped_for_its_model() {
        let row = |value: &str, resolved: &str| ModelInfo {
            value: value.into(),
            resolved_model: resolved.into(),
            display_name: String::new(),
            description: String::new(),
            supported_effort_levels: Vec::new(),
        };
        let catalogue = || {
            Ok(vec![
                row("Default", "claude-opus-5-5"),
                row("sonnet", "claude-sonnet-5-5"),
            ])
        };
        let unasked = || -> Result<Vec<ModelInfo>, String> { panic!("catalogue asked") };

        assert_eq!(
            concrete_model(Some("claude-sonnet-5-5"), unasked).unwrap(),
            "claude-sonnet-5-5"
        );
        for alias in [Some("default"), Some(" Default "), Some(""), None] {
            assert_eq!(
                concrete_model(alias, catalogue).unwrap(),
                "claude-opus-5-5",
                "{alias:?}"
            );
        }
        assert!(concrete_model(None, || Ok(vec![row("sonnet", "claude-sonnet-5-5")])).is_err());
        assert!(concrete_model(None, || Err("no CLI".into())).is_err());
    }

    /// Needs an installed CLI: `cargo test --lib list_models_from_the_real_cli -- --ignored`.
    #[test]
    #[ignore]
    fn list_models_from_the_real_cli() {
        let bin = crate::harness::discover::binary(Provider::Claude).expect("claude on PATH");
        let cwd = std::env::temp_dir();
        let started = std::time::Instant::now();
        let models = list_models(&bin, &cwd, &crate::harness::discover::child_env()).unwrap();
        eprintln!(
            "{} models in {:?}: {models:#?}",
            models.len(),
            started.elapsed()
        );
        assert!(!models.is_empty());
    }
}
