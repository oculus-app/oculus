use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime};

use super::super::{view, Face, Office};
use super::{data, names, output, PDF};
use crate::library::paths::{view_cache_dir, view_cache_rel};
use crate::test_support::write_creating;

/// A converter that counts its runs and returns `PDF`.
fn counting(calls: &AtomicUsize) -> impl Fn(&[u8], &str) -> Result<Vec<u8>, String> + '_ {
    move |bytes: &[u8], ext: &str| {
        calls.fetch_add(1, Ordering::SeqCst);
        assert_eq!((bytes, ext), (&b"docx bytes"[..], "docx"));
        Ok(PDF.to_vec())
    }
}

#[test]
fn a_library_office_file_opens_as_its_sibling_pdf() {
    let dir = data("office-library");
    write_creating(dir.join("courses/X/Notes/plan.docx"), "docx bytes");
    let calls = AtomicUsize::new(0);
    let told = AtomicUsize::new(0);
    let convert = counting(&calls);
    let office = Office {
        convert: &convert,
        installed: &|| true,
    };
    let converting = || {
        told.fetch_add(1, Ordering::SeqCst);
    };
    for _ in 0..2 {
        let seen = view(&dir, "courses/X/Notes/plan.docx", &office, &converting).unwrap();
        assert_eq!(
            seen.face,
            Face::Pdf {
                path: "courses/X/Notes/plan.docx.pdf".into()
            }
        );
        assert_eq!(seen.size, "docx bytes".len() as u64);
    }
    assert_eq!(
        std::fs::read(dir.join("courses/X/Notes/plan.docx.pdf")).unwrap(),
        PDF
    );
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    assert_eq!(told.load(Ordering::SeqCst), 1);
}

#[test]
fn a_workspace_office_file_converts_into_the_cache_not_beside_it() {
    let dir = data("office-workspace");
    let rel = output("report.docx");
    write_creating(dir.join(&rel), "docx bytes");
    let calls = AtomicUsize::new(0);
    let told = AtomicUsize::new(0);
    let convert = counting(&calls);
    let office = Office {
        convert: &convert,
        installed: &|| true,
    };
    let converting = || {
        told.fetch_add(1, Ordering::SeqCst);
    };
    let pdf_of = |seen: super::FileView| match seen.face {
        Face::Pdf { path } => path,
        other => panic!("{other:?}"),
    };

    let first = pdf_of(view(&dir, &rel, &office, &converting).unwrap());
    assert!(
        first.starts_with(&format!("{}/", view_cache_rel())),
        "{first}"
    );
    assert_eq!(std::fs::read(dir.join(&first)).unwrap(), PDF);
    assert_eq!(names(&dir.join(output(""))), ["plot.txt", "report.docx"]);
    // Opened again unchanged: the same entry, nothing converted.
    assert_eq!(
        pdf_of(view(&dir, &rel, &office, &converting).unwrap()),
        first
    );
    assert_eq!(
        (calls.load(Ordering::SeqCst), told.load(Ordering::SeqCst)),
        (1, 1)
    );

    // Edited: converted again, and the stale entry goes.
    let later = SystemTime::now() + Duration::from_secs(5);
    std::fs::File::options()
        .write(true)
        .open(dir.join(&rel))
        .unwrap()
        .set_modified(later)
        .unwrap();
    let second = pdf_of(view(&dir, &rel, &office, &converting).unwrap());
    assert_ne!(second, first);
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    let entry = |rel: &str| rel.rsplit('/').next().unwrap().to_string();
    assert_eq!(names(&view_cache_dir(&dir)), [entry(&second)]);

    // The viewer opens the cached PDF; the vault stays refused.
    let root: &std::path::Path = &dir;
    crate::test_support::write_pdf(&dir.join(&second), 1);
    assert!(crate::library::pdf_view::open_at(root, &second).is_ok());
    assert_eq!(
        crate::library::pdf_view::open_at(root, ".oculus/vault.bin").err(),
        Some("outside-library".to_string())
    );
}

/// Two opens of one file at once convert it once.
#[test]
fn two_opens_at_once_convert_once() {
    let dir = data("office-twice");
    let rel = output("deck.docx");
    write_creating(dir.join(&rel), "docx bytes");
    let calls = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        let runs: Vec<_> = (0..2)
            .map(|_| {
                scope.spawn(|| {
                    let convert = |bytes: &[u8], ext: &str| {
                        std::thread::sleep(Duration::from_millis(100));
                        counting(&calls)(bytes, ext)
                    };
                    let office = Office {
                        convert: &convert,
                        installed: &|| true,
                    };
                    view(&dir, &rel, &office, &|| {})
                })
            })
            .collect();
        let paths: Vec<_> = runs
            .into_iter()
            .map(|r| r.join().unwrap().unwrap().face)
            .collect();
        assert_eq!(paths[0], paths[1]);
    });
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

#[test]
fn a_failed_conversion_is_its_code_and_no_libreoffice_is_its_own() {
    let dir = data("office-fails");
    let rel = output("report.docx");
    write_creating(dir.join(&rel), "docx bytes");
    write_creating(dir.join("courses/X/Notes/plan.docx"), "docx bytes");
    let fails = |_: &[u8], _: &str| Err("soffice exited with 1".to_string());
    for (installed, code) in [(true, "office-conversion"), (false, "no-libreoffice")] {
        let office = Office {
            convert: &fails,
            installed: &move || installed,
        };
        for rel in [rel.as_str(), "courses/X/Notes/plan.docx"] {
            assert_eq!(
                view(&dir, rel, &office, &|| {}),
                Err(code.to_string()),
                "{rel}"
            );
        }
    }
    assert!(!dir.join("courses/X/Notes/plan.docx.pdf").exists());
    assert_eq!(names(&view_cache_dir(&dir)), Vec::<String>::new());
}
