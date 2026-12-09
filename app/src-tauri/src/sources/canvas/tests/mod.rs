//! `Canvas` against a stand-in oculus-keyd that speaks the wire, and a fake
//! HTTP server for the hosts a redirect leaves Canvas for.

mod calendar;
mod direct;
mod download;
mod expiry;
mod governor;
mod listing_cache;
mod redirects;
mod requests;
mod run;
mod same_name;
mod source_dates;
mod throttle;

use keyd_core::client::SignInRefusal;
use serde_json::{json, Value};

use super::Canvas;
use crate::test_support::{FakeKeyd, Scratch};

pub(super) struct Rig {
    pub canvas: Canvas,
    pub keyd: FakeKeyd,
    pub dir: Scratch,
}

impl Rig {
    /// Every `forward` request keyd saw, as (path, whole header).
    pub fn forwards(&self) -> Vec<(String, Value)> {
        self.keyd
            .requests()
            .into_iter()
            .map(|(header, _)| header)
            .filter(|h| h["op"] == "forward")
            .map(|h| (h["path"].as_str().unwrap_or("").to_string(), h))
            .collect()
    }

    pub fn paths(&self) -> Vec<String> {
        self.forwards().into_iter().map(|(path, _)| path).collect()
    }
}

/// A Canvas whose oculus-keyd answers every request with `handler`.
pub(super) fn rig<H>(handler: H) -> Rig
where
    H: Fn(&Value, &[u8]) -> (Value, Vec<u8>) + Send + 'static,
{
    let dir = Scratch::new("canvas");
    let unimelb = crate::sources::institution::unimelb();
    crate::sources::institution::save(&dir, &unimelb).unwrap();
    let keyd = FakeKeyd::start(&dir, handler);
    Rig {
        canvas: Canvas::open(&dir),
        keyd,
        dir,
    }
}

/// A `forward` reply.
pub(super) fn answer(status: u16, headers: &[(&str, &str)], body: &[u8]) -> (Value, Vec<u8>) {
    let headers: Vec<[&str; 2]> = headers.iter().map(|(k, v)| [*k, *v]).collect();
    (json!({"status": status, "headers": headers}), body.to_vec())
}

/// A sign-in keyd refused because automatic sign-in is paused, as an
/// internal keyd puts it in a reply's `signin`.
pub(super) fn paused() -> Value {
    json!({"result": "error", "code": "paused", "detail": "a rejected password"})
}

/// A sign-in keyd refused because the student signed out.
pub(super) fn signed_out() -> Value {
    json!({"result": "error", "code": "signed_out"})
}

/// What an error from a signed-out session says: the sign-in's reason in an
/// internal build, the plain expiry in a published one.
pub(super) const SIGNED_OUT_SAYS: &str = if cfg!(feature = "internal-okta") {
    "Signed out"
} else {
    "sign in again from Settings"
};

/// What the client reads from that `signin`: the sign-in's error in an
/// internal build, nothing in a published one, which never reads it.
pub(super) fn read(signin: Value) -> Option<SignInRefusal> {
    #[cfg(feature = "internal-okta")]
    return keyd_core::okta::refused_signin_from_wire(&json!({ "signin": signin }));
    #[cfg(not(feature = "internal-okta"))]
    {
        let _ = signin;
        None
    }
}

/// A `forward` reply for a rejected request whose sign-in was refused.
pub(super) fn refused(
    status: u16,
    headers: &[(&str, &str)],
    body: &[u8],
    signin: Value,
) -> (Value, Vec<u8>) {
    let (mut header, body) = answer(status, headers, body);
    header["signin"] = signin;
    (header, body)
}

pub(super) const CANVAS: &str = "https://canvas.lms.unimelb.edu.au";
