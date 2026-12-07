//! The `fetch_link` op: fetches a stored `calendar.link.<id>` address under the
//! shared HTTPS-only policy (`crate::link`) and returns status and body without
//! ever disclosing the address.

use serde_json::{json, Value};

use super::{OpError, Reply, State};
use crate::link::{self, LinkError};
use crate::names;

impl State {
    pub(super) fn fetch_link(&self, req: &Value) -> Result<Reply, OpError> {
        let name = req
            .get("name")
            .and_then(Value::as_str)
            .ok_or_else(|| OpError::new("request", "missing \"name\""))?;
        if !names::is_calendar_link(name) {
            return Err(OpError::new(
                "request",
                format!("unknown calendar link {name:?}"),
            ));
        }

        let vault = self.vault()?;
        let address = vault
            .get(name)?
            .filter(|v| !v.is_empty())
            .ok_or_else(|| OpError::new("missing", format!("no address is stored for {name}")))?;

        let response = self.fetch_link_url(&address, name).map_err(|e| match e {
            LinkError::Invalid(detail) => OpError::new("request", detail),
            LinkError::Upstream(detail) => OpError::new("upstream", detail),
        })?;

        let len = response.body.len();
        Ok(Reply {
            header: json!({"status": response.status, "body_len": len}),
            body: response.body,
            note: Some(format!(
                "name={name} status={} bytes_in={len}",
                response.status
            )),
            stream: None,
        })
    }

    #[cfg(debug_assertions)]
    fn fetch_link_url(&self, address: &str, name: &str) -> Result<link::LinkResponse, LinkError> {
        if self.link_loopback || self.link_timeout.is_some() {
            return link::fetch_url_for_test(
                address,
                name,
                self.link_timeout.unwrap_or(link::TIMEOUT),
                self.link_loopback,
            );
        }
        link::fetch_url(address, name)
    }

    #[cfg(not(debug_assertions))]
    fn fetch_link_url(&self, address: &str, name: &str) -> Result<link::LinkResponse, LinkError> {
        link::fetch_url(address, name)
    }
}
