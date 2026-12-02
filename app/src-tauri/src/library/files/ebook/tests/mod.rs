//! EPUBs built in the test: a package, a navigation document or an NCX,
//! chapters with scripts, handlers, pictures and a stylesheet.

mod chapter;
mod open;

use std::io::{Cursor, Write};

use zip::write::SimpleFileOptions;

use crate::test_support::{write_creating, Scratch};

pub(super) const PNG: &[u8] = b"\x89PNG\r\n\x1a\nfake";

pub(super) const CONTAINER: &str = r#"<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>"#;

/// The package: three chapters in the spine, the second missing from the
/// archive, the third titled by nothing.
pub(super) const OPF: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Discrete  Maths &amp; Logic</dc:title>
    <dc:creator>Ada Lovelace</dc:creator>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="c1" href="text/chapter%201.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="text/c2.xhtml" media-type="application/xhtml+xml"/>
    <item id="c3" href="text/c3.xhtml" media-type="application/xhtml+xml"/>
    <item id="css" href="styles/book.css" media-type="text/css"/>
    <item id="pic" href="images/fig.png" media-type="image/png"/>
    <item id="bg" href="images/bg.png" media-type="image/png"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="c1"/>
    <itemref idref="c2"/>
    <itemref idref="c3"/>
  </spine>
</package>"#;

pub(super) const NAV: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body>
  <nav epub:type="landmarks"><ol><li><a href="text/c3.xhtml">Not a title</a></li></ol></nav>
  <nav epub:type="toc"><ol>
    <li><a href="text/chapter%201.xhtml#start"><span>Sets</span>&#160;and logic</a></li>
    <li><a href="text/c2.xhtml">Relations</a></li>
  </ol></nav>
</body>
</html>"#;

pub(super) const NCX: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="p1"><navLabel><text>From the NCX</text></navLabel><content src="text/chapter%201.xhtml"/></navPoint>
  </navMap>
</ncx>"#;

pub(super) const CHAPTER: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head>
  <title>Sets</title>
  <link rel="stylesheet" type="text/css" href="../styles/book.css"/>
  <script type="text/javascript">alert('script');</script>
  <meta http-equiv="refresh" content="0; url=http://example.com"/>
  <base href="http://example.com/"/>
</head>
<body onload="alert('load')">
  <a id="p1"/>
  <h1 onclick="alert('click')">Sets &amp; logic</h1>
  <p>See <a href="javascript:alert('js')">this</a> and <a href="https://example.com/more">the web</a>.</p>
  <img src="../images/fig.png" alt="A figure" srcset="../images/fig.png 2x"/>
  <img src="https://example.com/remote.png" alt="Remote"/>
  <svg xmlns="http://www.w3.org/2000/svg"><script>alert('svg')</script><circle r="1"/></svg>
  <div/>
  <iframe src="https://example.com"><p>inside</p></iframe>
  <style>p { background: url('../images/bg.png') } p > em { color: red }</style>
</body>
</html>"#;

pub(super) const CSS: &str = "body { background: url(\"../images/bg.png\"); }";

/// The book's files, by archive path.
pub(super) fn book() -> Vec<(&'static str, Vec<u8>)> {
    vec![
        ("mimetype", b"application/epub+zip".to_vec()),
        ("META-INF/container.xml", CONTAINER.into()),
        ("OEBPS/content.opf", OPF.into()),
        ("OEBPS/nav.xhtml", NAV.into()),
        ("OEBPS/toc.ncx", NCX.into()),
        ("OEBPS/text/chapter 1.xhtml", CHAPTER.into()),
        (
            "OEBPS/text/c3.xhtml",
            b"<html xmlns=\"http://www.w3.org/1999/xhtml\"><body><p>Three</p></body></html>"
                .to_vec(),
        ),
        ("OEBPS/styles/book.css", CSS.into()),
        ("OEBPS/images/fig.png", PNG.to_vec()),
        ("OEBPS/images/bg.png", PNG.to_vec()),
    ]
}

pub(super) fn epub(files: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, body) in files {
        zip.start_file(*name, options).unwrap();
        zip.write_all(body).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

/// `files` as `courses/X/Books/book.epub` in a scratch data dir.
pub(super) fn shelf(name: &str, files: &[(&str, Vec<u8>)]) -> (Scratch, String) {
    let dir = Scratch::new(&format!("ebook-{name}"));
    let rel = "courses/X/Books/book.epub".to_string();
    write_creating(dir.join(&rel), epub(files));
    (dir, rel)
}

/// `book()` with `path` replaced by `body`, or left out when `None`.
pub(super) fn with(path: &str, body: Option<&str>) -> Vec<(&'static str, Vec<u8>)> {
    let mut files: Vec<_> = book().into_iter().filter(|(p, _)| *p != path).collect();
    if let Some(body) = body {
        let leaked: &'static str = Box::leak(path.to_string().into_boxed_str());
        files.push((leaked, body.as_bytes().to_vec()));
    }
    files
}
