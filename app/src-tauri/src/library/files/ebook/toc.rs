//! Chapter titles from the book's table of contents: the EPUB 3 navigation
//! document (the manifest item with the `nav` property, its `toc` nav), else
//! the EPUB 2 NCX. Each archive path keeps the first title that points at it.

use std::collections::HashMap;

use quick_xml::events::Event;

use super::package::{squash, Archive, Package};
use super::xml::{attr, dir_of, entity, local, local_end, reader, resolve};

/// Titles by archive path (fragment dropped).
pub(super) fn titles(archive: &mut Archive, package: &Package) -> HashMap<String, String> {
    let nav = package
        .manifest
        .values()
        .find(|item| item.properties.split_whitespace().any(|p| p == "nav"));
    if let Some(item) = nav {
        if let Some(text) = archive.text(&item.path) {
            let found = from_nav(&text, dir_of(&item.path));
            if !found.is_empty() {
                return found;
            }
        }
    }
    let ncx = package
        .ncx
        .as_ref()
        .and_then(|id| package.manifest.get(id))
        .or_else(|| {
            package
                .manifest
                .values()
                .find(|item| item.media_type == "application/x-dtbncx+xml")
        });
    match ncx.and_then(|item| Some((archive.text(&item.path)?, dir_of(&item.path).to_string()))) {
        Some((text, base)) => from_ncx(&text, &base),
        None => HashMap::new(),
    }
}

fn keep(titles: &mut HashMap<String, String>, base: &str, href: &str, title: &str) {
    let title = squash(title);
    if let (Some(path), false) = (resolve(base, href), title.is_empty()) {
        titles.entry(path).or_insert(title);
    }
}

/// The links of the `nav` whose `epub:type` is `toc`.
fn from_nav(text: &str, base: &str) -> HashMap<String, String> {
    let mut titles = HashMap::new();
    let mut xml = reader(text);
    // Depth inside the toc nav (0: outside), and the link being read.
    let mut depth = 0usize;
    let mut link: Option<(String, String)> = None;
    loop {
        let event = match xml.read_event() {
            Ok(Event::Eof) | Err(_) => break,
            Ok(event) => event,
        };
        match event {
            Event::Start(e) => {
                let name = local(&e);
                if depth > 0 {
                    depth += 1;
                    if name == "a" {
                        link = attr(&e, "href").map(|href| (href, String::new()));
                    }
                } else if name == "nav"
                    && attr(&e, "type").is_some_and(|t| t.split_whitespace().any(|t| t == "toc"))
                {
                    depth = 1;
                }
            }
            Event::End(e) => {
                if depth == 0 {
                    continue;
                }
                depth -= 1;
                if local_end(&e) == "a" {
                    if let Some((href, title)) = link.take() {
                        keep(&mut titles, base, &href, &title);
                    }
                }
            }
            Event::Text(t) => {
                if let Some((_, title)) = link.as_mut() {
                    title.push_str(&t.decode().unwrap_or_default());
                }
            }
            Event::GeneralRef(r) => {
                if let (Some((_, title)), Some(c)) = (link.as_mut(), entity(&r)) {
                    title.push(c);
                }
            }
            _ => {}
        }
    }
    titles
}

/// Each `navPoint`'s label and `content src`.
fn from_ncx(text: &str, base: &str) -> HashMap<String, String> {
    let mut titles = HashMap::new();
    let mut xml = reader(text);
    let mut label: Option<String> = None;
    let mut reading = false;
    loop {
        let event = match xml.read_event() {
            Ok(Event::Eof) | Err(_) => break,
            Ok(event) => event,
        };
        match event {
            Event::Start(e) if local(&e) == "text" => {
                reading = true;
                label = Some(String::new());
            }
            Event::End(e) if local_end(&e) == "text" => reading = false,
            Event::Start(e) | Event::Empty(e) if local(&e) == "content" => {
                if let (Some(src), Some(title)) = (attr(&e, "src"), label.take()) {
                    keep(&mut titles, base, &src, &title);
                }
            }
            Event::Text(t) if reading => {
                if let Some(title) = label.as_mut() {
                    title.push_str(&t.decode().unwrap_or_default());
                }
            }
            Event::GeneralRef(r) if reading => {
                if let (Some(title), Some(c)) = (label.as_mut(), entity(&r)) {
                    title.push(c);
                }
            }
            _ => {}
        }
    }
    titles
}
