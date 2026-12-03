use std::path::PathBuf;

use serde_json::json;

use super::super::commands::Status;
use super::super::find::{describe, version_in, Candidates, LibreOffice};
use super::super::managed::{Phase, Progress};
use crate::test_support::Scratch;

#[test]
fn the_version_is_the_first_number_soffice_prints() {
    assert_eq!(
        version_in("LibreOffice 26.8.3.2 cd7284b4cbbfeb507e630c1aac019f4157393acb\n"),
        Some("26.8.3.2".into())
    );
    assert_eq!(
        version_in("\nLibreOffice 7.3.7.2 30(Build:2)"),
        Some("7.3.7.2".into())
    );
    assert_eq!(version_in("no number here"), None);
    assert_eq!(version_in(""), None);
}

/// The managed copy, then `OCULUS_SOFFICE`, then the known install paths,
/// then `PATH`; a candidate that is not an executable is passed over.
#[cfg(unix)]
#[test]
fn discovery_goes_managed_env_known_then_path() {
    let dir = Scratch::new("office-find");
    let at = |name: &str| dir.join(name).join("soffice");
    for name in ["managed", "env", "known", "path"] {
        super::fake_soffice(&at(name), "1.0");
    }
    let mut candidates = Candidates {
        managed: Some(at("managed")),
        env: Some(at("env")),
        known: vec![dir.join("absent/soffice"), at("known")],
        path_dirs: vec![dir.join("absent"), dir.join("path")],
    };
    let found = |c: &Candidates| c.first();
    assert_eq!(found(&candidates), Some((at("managed"), true)));
    std::fs::remove_file(at("managed")).unwrap();
    assert_eq!(found(&candidates), Some((at("env"), false)));
    std::fs::remove_file(at("env")).unwrap();
    assert_eq!(found(&candidates), Some((at("known"), false)));
    // Not executable: skipped.
    {
        use std::os::unix::fs::PermissionsExt;
        let plain = std::fs::Permissions::from_mode(0o644);
        std::fs::set_permissions(at("known"), plain).unwrap();
    }
    assert_eq!(found(&candidates), Some((at("path"), false)));
    // `libreoffice` on PATH counts too.
    std::fs::remove_file(at("path")).unwrap();
    super::fake_soffice(&dir.join("path/libreoffice"), "1.0");
    assert_eq!(
        found(&candidates),
        Some((dir.join("path/libreoffice"), false))
    );
    candidates.path_dirs.clear();
    assert_eq!(found(&candidates), None);
}

/// Asked once per binary, and again once it is replaced.
#[cfg(unix)]
#[test]
fn the_version_is_asked_once_per_binary() {
    let dir = Scratch::new("office-version");
    let soffice = dir.join("soffice");
    let runs = dir.join("runs");
    let fake = |version: &str| {
        super::script(
            &soffice,
            &format!(
                "echo run >> '{}'\necho 'LibreOffice {version} abc'",
                runs.display()
            ),
        );
    };
    fake("1.2.3.4");
    let seen = describe(Some((soffice.clone(), false)));
    assert_eq!(seen.version.as_deref(), Some("1.2.3.4"));
    describe(Some((soffice.clone(), false)));
    assert_eq!(std::fs::read_to_string(&runs).unwrap().lines().count(), 1);

    let file = std::fs::File::options().write(true).open(&soffice).unwrap();
    fake("5.6");
    file.set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(5))
        .unwrap();
    assert_eq!(
        describe(Some((soffice, false))).version.as_deref(),
        Some("5.6")
    );
    assert_eq!(std::fs::read_to_string(&runs).unwrap().lines().count(), 2);
}

#[test]
fn nothing_found_is_not_found() {
    assert_eq!(
        describe(None),
        LibreOffice {
            found: false,
            path: None,
            version: None,
            managed: false,
        }
    );
}

/// What `libreoffice_status` hands the frontend.
#[test]
fn the_status_serialises_flat_and_camel_cased() {
    let status = Status {
        libre_office: LibreOffice {
            found: true,
            path: Some(PathBuf::from("/x/soffice").to_string_lossy().into_owned()),
            version: Some("26.8.3.2".into()),
            managed: true,
        },
        downloading: Some(Progress::new(Phase::Installing, 7, 9)),
        download_bytes: Some(9),
    };
    assert_eq!(
        serde_json::to_value(&status).unwrap(),
        json!({
            "found": true,
            "path": "/x/soffice",
            "version": "26.8.3.2",
            "managed": true,
            "downloading": { "phase": "installing", "received": 7, "total": 9 },
            "downloadBytes": 9,
        })
    );
    let idle = Status {
        libre_office: describe(None),
        downloading: None,
        download_bytes: None,
    };
    assert_eq!(
        serde_json::to_value(&idle).unwrap(),
        json!({
            "found": false,
            "path": null,
            "version": null,
            "managed": false,
            "downloading": null,
            "downloadBytes": null,
        })
    );
}
