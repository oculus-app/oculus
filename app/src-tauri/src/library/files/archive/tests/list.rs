use super::super::list::{list, ListedEntry, MAX_LISTED};
use super::super::walk::{DAMAGED, EMPTY, PASSWORD};
use super::{data, gzip, lab, locked, put, tar_bytes, zip_bytes, File};
use crate::library::files::view::{NOT_FOUND, OUTSIDE};

/// Each listed path and whether it is a folder.
fn paths(entries: &[ListedEntry]) -> Vec<(&str, bool)> {
    entries.iter().map(|e| (e.path.as_str(), e.dir)).collect()
}

/// `src/` holds only a hidden folder, so it is not listed either.
const LAB: [(&str, bool); 4] = [
    ("data", true),
    ("docs", true),
    ("docs/notes.md", false),
    ("main.py", false),
];

#[test]
fn a_zip_lists_its_safe_entries_and_counts_the_refused() {
    let dir = data("list-zip");
    let rel = put(&dir, "courses/X/Labs/lab.zip", &zip_bytes(&lab()));
    let listing = list(&dir, &rel, MAX_LISTED).unwrap();
    assert_eq!(paths(&listing.entries), LAB);
    assert_eq!(listing.refused, 3);
    assert!(!listing.truncated);
    assert_eq!(listing.unsupported, None);
    let main = listing
        .entries
        .iter()
        .find(|e| e.path == "main.py")
        .unwrap();
    assert_eq!(main.size, 12);
    assert!(main.modified.is_some());
}

#[test]
fn a_tar_and_a_tgz_list_alike() {
    let dir = data("list-tar");
    let tar = tar_bytes(&lab());
    for rel in [
        put(&dir, "courses/X/Labs/lab.tar", &tar),
        put(&dir, "courses/X/Labs/lab.tar.gz", &gzip(&tar)),
        put(&dir, "courses/X/Labs/lab.tgz", &gzip(&tar)),
    ] {
        let listing = list(&dir, &rel, MAX_LISTED).unwrap();
        assert_eq!(paths(&listing.entries), LAB, "{rel}");
        assert_eq!(listing.refused, 3, "{rel}");
        let main = listing
            .entries
            .iter()
            .find(|e| e.path == "main.py")
            .unwrap();
        assert_eq!(main.modified, Some(1_700_000_000_000), "{rel}");
    }
}

#[test]
fn a_lone_gzip_is_one_file_named_by_its_stem() {
    let dir = data("list-gz");
    let body = b"a,b\n1,2\n";
    let rel = put(&dir, "courses/X/Labs/data.csv.gz", &gzip(body));
    let listing = list(&dir, &rel, MAX_LISTED).unwrap();
    assert_eq!(paths(&listing.entries), [("data.csv", false)]);
    assert_eq!(listing.entries[0].size, body.len() as u64);
}

#[test]
fn a_long_listing_stops_at_the_cap() {
    let dir = data("list-cap");
    let parts: Vec<String> = (0..5).map(|n| format!("f{n}.txt")).collect();
    let parts: Vec<_> = parts.iter().map(|n| File(n, b"x")).collect();
    let rel = put(&dir, "courses/X/Labs/many.zip", &zip_bytes(&parts));
    let listing = list(&dir, &rel, 3).unwrap();
    assert_eq!(listing.entries.len(), 3);
    assert!(listing.truncated);
}

#[test]
fn a_password_zip_lists_its_names_and_says_it_cant_be_opened() {
    let dir = data("list-password");
    let rel = put(
        &dir,
        "courses/X/Labs/secret.zip",
        &locked(zip_bytes(&[File("answers.txt", b"42")])),
    );
    let listing = list(&dir, &rel, MAX_LISTED).unwrap();
    assert_eq!(paths(&listing.entries), [("answers.txt", false)]);
    assert_eq!(listing.unsupported.as_deref(), Some(PASSWORD));
}

#[test]
fn only_what_a_viewer_may_open_is_listed() {
    let dir = data("list-guard");
    put(&dir, ".oculus/a.zip", &zip_bytes(&[File("a", b"a")]));
    put(&dir, "courses/X/Labs/broken.zip", b"not a zip");
    put(&dir, "courses/X/Labs/a.7z", b"7z");
    assert_eq!(list(&dir, ".oculus/a.zip", 10), Err(OUTSIDE.into()));
    assert_eq!(list(&dir, "../a.zip", 10), Err(OUTSIDE.into()));
    assert_eq!(
        list(&dir, "courses/X/Labs/gone.zip", 10),
        Err(NOT_FOUND.into())
    );
    assert_eq!(
        list(&dir, "courses/X/Labs/broken.zip", 10),
        Err(DAMAGED.into())
    );
    let other = list(&dir, "courses/X/Labs/a.7z", 10).unwrap_err();
    assert!(other.contains("not an archive"), "{other}");
}

#[test]
fn an_empty_file_says_so_in_every_format() {
    let dir = data("list-empty");
    for name in ["a.zip", "a.tar", "a.tgz", "a.csv.gz"] {
        let rel = put(&dir, &format!("courses/X/Labs/{name}"), b"");
        assert_eq!(list(&dir, &rel, 10), Err(EMPTY.into()), "{rel}");
    }
}
