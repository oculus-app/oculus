//! What a pasted link names: a GitHub repository, a ref, a folder of it and
//! a skill. Only the forms in [`FORMS`] are read; anything else is refused
//! with them listed.

use serde::Serialize;

/// The accepted forms, for the refusal.
pub const FORMS: &str = "Paste one of: owner/repo, owner/repo@ref, \
https://github.com/owner/repo, https://github.com/owner/repo/tree/<ref>/<path>, \
https://skills.sh/<owner>/<repo>/<skill>, or npx skills add <source> --skill <name>.";

#[derive(Serialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SourceRef {
    pub owner: String,
    pub repo: String,
    /// `None`: the default branch.
    #[serde(rename = "ref")]
    pub git_ref: Option<String>,
    /// A folder inside the repository, `/`-separated.
    pub path: Option<String>,
    /// A skill named by skills.sh or `--skill`.
    pub skill: Option<String>,
}

impl SourceRef {
    /// `owner/repo`, plus `/path` when not the root.
    pub fn label(&self) -> String {
        match &self.path {
            Some(path) => format!("{}/{}/{path}", self.owner, self.repo),
            None => format!("{}/{}", self.owner, self.repo),
        }
    }
}

/// Read a pasted link.
pub fn parse(text: &str) -> Result<SourceRef, String> {
    let text = text.trim();
    parse_command(text)
        .or_else(|| parse_source(text))
        .ok_or_else(|| FORMS.to_string())
}

/// `npx|bunx|pnpm dlx skills add <source> [--skill <name>]`.
fn parse_command(text: &str) -> Option<SourceRef> {
    let words: Vec<&str> = text.split_whitespace().collect();
    let rest = match words.as_slice() {
        ["npx" | "bunx", runner, rest @ ..] if is_skills(runner) => rest,
        ["pnpm", "dlx", runner, rest @ ..] if is_skills(runner) => rest,
        _ => return None,
    };
    let (&"add", rest) = rest.split_first()? else {
        return None;
    };
    let mut source = None;
    let mut skill = None;
    let mut i = 0;
    while i < rest.len() {
        let word = rest[i];
        if let Some(value) = word.strip_prefix("--skill=") {
            skill = Some(value.to_string());
        } else if matches!(word, "--skill" | "-s") {
            skill = Some(rest.get(i + 1)?.to_string());
            i += 1;
        } else if matches!(word, "--agent" | "-a") {
            i += 1;
        } else if word.starts_with('-') {
            // `-y`, `-g` and the like change nothing here.
        } else if source.is_none() {
            source = Some(word);
        } else {
            return None;
        }
        i += 1;
    }
    let mut found = parse_source(source?)?;
    if let Some(skill) = skill {
        if !is_plain(&skill) {
            return None;
        }
        found.skill = Some(skill);
    }
    Some(found)
}

fn is_skills(runner: &str) -> bool {
    runner == "skills" || runner.starts_with("skills@")
}

/// The source forms: `owner/repo[@ref]`, a GitHub URL, a skills.sh URL.
fn parse_source(text: &str) -> Option<SourceRef> {
    let bare = text
        .strip_prefix("https://")
        .or_else(|| text.strip_prefix("http://"))
        .unwrap_or(text);
    let had_scheme = bare.len() != text.len();
    if let Some(rest) = bare
        .strip_prefix("github.com/")
        .or_else(|| bare.strip_prefix("www.github.com/"))
    {
        return github_path(rest);
    }
    if let Some(rest) = bare.strip_prefix("skills.sh/") {
        let parts: Vec<&str> = rest.trim_end_matches('/').split('/').collect();
        let [owner, repo, skill] = parts.as_slice() else {
            return None;
        };
        return Some(SourceRef {
            skill: Some(skill.to_string()).filter(|s| is_plain(s))?.into(),
            ..repository(owner, repo, None)?
        });
    }
    if had_scheme || text.contains("://") {
        return None;
    }
    let (repo_part, git_ref) = match text.split_once('@') {
        Some((repo, r)) => (repo, Some(r)),
        None => (text, None),
    };
    let [owner, repo] = repo_part.split('/').collect::<Vec<_>>()[..] else {
        return None;
    };
    repository(owner, repo, git_ref)
}

/// `owner/repo[.git][/]` or `owner/repo/tree/<ref>[/<path>]`. A ref that
/// holds `/` cannot be told from the path, so the first segment is the ref.
fn github_path(rest: &str) -> Option<SourceRef> {
    let rest = rest.trim_end_matches('/');
    let parts: Vec<&str> = rest.split('/').collect();
    match parts.as_slice() {
        [owner, repo] => repository(owner, repo.trim_end_matches(".git"), None),
        [owner, repo, "tree", git_ref, path @ ..] => {
            let mut found = repository(owner, repo, Some(git_ref))?;
            if !path.is_empty() {
                if !path.iter().all(|p| is_segment(p)) {
                    return None;
                }
                found.path = Some(path.join("/"));
            }
            Some(found)
        }
        _ => None,
    }
}

