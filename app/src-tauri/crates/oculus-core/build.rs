//! `CARGO_MANIFEST_DIR` pointed at `app/src-tauri`, where this crate's sources
//! live, so the `env!("CARGO_MANIFEST_DIR")` paths they join (`binaries/`,
//! `fixtures/`) resolve as they do from the app crate.

use std::path::{Path, PathBuf};

fn main() {
    println!(
        "cargo:rustc-env=CARGO_MANIFEST_DIR={}",
        src_tauri().display()
    );
}

/// Two levels above this manifest: `crates/oculus-core/` → `app/src-tauri/`.
fn src_tauri() -> PathBuf {
    let manifest = PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("cargo sets it"));
    manifest
        .parent()
        .and_then(Path::parent)
        .expect("crates/<name>/ sits two levels under app/src-tauri")
        .to_path_buf()
}
