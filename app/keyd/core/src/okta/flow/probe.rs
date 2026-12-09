//! Whether a page is Okta's sign-in, for an internal app's detection of a
//! university's identity provider (the app walks the redirects itself).

use super::http::state_token_candidates;

/// Okta's sign-in widget, known by its container or by `OktaUtil` beside a
/// state token.
pub fn is_okta_page(html: &str) -> bool {
    html.contains("okta-signin-widget")
        || (html.contains("OktaUtil") && !state_token_candidates(html).is_empty())
}

#[cfg(test)]
mod tests {
    use super::is_okta_page;

    #[test]
    fn okta_is_known_by_its_widget_or_its_state_token() {
        assert!(is_okta_page(
            r#"<div id="okta-signin-widget-container"></div>"#
        ));
        assert!(is_okta_page(
            r#"<script>OktaUtil.x(); var config = {"stateToken":"00abcDEF123456789_-.~xyzXYZ0123"};</script>"#
        ));
        assert!(!is_okta_page("<script>OktaUtil.x();</script>"));
        assert!(!is_okta_page(
            "<form action=/idp/profile/SAML2/Redirect/SSO>"
        ));
    }
}
