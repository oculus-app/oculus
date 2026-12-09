//! `site_set` and `sign_out` one at a time, in a build without the Okta
//! sign-in: `okta::Flight` does this where keyd can also be signing in.

use std::sync::Mutex;

#[derive(Default)]
pub(super) struct Flight(Mutex<()>);

impl Flight {
    /// Runs `work` with no other `exclusively` running.
    pub(super) fn exclusively<T>(&self, work: impl FnOnce() -> T) -> T {
        let _one = self.0.lock().unwrap_or_else(|p| p.into_inner());
        work()
    }
}
