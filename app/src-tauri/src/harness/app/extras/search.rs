//! Searching skills.sh from the Add skill dialog: `GET
//! https://skills.sh/api/search?q=<text>&limit=20`, an undocumented endpoint
//! with no stated limits or terms. Only the typed text is sent: no library,
//! account, install or machine information, no cookie, a generic
//! `User-Agent`. Its answer is read defensively; anything unexpected is
//! "Search is unavailable.", and the paste path never depends on it. Each
//! row's link is a skills.sh URL the paste parser accepts, so picking one is
//! a paste. The page waits out typing and drops a stale answer; Rust does
//! not debounce.

use std::io::Read;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

const SKILLS_SH: &str = "https://skills.sh";
const LIMIT: usize = 20;
/// The largest answer read.
const MAX_BODY: u64 = 1024 * 1024;
/// The longest query sent; a longer one is cut.
const MAX_QUERY: usize = 200;
const UNAVAILABLE: &str = "Search is unavailable.";

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub name: String,
    /// `owner/repo`.
    pub source: String,
    pub installs: Option<u64>,
    /// The skill's skills.sh page, which the Add skill field takes.
    pub url: String,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct SkillSearch {
    pub results: Vec<SearchResult>,
}

/// Search `base` (skills.sh, or a test's server) for `query`. A query under
/// two characters asks nothing.
fn search(base: &str, query: &str) -> Result<SkillSearch, String> {
    let query: String = query.trim().chars().take(MAX_QUERY).collect();
    if query.chars().count() < 2 {
        return Ok(SkillSearch::default());
    }
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(5))
        .timeout_read(Duration::from_secs(10))
        .user_agent("Oculus")
        .redirects(0)
        .build();
    let response = agent
        .get(&format!("{}/api/search", base.trim_end_matches('/')))
        .query("q", &query)
        .query("limit", &LIMIT.to_string())
        .call()
        .map_err(|e| {
            elog!("[oculus] skills.sh search: {}", e.kind());
            UNAVAILABLE.to_string()
        })?;
    let mut body = Vec::new();
    response
        .into_reader()
        .take(MAX_BODY + 1)
        .read_to_end(&mut body)
        .map_err(|_| UNAVAILABLE.to_string())?;
    if body.len() as u64 > MAX_BODY {
        elog!("[oculus] skills.sh search: an answer over 1 MiB");
        return Err(UNAVAILABLE.into());
    }
    let v: Value = serde_json::from_slice(&body).map_err(|_| UNAVAILABLE.to_string())?;
    parse(&v).ok_or_else(|| {
        elog!("[oculus] skills.sh search: an answer of another shape");
        UNAVAILABLE.to_string()
    })
}

/// The rows of an answer shaped `{"skills": [{source, skillId, name,
/// installs?}]}`; `None` when the top level is not. A row without a usable
/// name, an `owner/repo` source, or a link the paste parser takes is skipped.
fn parse(v: &Value) -> Option<SkillSearch> {
    let rows = v.as_object()?.get("skills")?.as_array()?;
    let results = rows
        .iter()
        .filter_map(|row| {
            let text = |k: &str| row.get(k).and_then(Value::as_str).map(str::trim);
            let name = text("name").filter(|n| !n.is_empty() && n.len() <= 100)?;
            let source = text("source")?;
            let (owner, repo) = source.split_once('/')?;
            let skill = text("skillId").unwrap_or(name);
            let url = format!("{SKILLS_SH}/{owner}/{repo}/{skill}");
            let read = crate::agents::installed::parse(&url).ok()?;
            if read.owner != owner || read.repo != repo || read.skill.as_deref() != Some(skill) {
                return None;
            }
            Some(SearchResult {
                name: name.to_string(),
                source: format!("{owner}/{repo}"),
                installs: row.get("installs").and_then(Value::as_u64),
                url,
            })
        })
        .take(LIMIT)
        .collect();
    Some(SkillSearch { results })
}

