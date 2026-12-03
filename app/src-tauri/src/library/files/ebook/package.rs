//! An EPUB's package: `META-INF/container.xml` names the OPF, whose
//! metadata gives the title and author, whose manifest lists every file
//! (path and media type) and whose spine orders the chapters.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::Path;

use quick_xml::events::Event;

use super::xml::{attr, dir_of, entity, local, local_end, reader, resolve};

/// The most any one file of the book is read into memory.
pub(super) const MAX_PART: u64 = 64 * 1024 * 1024;

/// The open zip.
pub(super) struct Archive(zip::ZipArchive<BufReader<File>>);

impl Archive {
    pub(super) fn open(path: &Path) -> Result<Archive, String> {
        let file = File::open(path).map_err(|e| format!("The book can't be opened: {e}."))?;
        zip::ZipArchive::new(BufReader::new(file))
            .map(Archive)
            .map_err(|e| format!("This isn't an EPUB Oculus can read: {e}."))
    }

    /// The bytes of `name`, `None` when the book has no such file or it is
    /// larger than `cap`.
    pub(super) fn read(&mut self, name: &str, cap: u64) -> Option<Vec<u8>> {
        let mut file = self.0.by_name(name).ok()?;
        if file.size() > cap {
            return None;
        }
        let mut bytes = Vec::new();
        file.by_ref().take(cap + 1).read_to_end(&mut bytes).ok()?;
        (bytes.len() as u64 <= cap).then_some(bytes)
    }

    pub(super) fn has(&self, name: &str) -> bool {
        self.0.index_for_name(name).is_some()
    }

    pub(super) fn text(&mut self, name: &str) -> Option<String> {
        self.read(name, MAX_PART)
            .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
    }
}

/// One manifest entry.
#[derive(Clone, Debug)]
pub(super) struct Item {
    /// Its archive path.
    pub path: String,
    pub media_type: String,
    pub properties: String,
}

#[derive(Debug, Default)]
pub(super) struct Package {
    pub title: Option<String>,
    pub author: Option<String>,
    /// By manifest id.
    pub manifest: HashMap<String, Item>,
    /// Manifest ids in reading order.
    pub spine: Vec<String>,
    /// The spine's `toc` attribute: the NCX's manifest id.
    pub ncx: Option<String>,
}

impl Package {
    /// A manifest entry's media type by its archive path.
    pub(super) fn media_type_of(&self, path: &str) -> Option<&str> {
        self.manifest
            .values()
            .find(|item| item.path == path)
            .map(|item| item.media_type.as_str())
    }
}

/// The OPF's archive path from `META-INF/container.xml`.
pub(super) fn opf_path(archive: &mut Archive) -> Result<String, String> {
    let text = archive
        .text("META-INF/container.xml")
        .ok_or("This EPUB has no META-INF/container.xml, so its chapters can't be found.")?;
    let mut xml = reader(&text);
    loop {
        match xml.read_event() {
            Ok(Event::Start(e) | Event::Empty(e)) if local(&e) == "rootfile" => {
                if let Some(path) = attr(&e, "full-path").and_then(|p| resolve("", &p)) {
                    return Ok(path);
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            Ok(_) => {}
        }
    }
    Err("This EPUB's container.xml names no package, so its chapters can't be found.".into())
}

/// Which metadata text is being read.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Capture {
    Title,
    Author,
}

/// The package at `opf` (an archive path).
pub(super) fn package(archive: &mut Archive, opf: &str) -> Result<Package, String> {
    let text = archive
        .text(opf)
        .ok_or_else(|| format!("This EPUB's package {opf} is missing."))?;
    let base = dir_of(opf);
    let mut package = Package::default();
    let mut capture: Option<(Capture, String)> = None;
    let mut xml = reader(&text);
    loop {
        let event = match xml.read_event() {
            Ok(Event::Eof) => break,
            Ok(event) => event,
            Err(e) => return Err(format!("This EPUB's package can't be read: {e}.")),
        };
        match event {
            Event::Start(e) => match local(&e).as_str() {
                "title" if package.title.is_none() => {
                    capture = Some((Capture::Title, String::new()))
                }
                "creator" if package.author.is_none() => {
                    capture = Some((Capture::Author, String::new()))
                }
                "spine" => package.ncx = attr(&e, "toc"),
                "item" => add_item(&mut package, base, &e),
                "itemref" => package.spine.extend(attr(&e, "idref")),
                _ => {}
            },
            Event::Empty(e) => match local(&e).as_str() {
                "item" => add_item(&mut package, base, &e),
                "itemref" => package.spine.extend(attr(&e, "idref")),
                "spine" => package.ncx = attr(&e, "toc"),
                _ => {}
            },
            Event::Text(t) => {
                if let Some((_, buffer)) = capture.as_mut() {
                    buffer.push_str(&t.decode().unwrap_or_default());
                }
            }
            Event::CData(t) => {
                if let Some((_, buffer)) = capture.as_mut() {
                    buffer.push_str(&t.decode().unwrap_or_default());
                }
            }
            Event::GeneralRef(r) => {
                if let (Some((_, buffer)), Some(c)) = (capture.as_mut(), entity(&r)) {
                    buffer.push(c);
                }
            }
            Event::End(e) => {
                let name = local_end(&e);
                let done = match capture.as_ref() {
                    Some((Capture::Title, _)) => name == "title",
                    Some((Capture::Author, _)) => name == "creator",
                    None => false,
                };
                if done {
                    let (kind, text) = capture.take().unwrap_or((Capture::Title, String::new()));
                    let text = squash(&text);
                    if !text.is_empty() {
                        match kind {
                            Capture::Title => package.title = Some(text),
                            Capture::Author => package.author = Some(text),
                        }
                    }
                }
            }
            _ => {}
        }
    }
    Ok(package)
}

fn add_item(package: &mut Package, base: &str, e: &quick_xml::events::BytesStart<'_>) {
    let (Some(id), Some(href)) = (attr(e, "id"), attr(e, "href")) else {
        return;
    };
    let Some(path) = resolve(base, &href) else {
        return;
    };
    package.manifest.insert(
        id,
        Item {
            path,
            media_type: attr(e, "media-type").unwrap_or_default(),
            properties: attr(e, "properties").unwrap_or_default(),
        },
    );
}

/// Runs of whitespace as one space, trimmed.
pub(super) fn squash(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}
