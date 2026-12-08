//! The shared Codex and opencode servers, and what each CLI offers: model
//! catalogues, rate-limit windows and opencode's provider credentials.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use crate::harness::antigravity;
use crate::harness::child::ThreadSpawn;
use crate::harness::claude;
use crate::harness::codex::{CodexServer, CodexSpawn, ModelInfo};
use crate::harness::discover;
use crate::harness::opencode::{self, OpencodeServer, OpencodeSpawn, ProviderList};
use crate::harness::{HarnessEvent, Provider, Sink};

use super::instructions::thread_cwd;
use super::raw_log::RawLog;
use super::Harness;

/// A throwaway usage read in flight, per agent; a refresh meanwhile is
/// dropped.
static CLAUDE_USAGE_READING: AtomicBool = AtomicBool::new(false);
static CODEX_USAGE_READING: AtomicBool = AtomicBool::new(false);

pub(super) struct ClaudeCatalogue {
    bin: PathBuf,
    modified: Option<std::time::SystemTime>,
    models: Vec<claude::ModelInfo>,
}

impl Harness {
    /// The shared Codex server, started on first use.
    pub(super) fn codex_server(&self) -> Result<Arc<CodexServer>, String> {
        let mut slot = self.codex.lock().unwrap();
        if let Some(s) = slot.as_ref().filter(|s| s.is_alive()) {
            return Ok(s.clone());
        }
        let bin = discover::binary(Provider::Codex)?;
        let server = CodexServer::spawn(CodexSpawn {
            bin,
            env: discover::child_env(),
            raw_log: RawLog::open(&self.data_dir, 0),
            account_sink: self.codex_account_sink.lock().unwrap().clone(),
        })?;
        *slot = Some(server.clone());
        // Seed the rate-limit meter now rather than at the first turn, off
        // the caller's thread (this runs inside the first send).
        {
            let s = server.clone();
            std::thread::spawn(move || {
                if let Err(e) = s.read_rate_limits() {
                    elog!("[oculus] codex rate limits: {e}");
                }
            });
        }
        Ok(server)
    }

    /// Re-read the windows: on the shared server when it is up, else on a
    /// throwaway `codex app-server` killed after the read, so a usage check
    /// never leaves the shared server running. One throwaway at a time.
    pub fn refresh_codex_rate_limits(&self) {
        if let Some(s) = self.codex_server_if_running() {
            if let Err(e) = s.read_rate_limits() {
                elog!("[oculus] codex rate limits: {e}");
            }
            return;
        }
        let Some(sink) = self.codex_account_sink.lock().unwrap().clone() else {
            return;
        };
        let Ok(bin) = discover::binary(Provider::Codex) else {
            return;
        };
        if CODEX_USAGE_READING.swap(true, Ordering::Acquire) {
            return;
        }
        let read = CodexServer::spawn(CodexSpawn {
            bin,
            env: discover::child_env(),
            raw_log: None,
            account_sink: Some(sink),
        })
        .and_then(|server| {
            let read = server.read_rate_limits();
            server.kill();
            read
        });
        CODEX_USAGE_READING.store(false, Ordering::Release);
        if let Err(e) = read {
            elog!("[oculus] codex rate limits: {e}");
        }
    }

    /// The shared Codex server if it is up, else `None`: never a start.
    pub fn codex_server_if_running(&self) -> Option<Arc<CodexServer>> {
        let slot = self.codex.lock().unwrap();
        slot.as_ref().filter(|s| s.is_alive()).cloned()
    }

    pub fn refresh_antigravity_rate_limits(&self) {
        if let Some(sink) = self.antigravity_account_sink.lock().unwrap().clone() {
            antigravity::limits::refresh(sink);
        }
    }

    /// Claude's windows between turns, from a throwaway CLI's `get_usage`
    /// (`claude::read_usage`), off the caller's thread and one at a time. No
    /// CLI installed, or no sink (headless), reads nothing.
    pub fn refresh_claude_rate_limits(&self) {
        let Some(sink) = self.claude_account_sink.lock().unwrap().clone() else {
            return;
        };
        let Ok(bin) = discover::binary(Provider::Claude) else {
            return;
        };
        if CLAUDE_USAGE_READING.swap(true, Ordering::Acquire) {
            return;
        }
        let cwd = thread_cwd(&self.data_dir);
        let spawned = std::thread::Builder::new()
            .name("claude-usage".into())
            .spawn(move || {
                let read = std::fs::create_dir_all(&cwd)
                    .map_err(|e| format!("cannot create {}: {e}", cwd.display()))
                    .and_then(|_| claude::read_usage(&bin, &cwd, &discover::child_env()));
                CLAUDE_USAGE_READING.store(false, Ordering::Release);
                match read {
                    Ok(windows) if !windows.is_empty() => {
                        sink(HarnessEvent::RateLimits { windows })
                    }
                    Ok(_) => {}
                    Err(e) => elog!("[oculus] claude usage: {e}"),
                }
            });
        if let Err(e) = spawned {
            CLAUDE_USAGE_READING.store(false, Ordering::Release);
            elog!("[oculus] claude usage worker: {e}");
        }
    }

    pub(super) fn with_antigravity_rate_limits(&self, sink: Sink) -> Sink {
        let Some(account) = self.antigravity_account_sink.lock().unwrap().clone() else {
            return sink;
        };
        Arc::new(move |ev| {
            let finished = matches!(ev, HarnessEvent::TurnFinished { .. });
            sink(ev);
            if finished {
                antigravity::limits::refresh(account.clone());
            }
        })
    }

