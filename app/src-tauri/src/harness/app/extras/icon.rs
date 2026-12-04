//! The icon a plugin or a skill ships in its own folder, as a data URL for
//! Settings → Skills and MCP. Only files already on disk: nothing is fetched.

use std::fs::{self, File};
use std::io::Read;
use std::path::{Component, Path};

use base64::{engine::general_purpose::STANDARD, Engine};

/// A row draws its icon at 16px, so a larger file is a full-size logo: it is
/// skipped for the next candidate.
const MAX_BYTES: u64 = 64 * 1024;

/// The first of `candidates` (paths relative to `folder`) that is an image
/// file inside it, encoded.
pub(super) fn pick<'a>(
    folder: &Path,
    candidates: impl IntoIterator<Item = &'a str>,
) -> Option<String> {
    let folder = folder.canonicalize().ok()?;
    candidates
        .into_iter()
        .find_map(|rel| data_url(&folder, rel))
}

/// `rel` under the canonical `folder`: refused when it climbs out, when a
/// symlink leads out, or when it is not an SVG, PNG, JPEG or WebP file of at
/// most `MAX_BYTES`.
fn data_url(folder: &Path, rel: &str) -> Option<String> {
    let path = Path::new(rel);
    if rel.split(['/', '\\']).any(|part| part == "..")
        || path
            .components()
            .any(|part| !matches!(part, Component::CurDir | Component::Normal(_)))
    {
        return None;
    }
    let mime = match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => return None,
    };
    let file = folder.join(path).canonicalize().ok()?;
    if !file.starts_with(folder) {
        return None;
    }
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || metadata.len() > MAX_BYTES {
        return None;
    }
    let mut bytes = Vec::new();
    File::open(file)
        .ok()?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() as u64 <= MAX_BYTES)
        .then(|| format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

/// A skill's icon, from the `interface` block of its `agents/openai.yaml`:
/// `icon_small`, else `icon_large`. A line scan, since no YAML reader is a
/// dependency.
pub(super) fn skill(folder: &Path) -> Option<String> {
    let text = fs::read_to_string(folder.join("agents/openai.yaml")).ok()?;
    let mut lines = text.trim_start_matches('\u{feff}').lines();
    lines.by_ref().find(|line| {
        line.strip_prefix("interface:").is_some_and(|value| {
            let value = value.trim();
            value.is_empty() || value.starts_with('#')
        })
    })?;

    let mut indent = None;
    let mut small = None;
    let mut large = None;
    for line in lines {
        let entry = line.trim_start();
        if entry.is_empty() || entry.starts_with('#') {
            continue;
        }
        let depth = line.len() - entry.len();
        if depth == 0 {
            break;
        }
        if depth != *indent.get_or_insert(depth) {
            continue;
        }
        match entry.split_once(':') {
            Some(("icon_small", value)) => small = path_value(value),
            Some(("icon_large", value)) => large = path_value(value),
            _ => {}
        }
    }
    pick(folder, [small, large].into_iter().flatten())
}

/// A YAML scalar as a path: quotes and a trailing comment dropped.
fn path_value(value: &str) -> Option<&str> {
    let value = value.trim();
    if let Some(quote @ ('"' | '\'')) = value.chars().next() {
        let (path, rest) = value[1..].split_once(quote)?;
        let rest = rest.trim_start();
        return (rest.is_empty() || rest.starts_with('#')).then_some(path);
    }
    Some(
        value
            .split_once(" #")
            .map_or(value, |(path, _)| path.trim_end()),
    )
}
