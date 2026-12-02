//! Which archive a file is, by its name.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Format {
    Zip,
    Tar,
    /// A gzipped tar: `.tar.gz` or `.tgz`.
    TarGz,
    /// One gzipped file, named by the archive's stem.
    Gz,
}

impl Format {
    /// The format `rel` names, in any case, or `None`.
    pub(super) fn of(rel: &str) -> Option<Format> {
        Some(Self::with_suffix(rel)?.0)
    }

    /// The name without its archive suffix: `lab.tar.gz` is `lab`, a lone
    /// gzip `data.csv.gz` is `data.csv`; `archive` when nothing is left.
    pub(super) fn stem(rel: &str) -> String {
        let name = rel.rsplit('/').next().unwrap_or(rel);
        let cut = Self::with_suffix(name).map_or(0, |(_, suffix)| suffix);
        let stem = &name[..name.len() - cut];
        if stem.is_empty() {
            "archive".into()
        } else {
            stem.into()
        }
    }

    fn with_suffix(rel: &str) -> Option<(Format, usize)> {
        let lower = rel.to_ascii_lowercase();
        let suffixes = [
            (".tar.gz", Format::TarGz),
            (".tgz", Format::TarGz),
            (".tar", Format::Tar),
            (".gz", Format::Gz),
            (".zip", Format::Zip),
        ];
        suffixes
            .into_iter()
            .find(|(suffix, _)| lower.ends_with(suffix))
            .map(|(suffix, format)| (format, suffix.len()))
    }
}

/// The refusal for a file that is none of the formats.
pub(super) fn not_an_archive(rel: &str) -> String {
    let name = rel.rsplit('/').next().unwrap_or(rel);
    format!("{name} is not an archive Oculus opens (zip, tar, tar.gz, tgz or gz).")
}
