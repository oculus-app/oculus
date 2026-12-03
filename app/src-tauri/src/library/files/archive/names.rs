//! An entry's name as the listing, the cache and Extract here all spell it:
//! `/`-separated, no `.` or empty segment, no leading `./`. A backslash is a
//! separator (Windows tools write them), so `..\x` and `C:\x` are caught too.

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Name {
    /// Safe to place below a folder.
    Plain(String),
    /// Left out without a word: a dot-name anywhere on the path (`.DS_Store`,
    /// a `.git` folder), macOS's `__MACOSX` resource forks, or no name at all.
    Hidden,
    /// Could leave the folder it is unpacked into, or names a drive or a
    /// stream: absolute, `..`, `:`, a NUL or another control character.
    Refused,
}

pub(super) fn normalise(raw: &str) -> Name {
    let unified = raw.replace('\\', "/");
    if unified.starts_with('/') {
        return Name::Refused;
    }
    let parts: Vec<&str> = unified
        .split('/')
        .filter(|part| !part.is_empty() && *part != ".")
        .collect();
    let unsafe_part =
        |part: &&str| *part == ".." || part.contains(':') || part.chars().any(char::is_control);
    if parts.iter().any(unsafe_part) {
        return Name::Refused;
    }
    if parts.is_empty()
        || parts
            .iter()
            .any(|part| part.starts_with('.') || *part == "__MACOSX")
    {
        return Name::Hidden;
    }
    Name::Plain(parts.join("/"))
}
