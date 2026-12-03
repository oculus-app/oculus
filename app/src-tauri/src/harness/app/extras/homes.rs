//! Where each CLI keeps its own config, from the home folder and the two
//! overrides the CLIs inherit through `child_env` (`CLAUDE_CONFIG_DIR`,
//! `CODEX_HOME`). Tests build one under a scratch folder with [`Homes::at`].

use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Default)]
pub struct Homes {
    pub home: Option<PathBuf>,
    /// `~/.claude`, or `CLAUDE_CONFIG_DIR`.
    pub claude: Option<PathBuf>,
    /// `~/.claude.json`, or `.claude.json` inside `CLAUDE_CONFIG_DIR`.
    pub claude_json: Option<PathBuf>,
    /// `~/.codex`, or `CODEX_HOME`.
    pub codex: Option<PathBuf>,
}

impl Homes {
    /// The real folders, for the app.
    pub fn from_env() -> Self {
        let mut homes = Self::at(dirs::home_dir().as_deref());
        if let Some(dir) = std::env::var_os("CLAUDE_CONFIG_DIR").filter(|d| !d.is_empty()) {
            let dir = PathBuf::from(dir);
            homes.claude_json = Some(dir.join(".claude.json"));
            homes.claude = Some(dir);
        }
        if let Some(dir) = std::env::var_os("CODEX_HOME").filter(|d| !d.is_empty()) {
            homes.codex = Some(PathBuf::from(dir));
        }
        homes
    }

    /// The default layout under `home`, reading no environment.
    pub fn at(home: Option<&Path>) -> Self {
        Homes {
            home: home.map(Path::to_path_buf),
            claude: home.map(|h| h.join(".claude")),
            claude_json: home.map(|h| h.join(".claude.json")),
            codex: home.map(|h| h.join(".codex")),
        }
    }

    pub fn opencode(&self) -> Option<PathBuf> {
        self.home
            .as_ref()
            .map(|h| h.join(".config").join("opencode"))
    }

    pub fn gemini(&self) -> Option<PathBuf> {
        self.home.as_ref().map(|h| h.join(".gemini"))
    }

    pub fn agents_skills(&self) -> Option<PathBuf> {
        self.home.as_ref().map(|h| h.join(".agents").join("skills"))
    }
}