fn repository(owner: &str, repo: &str, git_ref: Option<&str>) -> Option<SourceRef> {
    let owner_ok = !owner.is_empty()
        && owner.len() <= 39
        && owner.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        && !owner.starts_with('-');
    let repo_ok = is_segment(repo) && repo.len() <= 100;
    if !owner_ok || !repo_ok {
        return None;
    }
    let git_ref = match git_ref {
        Some(r) if is_ref(r) => Some(r.to_string()),
        Some(_) => return None,
        None => None,
    };
    Some(SourceRef {
        owner: owner.to_string(),
        repo: repo.to_string(),
        git_ref,
        path: None,
        skill: None,
    })
}

/// One path segment of a repository: no `.` or `..`, nothing that could
/// reach outside it.
fn is_segment(s: &str) -> bool {
    !s.is_empty()
        && s != "."
        && s != ".."
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

fn is_ref(r: &str) -> bool {
    !r.is_empty()
        && r.len() <= 200
        && !r.starts_with(['-', '/'])
        && !r.ends_with('/')
        && !r.contains("..")
        && r.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/'))
}

/// A skill name as a link may give it; [`super::find`] judges it properly.
fn is_plain(s: &str) -> bool {
    !s.is_empty()
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn src(
        owner: &str,
        repo: &str,
        r: Option<&str>,
        path: Option<&str>,
        skill: Option<&str>,
    ) -> SourceRef {
        SourceRef {
            owner: owner.into(),
            repo: repo.into(),
            git_ref: r.map(Into::into),
            path: path.map(Into::into),
            skill: skill.map(Into::into),
        }
    }

    #[test]
    fn every_form_in_the_table_reads() {
        let cases = [
            (
                "example-org/skills",
                src("example-org", "skills", None, None, None),
            ),
            (
                "  example-org/skills@v1.2  ",
                src("example-org", "skills", Some("v1.2"), None, None),
            ),
            (
                "example-org/skills@feature/x",
                src("example-org", "skills", Some("feature/x"), None, None),
            ),
            (
                "https://github.com/example-org/skills",
                src("example-org", "skills", None, None, None),
            ),
            (
                "https://github.com/example-org/skills.git",
                src("example-org", "skills", None, None, None),
            ),
            (
                "https://github.com/example-org/skills/",
                src("example-org", "skills", None, None, None),
            ),
            (
                "http://www.github.com/example-org/skills",
                src("example-org", "skills", None, None, None),
            ),
            (
                "github.com/example-org/skills",
                src("example-org", "skills", None, None, None),
            ),
            (
                "https://github.com/example-org/skills/tree/main/skills/pdf",
                src(
                    "example-org",
                    "skills",
                    Some("main"),
                    Some("skills/pdf"),
                    None,
                ),
            ),
            (
                "https://github.com/example-org/skills/tree/main",
                src("example-org", "skills", Some("main"), None, None),
            ),
            (
                "https://skills.sh/example-org/skills/pdf",
                src("example-org", "skills", None, None, Some("pdf")),
            ),
            (
                "npx skills add example-org/skills --skill pdf",
                src("example-org", "skills", None, None, Some("pdf")),
            ),
            (
                "bunx skills@latest add https://github.com/example-org/skills -s pdf -y",
                src("example-org", "skills", None, None, Some("pdf")),
            ),
            (
                "pnpm dlx skills add example-org/skills --skill=pdf -a claude-code",
                src("example-org", "skills", None, None, Some("pdf")),
            ),
            (
                "npx skills add example-org/skills",
                src("example-org", "skills", None, None, None),
            ),
        ];
        for (text, want) in cases {
            assert_eq!(parse(text).as_ref(), Ok(&want), "{text}");
        }
    }

    /// A ref with `/` in a tree URL cannot be told from the path: the first
    /// segment is taken as the ref.
    #[test]
    fn a_slash_in_a_tree_ref_reads_as_the_path() {
        let found = parse("https://github.com/o/r/tree/feature/x/skills/pdf").unwrap();
        assert_eq!(found.git_ref.as_deref(), Some("feature"));
        assert_eq!(found.path.as_deref(), Some("x/skills/pdf"));
    }

    #[test]
    fn near_misses_are_refused_with_the_forms() {
        for text in [
            "",
            "owner",
            "owner/repo/extra",
            "owner/repo@",
            "owner/repo@../main",
            "owner/repo@-x",
            "-owner/repo",
            "owner/..",
            "owner/rep o",
            "https://gitlab.com/owner/repo",
            "https://github.com/owner",
            "https://github.com/owner/repo/blob/main/SKILL.md",
            "https://github.com/owner/repo/tree/main/../secret",
            "https://github.com/owner/repo/tree/main/a/./b",
            "https://skills.sh/owner/repo",
            "https://skills.sh/owner/repo/pdf/extra",
            "ftp://github.com/owner/repo",
            "npx skills install owner/repo",
            "npx other add owner/repo",
            "npx skills add",
            "npx skills add owner/repo --skill",
            "npx skills add owner/repo second/source",
            "npx skills add owner/repo --skill ../x",
            "file:///etc/passwd",
            "/Users/student/skills",
        ] {
            assert_eq!(parse(text), Err(FORMS.to_string()), "{text:?}");
        }
    }
}
