//! Zip archives shaped as codeload.github.com serves a repository, for the
//! skill installer's tests.

use std::io::Write;

use zip::write::SimpleFileOptions;

/// The commit the archives name in their comment.
pub const CODELOAD_COMMIT: &str = "0123456789abcdef0123456789abcdef01234567";

/// A zip as codeload makes it: every entry under `repo-main/`, the
/// commit in the comment. A name starting `!` is written as given.
pub fn codeload_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
    codeload_zip_with(entries, &[], CODELOAD_COMMIT)
}

/// [`codeload_zip`] with symlink entries `(name, target)` and a comment.
pub fn codeload_zip_with(
    entries: &[(&str, &[u8])],
    links: &[(&str, &str)],
    comment: &str,
) -> Vec<u8> {
    let mut out = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (name, body) in entries {
        let name = match name.strip_prefix('!') {
            Some(raw) => raw.to_string(),
            None => format!("repo-main/{name}"),
        };
        out.start_file(name, opts.unix_permissions(0o644)).unwrap();
        out.write_all(body).unwrap();
    }
    for (name, target) in links {
        out.add_symlink(format!("repo-main/{name}"), *target, opts)
            .unwrap();
    }
    out.set_comment(comment);
    out.finish().unwrap().into_inner()
}
