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
    };
    // Both library links lead to `agents/skills/`, which every agent loads
    // (opencode through `skills.paths`), so both name all four.
    let mut out = vec![
        folder(
            agents.join(".claude").join("skills"),
            SkillSource::Oculus,
            ALL,
            true,
        ),
        folder(
            agents.join(".agents").join("skills"),
            SkillSource::Oculus,
            ALL,
            true,
        ),
    ];
    let personal = |path: Option<PathBuf>, agents: &'static [Provider], menu: bool| {
        path.map(|p| folder(p, SkillSource::Personal, agents, menu))
    };
    out.extend(
        [
            personal(
                homes.claude.as_ref().map(|c| c.join("skills")),
                &[Claude, Opencode],
                true,
            ),
            personal(homes.agents_skills(), &[Codex, Opencode], true),
            personal(
                homes.codex.as_ref().map(|c| c.join("skills")),
                &[Codex],
                true,
            ),
            // Codex's own bundled skills: loaded by every Codex chat, not
            // offered in the menu.
            personal(
                homes
                    .codex
                    .as_ref()
                    .map(|c| c.join("skills").join(".system")),
                &[Codex],
                false,
            ),
            personal(
                homes.opencode().map(|o| o.join("skills")),
                &[Opencode],
                true,
            ),
            personal(
                homes.gemini().map(|g| g.join("skills")),
                &[Antigravity],
                true,
            ),
            personal(
                homes
                    .gemini()
                    .map(|g| g.join("antigravity-cli").join("skills")),
                &[Antigravity],
                true,
            ),
            personal(
                homes.gemini().map(|g| g.join("config").join("skills")),
                &[Antigravity],
                true,
            ),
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
    folders
        .iter()
        .enumerate()
        .flat_map(|(i, f)| {
            read_folder(&f.path, f.source)
                .into_iter()
                .map(move |s| (i, s))
        })
        .collect()
}
