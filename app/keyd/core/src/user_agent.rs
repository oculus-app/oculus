//! The one User-Agent every request Oculus makes for the student sends to
//! their university's services: Canvas and Ed through `forward`, and the app's
//! own legs to Echo360, Ed's LTI hosts and an identity provider.
//!
//! It is the platform's browser string, since sign-in, LTI and launch pages
//! serve a different page (or none) to clients they do not recognise, with an
//! `Oculus` product token on the end, so a university's IT can tell the app's
//! requests from the student's browser (docs/sync.md).

/// The browser string with Oculus's token, for a university's own services.
#[cfg(not(target_os = "windows"))]
pub const BROWSER: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.3 Safari/605.1.15 Oculus";
/// The browser string with Oculus's token, for a university's own services.
#[cfg(target_os = "windows")]
pub const BROWSER: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 Edg/138.0.0.0 Oculus";

/// What a cloud API (Voyage, MinerU, Groq) is told: the app, plainly.
pub const APP: &str = "Oculus";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_browser_string_names_oculus_and_has_no_control_characters() {
        for ua in [BROWSER, APP] {
            assert!(ua.ends_with("Oculus"), "{ua}");
            assert!(ua.bytes().all(|b| (0x20..0x7f).contains(&b)), "{ua}");
        }
        assert!(BROWSER.starts_with("Mozilla/5.0 ("));
    }
}