    pub fn codex_models(&self) -> Result<Vec<ModelInfo>, String> {
        self.codex_server()?.list_models()
    }

    /// Antigravity's catalogue: one short-lived `agy models`, nothing spent.
    pub fn antigravity_models(&self) -> Result<Vec<antigravity::ModelInfo>, String> {
        let bin = discover::binary(Provider::Antigravity)?;
        antigravity::list_models(&bin, &discover::child_env())
    }

    /// Claude Code's catalogue, from a short-lived CLI run the way a thread's
    /// is (`claude::list_models`), cached per binary. The lock is held across
    /// the probe so concurrent callers start one CLI; failures are not cached.
    pub fn claude_models(&self) -> Result<Vec<claude::ModelInfo>, String> {
        let bin = discover::binary(Provider::Claude)?;
        let resolved = std::fs::canonicalize(&bin).unwrap_or_else(|_| bin.clone());
        let modified = std::fs::metadata(&resolved).and_then(|m| m.modified()).ok();
        let mut slot = self.claude_models.lock().unwrap();
        if let Some(c) = slot
            .as_ref()
            .filter(|c| c.bin == resolved && c.modified == modified)
        {
            return Ok(c.models.clone());
        }
        let cwd = thread_cwd(&self.data_dir);
        std::fs::create_dir_all(&cwd)
            .map_err(|e| format!("cannot create {}: {e}", cwd.display()))?;
        let models = claude::list_models(&bin, &cwd, &discover::child_env())?;
        *slot = Some(ClaudeCatalogue {
            bin: resolved,
            modified,
            models: models.clone(),
        });
        Ok(models)
    }

    /// Every Claude spawn goes through here, so no run is left to the CLI's
    /// "Default (recommended)" alias or to no `--model` at all.
    pub(super) fn claude_base(&self, mut base: ThreadSpawn) -> Result<ThreadSpawn, String> {
        base.model = Some(claude::concrete_model(base.model.as_deref(), || {
            self.claude_models()
        })?);
        Ok(base)
    }

    /// A sign-in may change the account, and with it the catalogue.
    pub fn forget_claude_models(&self) {
        *self.claude_models.lock().unwrap() = None;
    }

    /// The shared opencode server, started on first use. Its config (brief
    /// and containment ruleset, `opencode::write_config`) is re-rendered
    /// before every start so neither is stale.
    pub(super) fn opencode_server(&self) -> Result<Arc<OpencodeServer>, String> {
        let mut slot = self.opencode.lock().unwrap();
        if let Some(s) = slot.as_ref().filter(|s| s.is_alive()) {
            return Ok(s.clone());
        }
        let bin = discover::binary(Provider::Opencode)?;
        let directory = thread_cwd(&self.data_dir);
        super::opencode_config::write_opencode_config(&self.data_dir)?;
        let server = OpencodeServer::spawn(OpencodeSpawn {
            bin,
            directory,
            env: discover::child_env(),
            raw_log: RawLog::open(&self.data_dir, 0),
            default_sink: self.opencode_default_sink.lock().unwrap().clone(),
        })?;
        *slot = Some(server.clone());
        Ok(server)
    }

    pub fn opencode_models(&self) -> Result<Vec<opencode::ModelInfo>, String> {
        self.opencode_server()?.list_models()
    }

    /// The catalogue of a server that is already up, or `None` — never a
    /// start. For Settings → Jobs: only Settings → opencode starts it.
    pub fn opencode_models_if_running(&self) -> Result<Option<Vec<opencode::ModelInfo>>, String> {
        let server = self
            .opencode
            .lock()
            .unwrap()
            .as_ref()
            .filter(|s| s.is_alive())
            .cloned();
        server.map(|s| s.list_models()).transpose()
    }

    // opencode's credentials go through the server's own auth endpoints, so
    // a credential lands in opencode's store and nowhere else. Each starts the
    // server if it is down: they answer a button press, never a page opening.

    pub fn opencode_providers(&self, refresh: bool) -> Result<ProviderList, String> {
        let server = self.opencode_server()?;
        // Refused during a running turn: the list may then predate a
        // credential written since.
        let stale = refresh && !server.refresh();
        Ok(ProviderList {
            providers: server.list_providers()?,
            stale,
        })
    }

    /// The key is never stored or logged here.
    pub fn opencode_set_api_key(
        &self,
        provider: &str,
        method: usize,
        key: &str,
        answers: &BTreeMap<String, String>,
    ) -> Result<ProviderList, String> {
        let server = self.opencode_server()?;
        let spec = server.auth_method(provider, method)?;
        server.set_api_key(provider, key, &opencode::visible_answers(&spec, answers))?;
        self.opencode_providers(true)
    }

    pub fn opencode_disconnect(&self, provider: &str) -> Result<ProviderList, String> {
        self.opencode_server()?.remove_auth(provider)?;
        self.opencode_providers(true)
    }

    pub fn opencode_oauth_authorize(
        &self,
        provider: &str,
        method: usize,
        answers: &BTreeMap<String, String>,
    ) -> Result<opencode::Authorization, String> {
        let server = self.opencode_server()?;
        let spec = server.auth_method(provider, method)?;
        server.oauth_authorize(provider, method, &opencode::visible_answers(&spec, answers))
    }

    pub fn opencode_oauth_callback(
        &self,
        provider: &str,
        method: usize,
        code: Option<&str>,
    ) -> Result<ProviderList, String> {
        self.opencode_server()?
            .oauth_callback(provider, method, code)?;
        self.opencode_providers(true)
    }
}
