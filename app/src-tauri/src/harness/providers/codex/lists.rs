//! The read-only lists Settings → Skills and MCP asks a running app-server
//! for. Each is global, needs no thread and starts nothing. Never
//! `mcpServerStatus/list` without a `threadId`: that starts every server.

use std::path::Path;

use serde_json::{json, Value};

use super::CodexServer;

/// The only list calls this side of the bridge makes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ListCall {
    /// `skills/list`: every skill a thread in `cwd` would index.
    Skills,
    /// `plugin/installed`: installed plugins only, not the remote catalogue.
    InstalledPlugins,
    /// `config/read`: the merged config, env values included, so its caller
    /// keeps only names, transports and hosts.
    Config,
}

impl CodexServer {
    /// One list call's raw result, for `cwd`.
    pub fn list(&self, call: ListCall, cwd: &Path) -> Result<Value, String> {
        let cwd = cwd.display().to_string();
        let (method, params) = match call {
            ListCall::Skills => ("skills/list", json!({ "cwds": [cwd] })),
            ListCall::InstalledPlugins => ("plugin/installed", json!({ "cwds": [cwd] })),
            ListCall::Config => ("config/read", json!({ "cwd": cwd })),
        };
        self.request(method, params)
    }
}
