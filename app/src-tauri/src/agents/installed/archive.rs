//! Unpacking a repository's zip with limits. Every entry's path is judged
//! as written in the archive: one that climbs out (`..`), starts at a root
//! or a drive, or uses `\` is refused, and the whole archive with it. Links
//! are skipped. The caller removes the folder when this fails.

use std::io::Read;
use std::path::{Component, Path};

/// The most bytes the archive may unpack to.
pub const MAX_UNPACKED: u64 = 25 * 1024 * 1024;
/// The most files it may hold.
pub const MAX_FILES: usize = 1000;

/// What came out: the commit codeload names in the archive's comment.
pub struct Unpacked {
    pub commit: String,
}

/// Unpack `zip` into `dest` (which must not exist yet), without the single
/// top folder codeload wraps the repository in.
pub fn unpack(zip: &[u8], dest: &Path) -> Result<Unpacked, String> {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(zip))
        .map_err(|_| "The download is not a zip archive.".to_string())?;
    let commit = String::from_utf8_lossy(archive.comment())
        .trim()
        .to_string();
    if commit.len() != 40 || !commit.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("The download names no commit.".into());
    }
    std::fs::create_dir(dest).map_err(|e| format!("cannot create {}: {e}", dest.display()))?;
    let mut files = 0usize;
    let mut total = 0u64;
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|_| "The archive is damaged.".to_string())?;
        let name = entry.name().to_string();
        let Some(rel) = inside(&name) else {
            return Err(format!(
                "The archive has a path that leaves its folder: {name}"
            ));
        };
        let mode = entry.unix_mode().unwrap_or(0);
        if mode & 0o170000 == 0o120000 {
            continue;
        }
        if rel.is_empty() {
            continue;
        }
        let target = dest.join(&rel);
        if entry.is_dir() {
            std::fs::create_dir_all(&target).map_err(|e| e.to_string())?;
            continue;
        }
        files += 1;
        if files > MAX_FILES {
            return Err("The archive holds more than 1,000 files.".into());
        }
        if entry.size() > MAX_UNPACKED {
            return Err(format!("{rel} is larger than 25 MiB unpacked."));
        }
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out = std::fs::File::create(&target).map_err(|e| e.to_string())?;
        let left = MAX_UNPACKED - total;
        let written = std::io::copy(&mut (&mut entry).take(left + 1), &mut out)
            .map_err(|_| "The archive is damaged.".to_string())?;
        total += written;
        if total > MAX_UNPACKED {
            return Err("The archive unpacks to more than 25 MiB.".into());
        }
        #[cfg(unix)]
        if mode & 0o111 != 0 {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o755))
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(Unpacked { commit })
}

/// The entry's path below codeload's top folder, `/`-separated, or `None`
/// when it would leave the folder.
fn inside(name: &str) -> Option<String> {
    if name.contains('\\') || name.starts_with('/') || name.contains(':') {
        return None;
    }
    let mut parts = Vec::new();
    for part in Path::new(name).components() {
        match part {
            Component::Normal(p) => parts.push(p.to_str()?.to_string()),
            Component::CurDir => {}
            _ => return None,
        }
    }
    // The first segment is codeload's `<repo>-<ref>` folder.
    Some(parts.get(1..).unwrap_or_default().join("/"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{
        codeload_zip as zip, codeload_zip_with as zip_with, CODELOAD_COMMIT as COMMIT,
    };

    fn try_unpack(zip: &[u8]) -> Result<Vec<String>, String> {
        let dir = crate::test_support::Scratch::new("skill-unpack");
        let dest = dir.join("out");
        unpack(zip, &dest)?;
        let mut found = Vec::new();
        let mut stack = vec![dest.clone()];
        while let Some(d) = stack.pop() {
            for e in std::fs::read_dir(&d).unwrap().flatten() {
                let p = e.path();
                if std::fs::symlink_metadata(&p).unwrap().is_dir() {
                    stack.push(p);
                } else {
                    found.push(
                        p.strip_prefix(&dest)
                            .unwrap()
                            .to_string_lossy()
                            .into_owned(),
                    );
                }
            }
        }
        found.sort();
        Ok(found)
    }

    #[test]
    fn a_plain_archive_unpacks_without_its_top_folder() {
        let files = try_unpack(&zip(&[
            ("SKILL.md", b"x"),
            ("scripts/run.sh", b"#!/bin/sh"),
        ]))
        .unwrap();
        assert_eq!(files, vec!["SKILL.md", "scripts/run.sh"]);
    }

    #[test]
    fn a_path_that_leaves_the_folder_refuses_the_archive() {
        for bad in [
            "!repo-main/../x",
            "!../x",
            "!/etc/passwd",
            "!C:/Windows/x",
            "!repo-main\\..\\x",
            "!repo-main/a/../../x",
        ] {
            let err = try_unpack(&zip(&[("SKILL.md", b"x"), (bad, b"bad")])).unwrap_err();
            assert!(err.contains("leaves its folder"), "{bad}: {err}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn links_in_the_archive_are_skipped() {
        let files = try_unpack(&zip_with(
            &[("SKILL.md", b"x")],
            &[("leak", "/etc/passwd"), ("up", "../../x")],
            COMMIT,
        ))
        .unwrap();
        assert_eq!(files, vec!["SKILL.md"]);
    }

    #[test]
    fn the_limits_refuse_the_archive() {
        let big = vec![0u8; (MAX_UNPACKED + 1) as usize];
        let err = try_unpack(&zip(&[("huge.bin", &big)])).unwrap_err();
        assert!(err.contains("larger than 25 MiB"), "{err}");

        let part = vec![0u8; 9 * 1024 * 1024];
        let err = try_unpack(&zip(&[("a", &part), ("b", &part), ("c", &part)])).unwrap_err();
        assert!(err.contains("more than 25 MiB"), "{err}");

        let names: Vec<String> = (0..=MAX_FILES).map(|i| format!("f{i}")).collect();
        let entries: Vec<(&str, &[u8])> = names.iter().map(|n| (n.as_str(), &b"x"[..])).collect();
        let err = try_unpack(&zip(&entries)).unwrap_err();
        assert!(err.contains("1,000 files"), "{err}");

        assert!(try_unpack(b"not a zip").unwrap_err().contains("not a zip"));
        let err = try_unpack(&zip_with(&[("SKILL.md", b"x")], &[], "")).unwrap_err();
        assert!(err.contains("no commit"), "{err}");
    }
}
