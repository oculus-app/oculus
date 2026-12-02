mod faces;
mod guard;
mod office;

use std::path::Path;

use super::{view, FileView, Office};
use crate::agents::{agents_dir, agents_rel, ATTACHMENTS_DIR, OUTPUTS_DIR};
use crate::test_support::{write_creating, Scratch};

const PDF: &[u8] = b"%PDF-1.4 converted";

/// `.oculus/agents/outputs/<name>`.
fn output(name: &str) -> String {
    format!("{}/{OUTPUTS_DIR}/{name}", agents_rel())
}

/// `.oculus/agents/attachments/<name>`.
fn attachment(name: &str) -> String {
    format!("{}/{ATTACHMENTS_DIR}/{name}", agents_rel())
}

/// A data dir with a subject file, an own top-level file, an output, an
/// attachment, the vault, a memory and a skill.
fn data(name: &str) -> Scratch {
    let dir = Scratch::new(&format!("file-view-{name}"));
    let ws = agents_dir(&dir);
    for (rel, body) in [
        ("courses/X/Course/Files/a.txt".to_string(), "subject"),
        ("timetable.txt".to_string(), "own"),
        (output("plot.txt"), "made"),
        (attachment("20261120-063301-0a1b2c3d.txt"), "attached"),
        (crate::library::paths::state_rel("vault.bin"), "secret"),
    ] {
        write_creating(dir.join(rel), body);
    }
    write_creating(ws.join("memories/explain.md"), "memory");
    write_creating(ws.join("skills/oculus/SKILL.md"), "skill");
    dir
}

/// No conversion expected.
fn no_office() -> Office<'static> {
    Office {
        convert: &|_: &[u8], _: &str| -> Result<Vec<u8>, String> { panic!("converted") },
        installed: &|| true,
    }
}

fn open(dir: &Path, rel: &str) -> Result<FileView, String> {
    view(dir, rel, &no_office(), &|| panic!("said it was converting"))
}

/// Every name in `dir`, sorted; empty when it is missing.
fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}
