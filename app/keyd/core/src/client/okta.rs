//! The Okta sign-in's calls: the credentials keyd holds, the guard's
//! resume, and `ensure_signed_in`. Only in a build with the `okta` feature.

use serde_json::{json, Value};

use super::{bound, Client, KeydError, OP_TIMEOUT};
use crate::okta::{outcome_from_wire, LoginError, OktaStatus, Trigger};

impl Client {
    /// Which Okta credentials keyd holds. The first call after an install
    /// imports the old keychain items, one prompt each, once.
    pub fn okta_status(&self) -> Result<OktaStatus, KeydError> {
        let (reply, _) = self.exchange(&json!({"op": "okta_status"}), &[], Some(OP_TIMEOUT))?;
        OktaStatus::from_wire(&reply)
            .ok_or_else(|| KeydError::Broken("okta_status: no answer".into()))
    }

    /// Saves all three. `KeydError::Request` carries keyd's validation
    /// message ("Username is required.", …) as written.
    pub fn okta_save(
        &self,
        username: &str,
        password: &str,
        totp_secret: &str,
    ) -> Result<(), KeydError> {
        bound::canvas()?;
        self.exchange(
            &json!({"op": "okta_save", "username": username, "password": password, "totp_secret": totp_secret}),
            &[],
            Some(OP_TIMEOUT),
        )
        .map(|_| ())
    }

    /// True when any of the three was on file.
    pub fn okta_forget(&self) -> Result<bool, KeydError> {
        let (reply, _) = self.exchange(&json!({"op": "okta_forget"}), &[], Some(OP_TIMEOUT))?;
        Ok(reply
            .get("existed")
            .and_then(Value::as_bool)
            .unwrap_or(false))
    }

    /// Clears the attempt guard's failures, pause and wait, after a person
    /// signed in themselves. App only: a CLI caller gets `KeydError::Caller`,
    /// because a lockout pause is for a person to lift. A record keyd could
    /// not replace is `KeydError::Broken`.
    pub fn okta_resume(&self) -> Result<(), KeydError> {
        self.exchange(&json!({"op": "okta_resume"}), &[], Some(OP_TIMEOUT))
            .map(|_| ())
    }

    /// Has keyd sign in to Canvas through Okta, or wait for the sign-in it is
    /// already running and share its outcome. The inner result is the
    /// sign-in's own: success (the sessions are in keyd's vault, never in the
    /// reply), or the `LoginError` it ended in. There is no socket timeout: the
    /// flow takes seconds, can wait for a fresh TOTP window, and the attempt it
    /// waits on may be another caller's.
    pub fn ensure_signed_in(&self, trigger: Trigger) -> Result<Result<(), LoginError>, KeydError> {
        bound::canvas()?;
        let (reply, _) = self.exchange(
            &json!({"op": "ensure_signed_in", "trigger": trigger.wire_name()}),
            &[],
            None,
        )?;
        outcome_from_wire(&reply)
            .ok_or_else(|| KeydError::Broken("ensure_signed_in: no outcome".into()))
    }
}
