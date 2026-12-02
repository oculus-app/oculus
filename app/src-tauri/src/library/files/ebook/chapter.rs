//! A chapter's XHTML made safe and whole for the sandboxed frame: scripts,
//! frames, plugins, `<base>`, refresh and `on*` handlers removed, and
//! `javascript:` links emptied; its pictures and stylesheets inlined
//! (`inline`); links to the web kept but never fetched here. The output is
//! HTML, so an XHTML self-closed `<a id="p1"/>` or `<div/>` is written open
//! and closed, which an HTML parser would otherwise read as an open tag.

use quick_xml::events::{BytesStart, Event};

use super::inline::Inliner;
use super::xml::{attr, entity, local, local_end, reader, unescape};

/// Dropped with everything inside them.
const DROPPED: [&str; 9] = [
    "script", "iframe", "frame", "frameset", "object", "embed", "applet", "noscript", "template",
];

/// HTML's void elements: the only ones written self-closed.
const VOID: [&str; 13] = [
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track",
    "wbr",
];

/// Attributes naming a picture, inlined when the book has it.
const PICTURE_ATTRS: [&str; 3] = ["src", "href", "poster"];

/// `xhtml` (the chapter at archive path `path`) rewritten.
pub(super) fn rewrite(xhtml: &str, path: &str, inliner: &mut Inliner<'_>) -> String {
    let mut out = String::with_capacity(xhtml.len() + 64);
    out.push_str("<!DOCTYPE html>\n");
    let mut xml = reader(xhtml);
    // Depth inside a dropped element (0: not in one).
    let mut dropping = 0usize;
    // The text of a `<style>` being read, written once it ends.
    let mut style: Option<String> = None;
    loop {
        let event = match xml.read_event() {
            Ok(Event::Eof) => break,
            Ok(event) => event,
            // Past a fault the rest is not trusted: what came before stands.
            Err(_) => break,
        };
        if dropping > 0 {
            match event {
                Event::Start(_) => dropping += 1,
                Event::End(_) => dropping -= 1,
                _ => {}
            }
            continue;
        }
        if let Some(css) = style.as_mut() {
            match event {
                Event::Text(t) => css.push_str(&t.decode().unwrap_or_default()),
                Event::CData(t) => css.push_str(&t.decode().unwrap_or_default()),
                Event::GeneralRef(r) => css.extend(entity(&r)),
                Event::End(e) if local_end(&e) == "style" => {
                    let css = style.take().unwrap_or_default();
                    write_style(&mut out, &inliner.css(path, &css));
                }
                _ => {}
            }
            continue;
        }
        match event {
            Event::Start(e) => {
                let name = local(&e);
                if DROPPED.contains(&name.as_str()) {
                    dropping = 1;
                } else if name == "style" {
                    style = Some(String::new());
                } else if keep_element(&name, &e) {
                    open_tag(&mut out, &e, &name, path, inliner);
                    out.push('>');
                } else {
                    dropping = 1;
                }
            }
            Event::Empty(e) => {
                let name = local(&e);
                if name == "link" {
                    link(&mut out, &e, path, inliner);
                } else if DROPPED.contains(&name.as_str()) || !keep_element(&name, &e) {
                } else if VOID.contains(&name.as_str()) {
                    open_tag(&mut out, &e, &name, path, inliner);
                    out.push_str("/>");
                } else {
                    open_tag(&mut out, &e, &name, path, inliner);
                    out.push_str("></");
                    out.push_str(&qname(&e));
                    out.push('>');
                }
            }
            Event::End(e) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                if !VOID.contains(&local_end(&e).as_str()) {
                    out.push_str("</");
                    out.push_str(&name);
                    out.push('>');
                }
            }
            Event::Text(t) => out.push_str(&String::from_utf8_lossy(&t)),
            Event::GeneralRef(r) => {
                out.push('&');
                out.push_str(&String::from_utf8_lossy(&r));
                out.push(';');
            }
            Event::CData(t) => out.push_str(&escape(&t.decode().unwrap_or_default())),
            Event::Comment(_) | Event::Decl(_) | Event::PI(_) | Event::DocType(_) => {}
            Event::Eof => break,
        }
    }
    out
}

/// False for an element that is dropped whole though not in [`DROPPED`]:
/// `<base>`, a refresh or other `http-equiv` `<meta>`, and a `<link>` that
/// opens (a stylesheet is only ever self-closed).
fn keep_element(name: &str, e: &BytesStart<'_>) -> bool {
    match name {
        "base" | "link" => false,
        "meta" => attr(e, "http-equiv").is_none(),
        _ => true,
    }
}

/// A `<link>`: a stylesheet becomes `<style>`, anything else goes.
fn link(out: &mut String, e: &BytesStart<'_>, path: &str, inliner: &mut Inliner<'_>) {
    let stylesheet = attr(e, "rel").is_some_and(|rel| {
        rel.split_whitespace()
            .any(|r| r.eq_ignore_ascii_case("stylesheet"))
    });
    if let (true, Some(href)) = (stylesheet, attr(e, "href")) {
        if let Some(css) = inliner.stylesheet(path, &href) {
            write_style(out, &css);
        }
    }
}

fn write_style(out: &mut String, css: &str) {
    out.push_str("<style>");
    // Nothing in the sheet may end the element early.
    out.push_str(&css.replace("</", "<\\/"));
    out.push_str("</style>");
}

fn qname(e: &BytesStart<'_>) -> String {
    String::from_utf8_lossy(e.name().as_ref()).into_owned()
}

/// `<name attrs` without its closing `>`: handlers, `srcset` and
/// `javascript:` URLs dropped, pictures inlined.
fn open_tag(
    out: &mut String,
    e: &BytesStart<'_>,
    name: &str,
    path: &str,
    inliner: &mut Inliner<'_>,
) {
    out.push('<');
    out.push_str(&qname(e));
    for a in e.attributes().with_checks(false).flatten() {
        let key = String::from_utf8_lossy(a.key.as_ref()).into_owned();
        let local_key = String::from_utf8_lossy(a.key.local_name().as_ref()).to_ascii_lowercase();
        if local_key.starts_with("on") || local_key == "srcset" {
            continue;
        }
        let value = unescape(&String::from_utf8_lossy(&a.value));
        let squashed: String = value
            .chars()
            .filter(|c| !c.is_whitespace() && !c.is_control())
            .collect();
        if squashed.to_ascii_lowercase().starts_with("javascript:") {
            continue;
        }
        let picture = PICTURE_ATTRS.contains(&local_key.as_str())
            && matches!(name, "img" | "image" | "video" | "source" | "input" | "use");
        let value = match picture.then(|| inliner.data_url(path, &value)).flatten() {
            Some(url) => url,
            None => value,
        };
        out.push(' ');
        out.push_str(&key);
        out.push_str("=\"");
        out.push_str(&escape(&value).replace('"', "&quot;"));
        out.push('"');
    }
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}
