//! Whether an address is on the public internet, for fetches a web page can
//! steer (site icons, favicons): resolving a name through
//! [`resolve_public`] keeps loopback, private, link-local, CGNAT,
//! multicast, documentation and unspecified addresses out of the connection,
//! however the name or a redirect reached them.

use std::io;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, ToSocketAddrs};

/// A ureq resolver: `netloc`'s addresses, less any that are not public. A
/// name with none left fails to connect.
pub fn resolve_public(netloc: &str) -> io::Result<Vec<SocketAddr>> {
    Ok(netloc
        .to_socket_addrs()?
        .filter(|addr| public_address(addr.ip()))
        .collect())
}

pub fn public_address(ip: IpAddr) -> bool {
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
        // Global unicast (2000::/3) only: no loopback, ULA, link-local,
        // multicast or unspecified; less the documentation prefix.
        IpAddr::V6(ip) => ip.to_ipv4_mapped().map_or_else(
            || (ip.segments()[0] & 0xe000) == 0x2000 && ip.segments()[..2] != [0x2001, 0xdb8],
            public_v4,
        ),
        IpAddr::V4(ip) => public_v4(ip),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_addresses_pass() {
        for address in [
            "0.0.0.0",
            "127.0.0.1",
            "10.1.2.3",
            "172.16.0.1",
            "192.168.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "::",
            "::1",
            "fe80::1",
            "fd00::1",
            "ff02::1",
            "::ffff:127.0.0.1",
            "::ffff:10.0.0.1",
            "2001:db8::1",
        ] {
            assert!(!public_address(address.parse().unwrap()), "{address}");
        }
        for address in ["8.8.8.8", "1.1.1.1", "2606:4700::1111"] {
            assert!(public_address(address.parse().unwrap()), "{address}");
        }
    }

    #[test]
    fn a_loopback_name_resolves_to_nothing() {
        assert!(resolve_public("127.0.0.1:443").unwrap().is_empty());
        assert!(resolve_public("[::1]:80").unwrap().is_empty());
    }
}
