//! Client call for keyd's `fetch_link` op.

use std::time::Duration;

use serde_json::{json, Value};

use super::{Client, KeydError};
use crate::link::LinkResponse;

/// Socket timeout for `fetch_link`: covers a first-use keychain prompt plus up
/// to 30 s network connect/read across redirects.
pub const LINK_FETCH_TIMEOUT: Duration = Duration::from_secs(120);

impl Client {
    /// Has keyd fetch the calendar link stored under `name` (`calendar.link.<id>`).
    /// Returns status and body bytes; never receives the stored address.
    pub fn fetch_link(&self, name: &str) -> Result<LinkResponse, KeydError> {
        let (reply, body) = self.exchange(
            &json!({"op": "fetch_link", "name": name}),
            &[],
            Some(LINK_FETCH_TIMEOUT),
        )?;
        let status = reply
            .get("status")
            .and_then(Value::as_u64)
            .and_then(|s| u16::try_from(s).ok())
            .ok_or_else(|| KeydError::Broken("fetch_link: no status".into()))?;
        Ok(LinkResponse { status, body })
    }
}
