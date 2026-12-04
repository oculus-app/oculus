//! Choose an icon link from a homepage and recognize downloaded image bytes.

use base64::{
    engine::general_purpose::{STANDARD, STANDARD_NO_PAD},
    Engine,
};
use scraper::{Html, Selector};
use url::Url;

use super::{http, ICON_BYTES};

/// A base64 payload can expand fourfold if every character is percent-encoded.
pub(super) const INLINE_URL_BYTES: u64 = 4 * ICON_BYTES + 1024;

/// An icon URL that can be returned directly or needs a GET.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Link {
    Inline(String),
    Remote(Url),
}

/// Pick an SVG first, then the smallest suitable PNG, then the first usable link.
pub(super) fn choose(page: &Url, bytes: &[u8]) -> Option<Link> {
    let html = Html::parse_document(&String::from_utf8_lossy(bytes));
    let selector = Selector::parse("link[rel][href]").expect("static icon link selector");
    html.select(&selector)
        .filter_map(|link| {
            let attrs = link.value();
            let rel = attrs.attr("rel")?;
            if !rel.split_ascii_whitespace().any(|token| {
                token.eq_ignore_ascii_case("icon") || token.eq_ignore_ascii_case("apple-touch-icon")
            }) {
                return None;
            }
            let href = attrs.attr("href")?.trim();
            if href.is_empty() {
                return None;
            }
            let url = page.join(href).ok()?;
            let path = url.path().to_ascii_lowercase();
            let mime = attrs.attr("type").unwrap_or_default().trim();
            let score = if mime.eq_ignore_ascii_case("image/svg+xml") || path.ends_with(".svg") {
                (0, 0)
            } else if mime.eq_ignore_ascii_case("image/png") || path.ends_with(".png") {
                icon_size(attrs.attr("sizes")).map_or((2, 0), |size| (1, size))
            } else {
                (2, 0)
            };
            Some((score, target(url, href)?))
        })
        .min_by_key(|(score, _)| *score)
        .map(|(_, link)| link)
}

/// Rank rectangular icons by their larger side when both sides are at least 32px.
fn icon_size(sizes: Option<&str>) -> Option<u32> {
    sizes?
        .split_ascii_whitespace()
        .filter_map(|size| {
            let (w, h) = size.split_once(['x', 'X'])?;
            let (w, h) = (w.parse::<u32>().ok()?, h.parse::<u32>().ok()?);
            (w.min(h) >= 32).then_some(w.max(h))
        })
        .min()
}

/// Inline images stay in their original encoding. Upgrade an HTTP link
/// before testing whether it is eligible for a remote request.
fn target(mut url: Url, href: &str) -> Option<Link> {
    if url.scheme() == "data" {
        return inline(href).map(|()| Link::Inline(href.to_string()));
    }
    if url.scheme() == "http" {
        url.set_scheme("https").ok()?;
    }
    http::allowed(&url).then_some(Link::Remote(url))
}

/// Bound the decoded image while preserving the original data URL for the caller.
fn inline(href: &str) -> Option<()> {
    if href.len() as u64 > INLINE_URL_BYTES {
        return None;
    }
    let (_, rest) = href.split_once(':')?;
    let (meta, payload) = rest.split('#').next()?.split_once(',')?;
    let mut fields = meta.split(';');
    let mime = fields.next()?.to_ascii_lowercase();
    if mime.strip_prefix("image/")?.is_empty() {
        return None;
    }
    let mut source = payload.bytes();
    let mut bytes = Vec::with_capacity(payload.len());
    while let Some(byte) = source.next() {
        if byte == b'%' {
            let digit = |byte| char::from(byte).to_digit(16).map(|n| n as u8);
            let high = digit(source.next()?)?;
            let low = digit(source.next()?)?;
            bytes.push(high << 4 | low);
        } else {
            bytes.push(byte);
        }
    }
    if fields
        .next_back()
        .is_some_and(|field| field.eq_ignore_ascii_case("base64"))
    {
        bytes.retain(|byte| !byte.is_ascii_whitespace());
        let unpadded = bytes
            .strip_suffix(b"==")
            .or_else(|| bytes.strip_suffix(b"="))
            .unwrap_or(&bytes);
        bytes = STANDARD_NO_PAD.decode(unpadded).ok()?;
    }
    (!bytes.is_empty() && bytes.len() as u64 <= ICON_BYTES).then_some(())
}

/// Encode a capped downloaded image using its signature, independent of HTTP headers.
pub(super) fn encode(bytes: &[u8]) -> Option<String> {
    if bytes.len() as u64 > ICON_BYTES {
        return None;
    }
    let mime = sniff(bytes)?;
    Some(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

fn sniff(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [137, b'P', b'N', b'G', 13, 10, 26, 10, ..] => Some("image/png"),
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [b'G', b'I', b'F', b'8', b'7' | b'9', b'a', ..] => Some("image/gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        [0, 0, 1, 0, ..] => Some("image/x-icon"),
        _ if is_svg(bytes) => Some("image/svg+xml"),
        _ => None,
    }
}

/// Allow an XML prolog before the SVG, but reject an HTML page with an embedded SVG.
fn is_svg(bytes: &[u8]) -> bool {
    let Ok(text) = std::str::from_utf8(bytes) else {
        return false;
    };
    let mut text = text.trim_start_matches('\u{feff}').trim_start();
    loop {
        if let Some(rest) = text.strip_prefix("<svg") {
            return rest.starts_with(|c: char| c.is_ascii_whitespace() || c == '>' || c == '/');
        }
        let end = if text.starts_with("<?") {
            "?>"
        } else if text.starts_with("<!--") {
            "-->"
        } else if text.starts_with("<!DOCTYPE svg") {
            ">"
        } else {
            return false;
        };
        let Some((_, rest)) = text.split_once(end) else {
            return false;
        };
        text = rest.trim_start();
    }
}
