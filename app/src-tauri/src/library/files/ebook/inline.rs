//! A chapter's pictures, stylesheets and fonts as `data:` URLs, within one
//! budget per chapter: what does not fit is left as its link, which the
//! sandboxed frame can't load, and the chapter says so.

use base64::Engine;

use super::package::{Archive, Package, MAX_PART};
use super::xml::{dir_of, has_scheme, resolve};

pub(super) struct Inliner<'a> {
    pub archive: &'a mut Archive,
    pub package: &'a Package,
    /// Bytes of `data:` URLs still allowed.
    pub budget: u64,
    /// Something was left out for the budget.
    pub over: bool,
}

impl Inliner<'_> {
    /// `href` (from the file at `from`) as a `data:` URL, or `None` to leave
    /// it as written: external, missing, or past the budget.
    pub(super) fn data_url(&mut self, from: &str, href: &str) -> Option<String> {
        let path = resolve(dir_of(from), href)?;
        let bytes = self.archive.read(&path, MAX_PART)?;
        let mime = self
            .package
            .media_type_of(&path)
            .filter(|m| !m.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| guess(&path).to_string());
        let size = (bytes.len() as u64).div_ceil(3) * 4 + mime.len() as u64 + 13;
        if size > self.budget {
            self.over = true;
            return None;
        }
        self.budget -= size;
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        Some(format!("data:{mime};base64,{encoded}"))
    }

    /// The stylesheet at `href` (from `from`), its own `url()`s inlined.
    pub(super) fn stylesheet(&mut self, from: &str, href: &str) -> Option<String> {
        let path = resolve(dir_of(from), href)?;
        let bytes = self.archive.read(&path, MAX_PART)?;
        let css = String::from_utf8_lossy(&bytes).into_owned();
        if css.len() as u64 > self.budget {
            self.over = true;
            return None;
        }
        self.budget -= css.len() as u64;
        Some(self.css(&path, &css))
    }

    /// `css` (written in the file at `from`) with each relative `url()`
    /// inlined.
    pub(super) fn css(&mut self, from: &str, css: &str) -> String {
        let mut out = String::with_capacity(css.len());
        let mut rest = css;
        while let Some(at) = find_url(rest) {
            out.push_str(&rest[..at]);
            let after = &rest[at + 4..];
            let Some(close) = after.find(')') else {
                out.push_str(&rest[at..]);
                return out;
            };
            let inner = after[..close].trim();
            let href = inner.trim_matches(['"', '\'']);
            match self.inlinable(href).and_then(|h| self.data_url(from, h)) {
                Some(url) => {
                    out.push_str("url(\"");
                    out.push_str(&url);
                    out.push_str("\")");
                }
                None => {
                    out.push_str("url(");
                    out.push_str(&after[..close]);
                    out.push(')');
                }
            }
            rest = &after[close + 1..];
        }
        out.push_str(rest);
        out
    }

    fn inlinable<'h>(&self, href: &'h str) -> Option<&'h str> {
        (!href.is_empty() && !href.starts_with('#') && !has_scheme(href)).then_some(href)
    }
}

/// The byte offset of the next `url(`, in any case.
fn find_url(css: &str) -> Option<usize> {
    css.as_bytes()
        .windows(4)
        .position(|w| w.eq_ignore_ascii_case(b"url("))
}

/// A media type by extension, for a file the manifest leaves out.
fn guess(path: &str) -> &'static str {
    let ext = path
        .rsplit('.')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "css" => "text/css",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        _ => "application/octet-stream",
    }
}
