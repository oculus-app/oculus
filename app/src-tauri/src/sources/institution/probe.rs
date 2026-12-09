//! Where Canvas's sign-in leads with no session, for detecting a
//! university's identity provider (`configure::detect_sign_in`).
//!
//! The redirects are walked by hand, so the landing is known and cookies are
//! filed per host: an IdP's cookie never goes to Canvas, nor Canvas's to the
//! IdP. Each request has an agent of its own, since the app's ureq jars
//! cookies itself (`cookies`) and a fresh agent has none to add.

use std::collections::BTreeMap;
use std::time::Duration;

/// Browser-shaped, as a sign-in page may refuse anything else.
const USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const TIMEOUT: Duration = Duration::from_secs(30);
const MAX_HOPS: usize = 10;

/// Cookies kept per host, by the rule keyd's session uses
/// (`keyd_core::session::cookie`).
#[derive(Default)]
struct Jar(BTreeMap<String, BTreeMap<String, String>>);

impl Jar {
    fn absorb(&mut self, host: &str, resp: &ureq::Response) {
        let now = keyd_core::clock::now_secs();
        let jar = self.0.entry(host.to_string()).or_default();
        for raw in resp.all("set-cookie") {
            let Some(cookie) = keyd_core::session::cookie::parse_set_cookie(raw, now) else {
                continue;
            };
            let value = cookie.value.trim_matches('"');
            if cookie.remove || value.is_empty() {
                jar.remove(cookie.name);
            } else {
                jar.insert(cookie.name.to_string(), value.to_string());
            }
        }
    }

    fn header(&self, host: &str) -> String {
        self.0
            .get(host)
            .map(|m| {
                m.iter()
                    .map(|(k, v)| format!("{k}={v}"))
                    .collect::<Vec<_>>()
                    .join("; ")
            })
            .unwrap_or_default()
    }
}

/// Follows `start`'s redirects with no session, and returns where they land
/// and that page's body.
pub(super) fn walk(start: &str) -> Result<(url::Url, String), String> {
    let mut url = url::Url::parse(start).map_err(|e| e.to_string())?;
    let mut jar = Jar::default();
    for _ in 0..MAX_HOPS {
        let host = url.host_str().unwrap_or_default().to_string();
        let agent = ureq::AgentBuilder::new()
            .redirects(0)
            .timeout(TIMEOUT)
            .user_agent(USER_AGENT)
            .build();
        let mut req = agent.get(url.as_str()).set("Accept-Encoding", "identity");
        let cookie = jar.header(&host);
        if !cookie.is_empty() {
            req = req.set("Cookie", &cookie);
        }
        let resp = match req.call() {
            Ok(r) | Err(ureq::Error::Status(_, r)) => r,
            Err(e) => return Err(e.to_string()),
        };
        jar.absorb(&host, &resp);
        if (300..400).contains(&resp.status()) {
            let to = resp
                .header("Location")
                .ok_or_else(|| "a redirect without a Location".to_string())?;
            url = url
                .join(to)
                .map_err(|e| format!("a bad redirect target: {e}"))?;
            continue;
        }
        return Ok((url, resp.into_string().unwrap_or_default()));
    }
    Err("the sign-in redirects loop".to_string())
}

/// Whether a landing is Okta's sign-in widget: the one IdP an internal build
/// can sign in to headlessly (`keyd_core::okta`).
#[cfg(feature = "internal-okta")]
pub(super) fn is_okta_page(html: &str) -> bool {
    keyd_core::okta::is_okta_page(html)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cookies_are_filed_per_host() {
        let mut jar = Jar::default();
        jar.0
            .entry("a.example".into())
            .or_default()
            .insert("sid".into(), "1".into());
        assert_eq!(jar.header("a.example"), "sid=1");
        assert_eq!(jar.header("b.example"), "");
    }

    #[test]
    fn a_walk_follows_redirects_carrying_each_hosts_cookies() {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let base = format!("http://{}", server.server_addr().to_ip().unwrap());
        let seen = std::thread::spawn(move || {
            let mut cookies = Vec::new();
            for (n, req) in server.incoming_requests().take(3).enumerate() {
                cookies.push(
                    req.headers()
                        .iter()
                        .find(|h| h.field.equiv("Cookie"))
                        .map(|h| h.value.to_string()),
                );
                let resp = match n {
                    0 => tiny_http::Response::from_string("")
                        .with_status_code(302)
                        .with_header(header("Location", "/login/saml"))
                        .with_header(header("Set-Cookie", "canvas=anon; Path=/")),
                    1 => tiny_http::Response::from_string("")
                        .with_status_code(302)
                        .with_header(header("Location", "/idp")),
                    _ => tiny_http::Response::from_string("<form>idp</form>"),
                };
                req.respond(resp).unwrap();
            }
            cookies
        });
        let (landed, body) = walk(&format!("{base}/login")).unwrap();
        assert_eq!(landed.path(), "/idp");
        assert_eq!(body, "<form>idp</form>");
        assert_eq!(
            seen.join().unwrap(),
            [
                None,
                Some("canvas=anon".to_string()),
                Some("canvas=anon".to_string())
            ]
        );
    }

    fn header(name: &str, value: &str) -> tiny_http::Header {
        tiny_http::Header::from_bytes(name, value).unwrap()
    }
}
