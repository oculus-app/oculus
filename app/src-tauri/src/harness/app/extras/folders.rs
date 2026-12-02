//! Every skill folder an agent scans, and which agents scan it: the one list
//! the composer's `/` menu, Settings → Skills and MCP and the skill file
//! guard (`skill_files.rs`) all read, so the page never lists a skill whose
//! files the guard refuses.

use std::path::{Path, PathBuf};

use crate::harness::app::skills::{read_folder, Skill, SkillSource};
use crate::harness::Provider;

use super::homes::Homes;

const ALL: &[Provider] = &[
    Provider::Claude,
    Provider::Codex,
    Provider::Opencode,
    Provider::Antigravity,
];

/// One folder of skill folders.
#[derive(Clone, Debug)]
pub struct SkillFolder {
    pub path: PathBuf,
    pub source: SkillSource,
    /// The agents that load what is in it.
    pub agents: &'static [Provider],
    /// Offered in the composer's `/` menu (`harness_skills`).
    pub menu: bool,
    /// Its skills stay loaded when switched off: Antigravity's own two CLI
    /// folders, which its exclude manifest does not reach.
    pub pinned: bool,
}

impl SkillFolder {
    pub fn loads(&self, provider: Provider) -> bool {
        self.agents.contains(&provider)
    }
}

/// Every folder, the library's first: their order is the order a name wins
/// in the `/` menu.
pub fn skill_folders(data_dir: &Path, homes: &Homes) -> Vec<SkillFolder> {
    use Provider::{Antigravity, Claude, Codex, Opencode};
    let agents = crate::agents::agents_dir(data_dir);
    let folder = |path: PathBuf, source, agents: &'static [Provider], menu| SkillFolder {
        path,
        source,
        agents,
        menu,
        pinned: false,
    };
    let oculus = |path: PathBuf, menu| folder(path, SkillSource::Oculus, ALL, menu);
    // Both library links lead into `agents/skills/`, which every agent loads
    // (opencode through `skills.paths`), so all three name all four. The
    // folder itself keeps a switched-off built-in, which has no links, a
    // row to switch back on.
    // Installed skills first, so a link to one under `.claude/skills` is
    // read as installed, not as a built-in.
    let mut out = vec![
        folder(
            crate::agents::installed::installed_dir(data_dir),
            SkillSource::Installed,
            ALL,
            true,
        ),
        oculus(agents.join(".claude").join("skills"), true),
        oculus(agents.join(".agents").join("skills"), true),
        oculus(agents.join("skills"), false),
    ];
    let personal = |path: Option<PathBuf>, agents: &'static [Provider], menu: bool| {
        path.map(|p| folder(p, SkillSource::Personal, agents, menu))
    };
    let claude = homes.claude.as_ref().map(|c| c.join("skills"));
    let codex = homes.codex.as_ref().map(|c| c.join("skills"));
    let gemini = homes.gemini();
    let agy = |rel: &[&str], pinned: bool| {
        let path = gemini
            .as_ref()
            .map(|g| rel.iter().fold(g.clone(), |p, r| p.join(r)));
        personal(path, &[Antigravity], true).map(|f| SkillFolder { pinned, ..f })
    };
    out.extend(
        [
            personal(claude, &[Claude, Opencode], true),
            personal(homes.agents_skills(), &[Codex, Opencode], true),
            personal(codex.clone(), &[Codex], true),
            // Codex's own bundled skills: loaded by every Codex chat, not
            // offered in the menu.
            personal(codex.map(|c| c.join(".system")), &[Codex], false),
            personal(
                homes.opencode().map(|o| o.join("skills")),
                &[Opencode],
                true,
            ),
            // agy's exclude manifest does not reach its two CLI folders.
            agy(&["skills"], true),
            agy(&["antigravity-cli", "skills"], true),
            agy(&["config", "skills"], false),
        ]
        .into_iter()
        .flatten(),
    );
    out
}

/// Every skill in every folder, each with the index of the folder it was
/// found in. Not deduplicated: the same skill reached through two folders is
/// listed twice, so each folder's agents can be told.
pub fn scan_all(folders: &[SkillFolder]) -> Vec<(usize, Skill)> {
    // A skill reached through a library link but kept among the installed
    // ones is an installed skill, whichever folder found it.
    let installed: Vec<_> = folders
        .iter()
        .filter(|f| f.source == SkillSource::Installed)
        .filter_map(|f| std::fs::canonicalize(&f.path).ok())
        .collect();
    folders
        .iter()
        .enumerate()
        .flat_map(|(i, f)| {
            read_folder(&f.path, f.source)
                .into_iter()
                .map(move |s| (i, s))
        })
        .map(|(i, mut s)| {
            if installed.iter().any(|dir| s.path.starts_with(dir)) {
                s.source = SkillSource::Installed;
            }
            (i, s)
        })
        .collect()
}
