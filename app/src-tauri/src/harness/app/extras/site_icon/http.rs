//! HTTPS-only GETs with bounded bodies and no credentials or cookies.

use std::io::{self, Read};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, ToSocketAddrs};
use std::time::{Duration, Instant};

use url::Url;

use super::dns_name;

const TIMEOUT: Duration = Duration::from_secs(8);
const MAX_REDIRECTS: usize = 5;

/// The final URL and body of a successful GET.
pub(super) struct Response {
    pub url: Url,
    pub body: Vec<u8>,
}

/// A completed request returns a body or a reachable miss. Fixtures can
/// supply both outcomes and request failures without opening a socket.
pub(super) trait Get: Fn(&Url, u64) -> Result<Option<Response>, ()> + Send + Sync {}

impl<T: Fn(&Url, u64) -> Result<Option<Response>, ()> + Send + Sync> Get for T {}

/// Restrict every hop, including redirects and URLs discovered in HTML.
pub(super) fn allowed(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(dns_name)
}

/// Keep DNS aliases for local or private addresses out of the connection pool.
fn resolve_public(host: &str) -> io::Result<Vec<SocketAddr>> {
    Ok(host
        .to_socket_addrs()?
        .filter(|addr| public_address(addr.ip()))
        .collect())
}

fn public_address(ip: IpAddr) -> bool {
    fn public_v4(ip: Ipv4Addr) -> bool {
        let [a, b, c, _] = ip.octets();
        a != 0
            && a < 224
            && !(a == 100 && (64..=127).contains(&b))
            && !(a == 192 && b == 0 && c == 0)
            && !(a == 198 && (18..=19).contains(&b))
            && !ip.is_private()
            && !ip.is_loopback()
            && !ip.is_link_local()
            && !ip.is_documentation()
    }
    match ip {
        IpAddr::V4(ip) => public_v4(ip),
        IpAddr::V6(ip) => ip.to_ipv4_mapped().map_or_else(
            || (ip.segments()[0] & 0xe000) == 0x2000 && ip.segments()[..2] != [0x2001, 0xdb8],
            public_v4,
        ),
    }
}

/// Use a fresh agent per hop because the workspace enables ureq's cookie
/// store. Handle redirects here so the next GET is checked before it is sent.
pub(super) fn get(url: &Url, limit: u64) -> Result<Option<Response>, ()> {
    if !allowed(url) {
        return Ok(None);
    }
    let deadline = Instant::now() + TIMEOUT;
    let mut url = url.clone();
    let mut redirects = 0;
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(());
        }
        let agent = ureq::AgentBuilder::new()
            .https_only(true)
            .try_proxy_from_env(false)
            .resolver(resolve_public)
            .timeout_connect(remaining)
            .timeout(remaining)
            .user_agent("Oculus")
            .redirects(0)
            .build();
        let response = match agent.get(url.as_str()).call() {
            Ok(response) => response,
            Err(ureq::Error::Status(..)) => return Ok(None),
            Err(ureq::Error::Transport(_)) => return Err(()),
        };
        if matches!(response.status(), 301 | 302 | 303 | 307 | 308) {
            let next = response
                .header("Location")
                .and_then(|location| url.join(location).ok());
            if let Some(next) = next.filter(allowed).filter(|_| redirects < MAX_REDIRECTS) {
                url = next;
                redirects += 1;
                continue;
            }
        }
        if !(200..300).contains(&response.status()) {
            return Ok(None);
        }
        let mut body = Vec::new();
        response
            .into_reader()
            .take(limit)
            .read_to_end(&mut body)
            .map_err(|_| ())?;
        return Ok(Some(Response { url, body }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_request_hop_needs_https_and_a_dns_name_without_credentials() {
        for url in [
            "http://example.com/",
            "https://127.0.0.1/",
            "https://[::1]/",
            "https://router.home.arpa/",
            "https://user:secret@example.com/",
        ] {
            assert!(!allowed(&Url::parse(url).unwrap()), "{url}");
        }
        assert!(allowed(&Url::parse("https://static.example.com/").unwrap()));
    }

    #[test]
    fn dns_results_must_be_public_addresses() {
        for address in [
            "127.0.0.1",
            "169.254.1.1",
            "192.168.0.1",
            "100.64.0.1",
            "::1",
            "fe80::1",
            "fd00::1",
            "::ffff:127.0.0.1",
        ] {
            assert!(!public_address(address.parse().unwrap()), "{address}");
        }
        for address in ["8.8.8.8", "2606:4700::1111"] {
            assert!(public_address(address.parse().unwrap()), "{address}");
        }
    }
}
