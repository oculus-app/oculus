//! Whether an EPUB's content is encrypted. `META-INF/encryption.xml` also
//! lists fonts that are only obfuscated (IDPF's and Adobe's font
//! algorithms), which every reader undoes; any other algorithm is DRM, as are
//! Adobe's `rights.xml` and Apple's `sinf.xml`.

use quick_xml::events::Event;

use super::package::Archive;
use super::xml::{attr, local, reader};

/// The font obfuscation algorithms: not DRM.
const FONT_OBFUSCATION: [&str; 2] = [
    "http://www.idpf.org/2008/embedding",
    "http://ns.adobe.com/pdf/enc#RC",
];

pub(super) fn protected(archive: &mut Archive) -> bool {
    if archive.has("META-INF/rights.xml") || archive.has("META-INF/sinf.xml") {
        return true;
    }
    let Some(text) = archive.text("META-INF/encryption.xml") else {
        return false;
    };
    let mut xml = reader(&text);
    loop {
        match xml.read_event() {
            Ok(Event::Start(e) | Event::Empty(e)) if local(&e) == "encryptionmethod" => {
                let algorithm = attr(&e, "Algorithm").unwrap_or_default();
                if !FONT_OBFUSCATION.contains(&algorithm.trim()) {
                    return true;
                }
            }
            Ok(Event::Eof) => return false,
            // An encryption.xml that can't be read is taken at its word.
            Err(_) => return true,
            Ok(_) => {}
        }
    }
}
