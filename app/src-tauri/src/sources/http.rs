//! Requests the app sends a university's services itself rather than
//! through oculus-keyd (Echo360, Ed's LTI hosts and token calls, an identity
//! provider, a Canvas file host): each carries the User-Agent keyd's
//! `forward` sends, `keyd_core::user_agent::BROWSER`, so every request in one
//! flow names the same client (docs/sync.md).

pub(crate) use keyd_core::user_agent::BROWSER as USER_AGENT;

/// `ureq::get` with the shared User-Agent.
pub(crate) fn get(url: &str) -> ureq::Request {
    ureq::get(url).set("User-Agent", USER_AGENT)
}

/// `ureq::post` with the shared User-Agent.
pub(crate) fn post(url: &str) -> ureq::Request {
    ureq::post(url).set("User-Agent", USER_AGENT)
}

/// `ureq::head` with the shared User-Agent.
pub(crate) fn head(url: &str) -> ureq::Request {
    ureq::head(url).set("User-Agent", USER_AGENT)
}

/// An agent builder whose every request sends the shared User-Agent.
pub(crate) fn agent() -> ureq::AgentBuilder {
    ureq::AgentBuilder::new().user_agent(USER_AGENT)
}