/// Search skills.sh for skills by name. Only the typed text is sent.
#[tauri::command]
pub async fn harness_skills_search(query: String) -> Result<SkillSearch, String> {
    crate::runtime::blocking::run(move || search(SKILLS_SH, &query)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{dead_origin, FakeServer, Reply};
    use serde_json::json;

    const FIXTURE: &str = include_str!("../../../../fixtures/harness/extras/skills-sh-search.json");

    fn serving(reply: impl Fn() -> Reply + Send + 'static) -> FakeServer {
        FakeServer::start(move |_| reply())
    }

    #[test]
    fn the_answer_reads_into_rows_the_paste_field_takes() {
        let server = serving(|| Reply::bytes(FIXTURE.as_bytes().to_vec()));
        let found = search(&server.origin(), "  pdf ").unwrap();
        assert_eq!(
            found.results,
            vec![
                SearchResult {
                    name: "pdf".into(),
                    source: "example-org/skills".into(),
                    installs: Some(1234),
                    url: "https://skills.sh/example-org/skills/pdf".into(),
                },
                SearchResult {
                    name: "pdf-extraction".into(),
                    source: "other-org/doc-tools".into(),
                    installs: Some(56),
                    url: "https://skills.sh/other-org/doc-tools/pdf-extraction".into(),
                },
                SearchResult {
                    name: "view-pdf".into(),
                    source: "third-org/skills".into(),
                    installs: None,
                    url: "https://skills.sh/third-org/skills/view-pdf".into(),
                },
            ]
        );
        for r in &found.results {
            assert!(crate::agents::installed::parse(&r.url).is_ok());
        }
        // Only the typed text and the limit are sent, with nothing that
        // names the student or the machine.
        let hits = server.hits();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].method, "GET");
        assert_eq!(hits[0].url, "/api/search?q=pdf&limit=20");
        assert_eq!(hits[0].header("user-agent"), Some("Oculus"));
        assert!(hits[0].header("cookie").is_none());
        assert!(hits[0].body.is_empty());
        let names: Vec<_> = hits[0].headers.iter().map(|(n, _)| n.as_str()).collect();
        for name in &names {
            assert!(
                ["host", "user-agent", "accept", "accept-encoding"].contains(name),
                "unexpected header {name}"
            );
        }
    }

    #[test]
    fn rows_without_a_usable_name_or_source_are_skipped() {
        let v = json!({"skills": [
            {"source": "o/r", "skillId": "ok", "name": "ok"},
            {"source": "o/r", "skillId": "x"},
            {"source": "no-slash", "skillId": "x", "name": "x"},
            {"source": "o/r/extra", "skillId": "x", "name": "x"},
            {"source": "o/r", "skillId": "../up", "name": "x"},
            {"source": "o/r", "skillId": "has space", "name": "x"},
            {"name": "x"},
            "not an object"
        ]});
        let found = parse(&v).unwrap();
        assert_eq!(found.results.len(), 1);
        assert_eq!(found.results[0].url, "https://skills.sh/o/r/ok");
    }

    #[test]
    fn anything_unexpected_is_unavailable() {
        for reply in [
            Reply::json(json!({"results": []})),
            Reply::json(json!({"skills": "nope"})),
            Reply::json(json!([1, 2])),
            Reply::bytes(b"<html>not json</html>".to_vec()),
            Reply::bytes(vec![b' '; (MAX_BODY + 1) as usize]),
            Reply::status(500, json!({"error": "down"})),
            Reply::status(429, json!({})),
        ] {
            let body = reply.body.clone();
            let status = reply.status;
            let server = FakeServer::start(move |_| Reply {
                status,
                body: body.clone(),
                headers: Vec::new(),
            });
            assert_eq!(
                search(&server.origin(), "pdf"),
                Err(UNAVAILABLE.to_string())
            );
        }
        assert_eq!(search(&dead_origin(), "pdf"), Err(UNAVAILABLE.to_string()));
    }

    #[test]
    fn a_short_query_asks_nothing() {
        let server = serving(|| Reply::bytes(FIXTURE.as_bytes().to_vec()));
        for q in ["", " ", "p", " p "] {
            assert_eq!(search(&server.origin(), q), Ok(SkillSearch::default()));
        }
        assert!(server.hits().is_empty());
    }

    /// The real endpoint: counts and the first three rows.
    /// `cargo test -p oculus-harness --lib skills_sh_answers_a_real_search -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn skills_sh_answers_a_real_search() {
        let found = search(SKILLS_SH, "pdf").unwrap();
        elog!("{} rows; first three:", found.results.len());
        for r in found.results.iter().take(3) {
            elog!("  {} {} {:?} {}", r.name, r.source, r.installs, r.url);
        }
        assert!(!found.results.is_empty());
    }
}
