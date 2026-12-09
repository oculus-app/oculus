//! The per-spawn password `opencode serve` demands on every request. Without
//! it any local process (or a web page that guesses the predictable port) can
//! drive the server, which holds provider keys and runs tools.

use base64::Engine as _;
use ring::rand::{SecureRandom, SystemRandom};

/// opencode's default `OPENCODE_SERVER_USERNAME`.
pub(super) const USERNAME: &str = "opencode";

/// The `Authorization` value for one server. No `Display`, and a redacting
/// `Debug`, so it cannot reach a log line by formatting.
pub(super) struct BasicAuth(String);

impl BasicAuth {
    /// A fresh 32-byte hex password and the header that answers it. Fails
    /// when the system random source does: a guessable password is worse
    /// than no server.
    pub(super) fn generate() -> Result<(String, Self), String> {
        let mut bytes = [0u8; 32];
        SystemRandom::new()
            .fill(&mut bytes)
            .map_err(|_| "could not draw a password for opencode serve".to_string())?;
        let password: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        let auth = Self::for_password(&password);
        Ok((password, auth))
    }

    pub(super) fn for_password(password: &str) -> Self {
        let pair = format!("{USERNAME}:{password}");
        Self(format!(
            "Basic {}",
            base64::engine::general_purpose::STANDARD.encode(pair)
        ))
    }

    pub(super) fn header(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for BasicAuth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("BasicAuth(<redacted>)")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_header_is_basic_over_the_opencode_user() {
        let auth = BasicAuth::for_password("hunter2");
        // base64("opencode:hunter2")
        assert_eq!(auth.header(), "Basic b3BlbmNvZGU6aHVudGVyMg==");
    }

    #[test]
    fn each_spawn_draws_a_fresh_64_char_hex_password() {
        let (a, auth_a) = BasicAuth::generate().unwrap();
        let (b, _) = BasicAuth::generate().unwrap();
        assert_eq!(a.len(), 64);
        assert!(a.bytes().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
        assert_eq!(auth_a.header(), BasicAuth::for_password(&a).header());
    }

    #[test]
    fn debug_never_prints_the_header() {
        let auth = BasicAuth::for_password("hunter2");
        let shown = format!("{auth:?}");
        assert!(!shown.contains("b3Blbm"), "{shown}");
    }
}
