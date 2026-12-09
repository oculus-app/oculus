//! Which URLs a web page may reach: the in-app browser's tabs, the popups
//! they open, and the Canvas login window. Tauri registers its own schemes
//! (`asset:`, `ipc:`, `tauri:`) on every webview, so a page that could
//! navigate to one could reach the app's files or bridge.

/// The dev server's port (`devUrl` in `tauri.conf.json`). A release build has
/// no dev server, so a page there is whatever else took the port.
const DEV_PORT: u16 = 1420;

/// A page a tab or popup may open: `http` or `https`, never on a
/// `*.localhost` host (WebView2 serves Tauri's schemes as
/// `http://<scheme>.localhost`, and no web site lives there), and in a
/// release build not the dev server's address.
pub fn is_web_page(url: &url::Url) -> bool {
    let tauri_host = url.host_str().is_some_and(|h| {
        h.trim_end_matches('.')
            .to_ascii_lowercase()
            .ends_with(".localhost")
    });
    matches!(url.scheme(), "http" | "https")
        && !tauri_host
        && !(cfg!(not(debug_assertions)) && is_dev_server(url))
}

/// A navigation a page may make, in any frame: a web page, or a frame's own
/// local document. WebKit asks about every frame, not just the top one, and
/// sign-in and LTI pages build frames from `about:blank`, `srcdoc`, `blob:`
/// and `data:`; none of them reaches past the page that made it. Everything
/// else is refused: `file:`, Tauri's schemes, and any app's custom scheme.
pub fn may_navigate(url: &url::Url) -> bool {
    is_web_page(url)
        || matches!(url.scheme(), "blob" | "data")
        || (url.scheme() == "about" && matches!(url.path(), "blank" | "srcdoc"))
}

fn is_dev_server(url: &url::Url) -> bool {
    url.port_or_known_default() == Some(DEV_PORT)
        && match url.host() {
            Some(url::Host::Domain(host)) => {
                host.trim_end_matches('.').eq_ignore_ascii_case("localhost")
            }
            Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
            Some(url::Host::Ipv6(ip)) => {
                ip.is_loopback() || ip.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback())
            }
            None => false,
        }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> url::Url {
        s.parse().unwrap()
    }

    #[test]
    fn tabs_and_popups_open_only_web_pages() {
        for ok in ["https://canvas.example/courses/1", "http://example.com/"] {
            assert!(is_web_page(&url(ok)), "{ok}");
        }
        for refused in [
            "file:///etc/passwd",
            "asset://localhost/%2FUsers%2Fs%2Fnotes.md",
            "http://asset.localhost/x",
            "tauri://localhost/index.html",
            "ipc://localhost/plugin",
            "zoommtg://zoom.us/join?confno=1",
            "http://ipc.localhost/plugin:fs",
            "https://tauri.localhost/",
            "http://tauri.localhost./",
            "https://asset.localhost./x",
            "http://ipc.localhost./cmd",
            "http://TAURI.LOCALHOST./",
            "javascript:alert(1)",
            "about:blank",
            "data:text/html,<p>x</p>",
        ] {
            assert!(!is_web_page(&url(refused)), "{refused}");
        }
        // A server the student runs on their own machine is a page.
        assert!(is_web_page(&url("http://localhost:8888/lab")));
    }

    #[test]
    fn frames_may_load_their_own_local_documents_but_nothing_of_the_apps() {
        for ok in [
            "https://idp.example/sso",
            "about:blank",
            "about:srcdoc",
            "blob:https://lti.example/7d2c",
            "data:text/html,<p>x</p>",
        ] {
            assert!(may_navigate(&url(ok)), "{ok}");
        }
        for refused in [
            "file:///Users/s/Library",
            "asset://localhost/%2FUsers",
            "http://asset.localhost/C:/Users",
            "tauri://localhost/",
            "ipc://localhost/cmd",
            "about:config",
            "msteams://teams.microsoft.com/l/meetup",
            "javascript:alert(1)",
        ] {
            assert!(!may_navigate(&url(refused)), "{refused}");
        }
    }

    #[test]
    fn the_dev_server_is_a_page_only_in_a_debug_build() {
        for dev in [
            "http://localhost:1420/",
            "http://localhost.:1420/",
            "http://127.0.0.1:1420/x",
            "http://127.0.0.2:1420/",
            "http://127.255.255.254:1420/",
            "http://[::1]:1420/",
            "http://[::ffff:127.0.0.1]:1420/",
            "http://[::ffff:127.0.0.2]:1420/",
        ] {
            assert_eq!(is_web_page(&url(dev)), cfg!(debug_assertions), "{dev}");
            assert_eq!(may_navigate(&url(dev)), cfg!(debug_assertions), "{dev}");
        }
        assert!(is_web_page(&url("http://localhost:1421/")));
        assert!(is_web_page(&url("https://example.com:1420/")));
        assert!(is_web_page(&url("http://[::ffff:93.184.216.34]:1420/")));
    }
}
