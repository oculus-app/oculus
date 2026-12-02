use std::cell::RefCell;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use sha2::{Digest, Sha256};

use super::super::managed::{self, Fetch, Phase, Progress, Release, Steps};
use crate::runtime::stream::CANCELLED;
use crate::test_support::Scratch;

const IMAGE: &[u8] = b"a small stand-in for the disk image";

fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn release(sha256: &str) -> Release<'_> {
    Release {
        version: "1.0",
        url: "unused",
        bytes: IMAGE.len() as u64,
        sha256,
    }
}

/// Every name under `dir`, sorted; empty when it is missing.
fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

#[test]
fn a_download_is_kept_only_at_its_pinned_size_and_hash() {
    let dir = Scratch::new("office-verify");
    let dest = dir.join("image.dmg");
    let good = sha(IMAGE);
    let last = std::cell::Cell::new(0);
    managed::write_verified(
        &mut &IMAGE[..],
        &dest,
        &release(&good),
        &|r| last.set(r),
        &|| false,
    )
    .unwrap();
    assert_eq!(std::fs::read(&dest).unwrap(), IMAGE);
    assert_eq!(last.get(), IMAGE.len() as u64);

    let wrong = sha(b"something else");
    let error =
        managed::write_verified(&mut &IMAGE[..], &dest, &release(&wrong), &|_| {}, &|| false)
            .unwrap_err();
    assert!(error.contains("failed its checksum"), "{error}");

    let short = &IMAGE[..10];
    let error =
        managed::write_verified(&mut &short[..], &dest, &release(&good), &|_| {}, &|| false)
            .unwrap_err();
    assert!(error.contains("stopped at 10 of"), "{error}");

    let long = [IMAGE, b"!"].concat();
    let error = managed::write_verified(&mut &long[..], &dest, &release(&good), &|_| {}, &|| false)
        .unwrap_err();
    assert!(error.contains("ran past"), "{error}");

    let error = managed::write_verified(&mut &IMAGE[..], &dest, &release(&good), &|_| {}, &|| true)
        .unwrap_err();
    assert_eq!(error, CANCELLED);
}

/// A fetch that streams `IMAGE` through the real check.
fn local_fetch(sha256: &str) -> Box<Fetch<'_>> {
    Box::new(move |dest, progress, cancelled| {
        managed::write_verified(&mut &IMAGE[..], dest, &release(sha256), progress, cancelled)
    })
}

/// An unpack that leaves a `LibreOffice.app` whose `soffice` prints `said`.
#[cfg(unix)]
fn fake_unpack(
    said: &'static str,
) -> impl Fn(&Path, &Path, &dyn Fn() -> bool) -> Result<(), String> {
    move |archive, into, _| {
        assert_eq!(std::fs::read(archive).unwrap(), IMAGE);
        let soffice = into.join("LibreOffice.app/Contents/MacOS/soffice");
        super::script(&soffice, said);
        crate::test_support::write_creating(
            into.join("LibreOffice.app/Contents/Resources/LICENSE"),
            "MPL",
        );
        Ok(())
    }
}

#[cfg(unix)]
#[test]
fn an_install_checks_unpacks_starts_and_only_then_moves_into_place() {
    let dir = Scratch::new("office-install");
    let good = sha(IMAGE);
    let fetch = local_fetch(&good);
    let unpack = fake_unpack("echo 'LibreOffice 9.9.9.9 abc'");
    let steps = Steps {
        fetch: &fetch,
        unpack: &unpack,
    };
    let seen = RefCell::new(Vec::<Progress>::new());
    managed::install(
        &dir,
        IMAGE.len() as u64,
        &steps,
        &|p| seen.borrow_mut().push(p),
        &|| false,
    )
    .unwrap();
    assert_eq!(names(&dir), ["LibreOffice.app"]);
    assert!(dir
        .join("LibreOffice.app/Contents/Resources/LICENSE")
        .is_file());
    let seen = seen.into_inner();
    assert_eq!(seen.first().unwrap().phase, Phase::Downloading);
    assert_eq!(
        *seen.last().unwrap(),
        Progress::new(Phase::Installing, IMAGE.len() as u64, IMAGE.len() as u64)
    );

    // Installed already: nothing is fetched.
    let refuse = |_: &Path, _: &dyn Fn(u64), _: &dyn Fn() -> bool| -> Result<(), String> {
        panic!("fetched again")
    };
    let steps = Steps {
        fetch: &refuse,
        unpack: &unpack,
    };
    managed::install(&dir, 1, &steps, &|_| {}, &|| false).unwrap();
}

