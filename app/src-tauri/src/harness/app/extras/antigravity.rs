//! Antigravity's skills and servers, from its files alone: `agy` is never
//! started here. Servers are `mcpServers` in `~/.gemini/config/mcp_config.json`,
//! which may be empty; skills are its three folders and the library's.

use super::mcp;
use super::{AgentLists, AgentSkill, Ctx, Via};
use crate::harness::Provider;

pub(super) fn lists(ctx: &Ctx) -> AgentLists {
    let mut list = AgentLists::new(
        Provider::Antigravity,
        Via::Files,
        Some("Read from Antigravity's files; agy is not started to list them."),
    );
    list.skills.extend(
        ctx.skills_for(Provider::Antigravity)
            .map(AgentSkill::from_scan),
    );
    let config = ctx
        .homes
        .gemini()
        .and_then(|g| mcp::read_json(&g.join("config").join("mcp_config.json")));
    list.add_own_servers(mcp::entries(
        config.as_ref().and_then(|c| c.get("mcpServers")),
    ));
    list
}
