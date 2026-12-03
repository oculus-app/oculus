use super::super::extract::extract;
use super::super::walk::PASSWORD;
use super::{data, files_below, gzip, lab, locked, put, tar_bytes, zip_bytes, File};
use crate::library::files::view::{place_of, resolve, Place, NOT_FOUND, OUTSIDE};
use crate::library::paths::{view_cache_dir, view_cache_rel};

const CAP: u64 = 1024;

#[test]
fn an_entry_lands_in_the_view_cache_under_its_own_name_once() {
    let dir = data("extract-one");
    let rel = put(&dir, "courses/X/Labs/lab.zip", &zip_bytes(&lab()));
    let got = extract(&dir, &rel, "docs/notes.md", CAP).unwrap().path;
    let prefix = format!("{}/archives/", view_cache_rel());
    assert!(got.starts_with(&prefix), "{got}");
    assert!(got.ends_with("/docs/notes.md"), "{got}");
    assert_eq!(place_of(&got), Some(Place::Cache));
    let (path, place) = resolve(&dir, &got).unwrap();
    assert_eq!(place, Place::Cache);
    assert_eq!(std::fs::read(&path).unwrap(), b"# Notes\n");
    // The listing's spelling and the archive's own both find it.
    assert_eq!(
        extract(&dir, &rel, "docs\\notes.md", CAP).unwrap().path,
        got
    );

    // Unchanged, it is not written again.
    std::fs::write(&path, b"kept").unwrap();
    assert_eq!(extract(&dir, &rel, "docs/notes.md", CAP).unwrap().path, got);
    assert_eq!(std::fs::read(&path).unwrap(), b"kept");
}

#[test]
fn an_edited_archive_gets_a_new_folder_and_the_old_one_goes() {
    let dir = data("extract-stale");
    let rel = put(
        &dir,
        "courses/X/Labs/lab.zip",
        &zip_bytes(&[File("a.txt", b"one")]),
    );
    let first = extract(&dir, &rel, "a.txt", CAP).unwrap().path;
    put(&dir, &rel, &zip_bytes(&[File("a.txt", b"two, longer")]));
    let second = extract(&dir, &rel, "a.txt", CAP).unwrap().path;
    assert_ne!(first, second);
    assert_eq!(std::fs::read(dir.join(&second)).unwrap(), b"two, longer");
    assert!(!dir.join(&first).exists());
}

#[test]
fn a_name_that_could_leave_its_folder_is_refused_and_nothing_is_written() {
    let dir = data("extract-slip");
    for (name, bytes) in [
        ("lab.zip", zip_bytes(&lab())),
        ("lab.tar", tar_bytes(&lab())),
    ] {
        let rel = put(&dir, &format!("courses/X/Labs/{name}"), &bytes);
        for entry in [
            "../evil.txt",
            "/etc/evil.txt",
            "C:\\evil.txt",
            "a/../../evil.txt",
        ] {
            assert_eq!(
                extract(&dir, &rel, entry, CAP),
                Err(OUTSIDE.into()),
                "{name} {entry}"
            );
        }
    }
    assert_eq!(files_below(&view_cache_dir(&dir)), Vec::<String>::new());
    assert!(!dir.join("evil.txt").exists());
    assert!(!dir.join("courses/X/evil.txt").exists());
}

#[test]
fn links_hidden_names_folders_and_missing_entries_are_not_written() {
    let dir = data("extract-refusals");
    let rel = put(&dir, "courses/X/Labs/lab.zip", &zip_bytes(&lab()));
    let link = extract(&dir, &rel, "passwd", CAP).unwrap_err();
    assert!(link.contains("is a link"), "{link}");
    for entry in [".DS_Store", "__MACOSX/._main.py", "data", "gone.txt"] {
        assert_eq!(
            extract(&dir, &rel, entry, CAP),
            Err(NOT_FOUND.into()),
            "{entry}"
        );
    }
    assert_eq!(files_below(&view_cache_dir(&dir)), Vec::<String>::new());
}

#[test]
fn an_entry_past_the_cap_is_refused_with_a_sentence() {
    let dir = data("extract-cap");
    let big = vec![b'x'; 64];
    let rel = put(
        &dir,
        "courses/X/Labs/big.tgz",
        &gzip(&tar_bytes(&[File("big.csv", &big)])),
    );
    let why = extract(&dir, &rel, "big.csv", 16).unwrap_err();
    assert_eq!(why, "big.csv is larger than 1 MB; extract it to open it.");
    assert_eq!(files_below(&view_cache_dir(&dir)), Vec::<String>::new());
    assert!(extract(&dir, &rel, "big.csv", 64).is_ok());
}

#[test]
fn a_password_entry_says_so() {
    let dir = data("extract-password");
    let rel = put(
        &dir,
        "courses/X/Labs/secret.zip",
        &locked(zip_bytes(&[File("answers.txt", b"42")])),
    );
    assert_eq!(
        extract(&dir, &rel, "answers.txt", CAP),
        Err(PASSWORD.into())
    );
}

/// A link planted in the cache's folder for the archive is never written
/// through.
#[test]
#[cfg(unix)]
fn a_link_in_the_cache_folder_is_refused() {
    let dir = data("extract-planted");
    let rel = put(&dir, "courses/X/Labs/lab.zip", &zip_bytes(&lab()));
    let got = extract(&dir, &rel, "main.py", CAP).unwrap().path;
    let folder = dir.join(got.strip_suffix("/main.py").unwrap());
    let elsewhere = dir.join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    std::os::unix::fs::symlink(&elsewhere, folder.join("docs")).unwrap();
    assert_eq!(
        extract(&dir, &rel, "docs/notes.md", CAP),
        Err(OUTSIDE.into())
    );
    assert_eq!(files_below(&elsewhere), Vec::<String>::new());
}
