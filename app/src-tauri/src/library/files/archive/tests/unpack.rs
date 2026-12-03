use super::super::unpack::{unpack, Caps};
use super::super::walk::PASSWORD;
use super::{data, files_below, gzip, lab, locked, put, tar_bytes, zip_bytes, File};
use crate::library::drive::ops::error::Kind;

const CAPS: Caps = Caps {
    entry: 1024,
    total: 4096,
};

#[test]
fn extract_here_unpacks_beside_the_archive_and_skips_what_is_unsafe() {
    let dir = data("unpack-zip");
    for (name, bytes) in [
        ("lab.zip", zip_bytes(&lab())),
        ("lab.tar", tar_bytes(&lab())),
    ] {
        let rel = put(&dir, &format!("courses/X/Labs/{name}"), &bytes);
        let done = unpack(&dir, &rel, &CAPS).unwrap();
        assert_eq!(done.files, 2, "{name}");
        assert_eq!(done.stopped, None, "{name}");
        let mut skipped: Vec<&str> = done.skipped.iter().map(|s| s.entry.as_str()).collect();
        skipped.sort();
        assert_eq!(
            skipped,
            ["../evil.txt", "/etc/evil.txt", "C:\\evil.txt", "passwd"],
            "{name}"
        );
        assert!(done.skipped.iter().any(|s| s.why.contains("link")));
        let made = dir.join(&done.path);
        assert_eq!(files_below(&made), ["docs/notes.md", "main.py"], "{name}");
        assert!(made.join("data").is_dir(), "{name}");
    }
    // The second archive's stem was taken by the first's folder.
    assert!(dir.join("courses/X/Labs/lab").is_dir());
    assert!(dir.join("courses/X/Labs/lab (2)").is_dir());
    assert!(!dir.join("courses/X/evil.txt").exists());
    assert!(!dir.join("courses/X/Labs/evil.txt").exists());
    assert!(!dir.join("evil.txt").exists());
}

#[test]
fn a_synced_or_hidden_archive_is_read_only() {
    let dir = data("unpack-synced");
    let zip = zip_bytes(&[File("a.txt", b"a")]);
    for rel in [
        "courses/X/Course/Files/lab.zip",
        ".oculus/agents/outputs/lab.zip",
    ] {
        put(&dir, rel, &zip);
        let error = unpack(&dir, rel, &CAPS).unwrap_err();
        assert_eq!(error.kind, Kind::ReadOnly, "{rel}");
    }
    assert!(!dir.join("courses/X/Course/Files/lab").exists());
}

#[test]
fn an_entry_past_its_cap_is_skipped_and_the_total_cap_stops() {
    let dir = data("unpack-caps");
    let big = vec![b'x'; 2000];
    let small = vec![b'y'; 900];
    let parts = [
        File("big.bin", &big),
        File("a.txt", &small),
        File("b.txt", &small),
        File("c.txt", &small),
        File("d.txt", &small),
        File("e.txt", &small),
    ];
    let rel = put(&dir, "courses/X/Labs/data.tgz", &gzip(&tar_bytes(&parts)));
    let done = unpack(&dir, &rel, &CAPS).unwrap();
    assert_eq!(done.skipped.len(), 1);
    assert_eq!(done.skipped[0].entry, "big.bin");
    assert!(done.skipped[0].why.contains("larger than"));
    // 4096 bytes hold four 900-byte files.
    assert_eq!(done.files, 4);
    assert_eq!(
        done.stopped.as_deref(),
        Some("Stopped at 1 MB: the rest of the archive was not unpacked.")
    );
    assert_eq!(
        files_below(&dir.join(&done.path)),
        ["a.txt", "b.txt", "c.txt", "d.txt"]
    );
}

#[test]
fn a_lone_gzip_becomes_its_file_beside_it() {
    let dir = data("unpack-gz");
    let rel = put(&dir, "courses/X/Labs/data.csv.gz", &gzip(b"a,b\n"));
    put(&dir, "courses/X/Labs/data.csv", b"already here");
    let done = unpack(&dir, &rel, &CAPS).unwrap();
    assert_eq!(done.path, "courses/X/Labs/data (2).csv");
    assert_eq!(done.files, 1);
    assert_eq!(std::fs::read(dir.join(&done.path)).unwrap(), b"a,b\n");
}

#[test]
fn a_password_archive_leaves_nothing_behind() {
    let dir = data("unpack-password");
    let rel = put(
        &dir,
        "courses/X/Labs/secret.zip",
        &locked(zip_bytes(&[File("answers.txt", b"42")])),
    );
    let error = unpack(&dir, &rel, &CAPS).unwrap_err();
    assert_eq!(error.kind, Kind::Io);
    assert_eq!(
        error.message,
        format!("Nothing in secret.zip could be unpacked. {PASSWORD}")
    );
    assert!(!dir.join("courses/X/Labs/secret").exists());
}

/// Drive's reconcile gives the unpacked files rows in the archive's subject.
#[tokio::test]
async fn the_unpacked_files_get_rows() {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    for migration in crate::db::migrations::all() {
        sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
    }
    sqlx::query("INSERT INTO subjects (id, code, name) VALUES (1, 'X', 'X')")
        .execute(&pool)
        .await
        .unwrap();
    let dir = data("unpack-rows");
    let rel = put(&dir, "courses/X/Labs/lab.zip", &zip_bytes(&lab()));
    let done = unpack(&dir, &rel, &CAPS).unwrap();
    let (added, _) = super::super::unpack::reconcile(&dir, &pool, &done.path).await;
    let mut paths: Vec<&str> = added.iter().map(|f| f.relative_path.as_str()).collect();
    paths.sort();
    assert!(paths.contains(&"courses/X/Labs/lab/main.py"), "{paths:?}");
    assert!(
        paths.contains(&"courses/X/Labs/lab/docs/notes.md"),
        "{paths:?}"
    );
}