/// A cancel, a bad checksum or a copy that will not start leave nothing.
#[cfg(unix)]
#[test]
fn a_failed_or_cancelled_install_leaves_nothing_behind() {
    let good = sha(IMAGE);
    let wrong = sha(b"other");

    let dir = Scratch::new("office-install-cancel");
    let cancel = AtomicBool::new(false);
    let fetch = local_fetch(&good);
    let unpack = |archive: &Path, into: &Path, cancelled: &dyn Fn() -> bool| {
        fake_unpack("echo 'LibreOffice 1.0 x'")(archive, into, cancelled)?;
        cancel.store(true, Ordering::Relaxed);
        Ok(())
    };
    let steps = Steps {
        fetch: &fetch,
        unpack: &unpack,
    };
    let error = managed::install(&dir, IMAGE.len() as u64, &steps, &|_| {}, &|| {
        cancel.load(Ordering::Relaxed)
    })
    .unwrap_err();
    assert_eq!(error, CANCELLED);
    assert_eq!(names(&dir), Vec::<String>::new());

    let dir = Scratch::new("office-install-bad-hash");
    let fetch = local_fetch(&wrong);
    let unpack = fake_unpack("echo 'LibreOffice 1.0 x'");
    let steps = Steps {
        fetch: &fetch,
        unpack: &unpack,
    };
    let error = managed::install(&dir, IMAGE.len() as u64, &steps, &|_| {}, &|| false).unwrap_err();
    assert!(error.contains("checksum"), "{error}");
    assert_eq!(names(&dir), Vec::<String>::new());

    let dir = Scratch::new("office-install-no-start");
    let fetch = local_fetch(&good);
    let unpack = fake_unpack("echo broken >&2\nexit 1");
    let steps = Steps {
        fetch: &fetch,
        unpack: &unpack,
    };
    let error = managed::install(&dir, IMAGE.len() as u64, &steps, &|_| {}, &|| false).unwrap_err();
    assert!(error.contains("did not start"), "{error}");
    assert_eq!(names(&dir), Vec::<String>::new());
}

/// A second start while one runs waits for it and shares its result.
#[test]
fn a_second_download_joins_the_first() {
    let (started_tx, started_rx) = std::sync::mpsc::channel();
    let (finish_tx, finish_rx) = std::sync::mpsc::channel::<()>();
    std::thread::scope(|scope| {
        let first = scope.spawn(move || {
            managed::run_or_join(|_| {
                started_tx.send(()).unwrap();
                finish_rx.recv().unwrap();
                Err("the first one's failure".into())
            })
        });
        started_rx.recv().unwrap();
        assert!(managed::progress().is_some());
        let second = scope.spawn(|| managed::run_or_join(|_| panic!("ran twice")));
        std::thread::sleep(std::time::Duration::from_millis(100));
        finish_tx.send(()).unwrap();
        assert_eq!(first.join().unwrap(), Err("the first one's failure".into()));
        assert_eq!(
            second.join().unwrap(),
            Err("the first one's failure".into())
        );
    });
    assert!(managed::progress().is_none());
}

/// Remove deletes the managed copy alone.
#[test]
fn remove_deletes_only_the_managed_copy() {
    let data = Scratch::new("office-remove");
    let bin = keyd_core::paths::bin_dir(&data);
    crate::test_support::write_creating(
        bin.join("libreoffice/LibreOffice.app/Contents/MacOS/soffice"),
        "x",
    );
    crate::test_support::write_creating(bin.join("Oculus Helper.app/Contents/Info.plist"), "keyd");
    managed::remove(&data).unwrap();
    assert_eq!(names(&bin), ["Oculus Helper.app"]);
    // Nothing to remove is fine.
    managed::remove(&data).unwrap();
}

#[cfg(target_os = "macos")]
#[test]
fn the_managed_copy_lives_in_the_state_folders_bin() {
    let data = Path::new("/d");
    assert_eq!(
        managed::soffice(data).unwrap(),
        Path::new("/d/.oculus/bin/libreoffice/LibreOffice.app/Contents/MacOS/soffice")
    );
}
