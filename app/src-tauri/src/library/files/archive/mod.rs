//! Archives opened in the app (docs/viewers.md, "An archive opens as a list
//! of its entries"). `archive_list` reads what a zip, tar, `.tar.gz`/`.tgz`
//! or lone gzip holds; `archive_extract` writes one entry into the view cache
//! for its own viewer; `archive_extract_all` (Extract here) unpacks an archive
//! in the student's own folders beside it. Every entry's name is normalised
//! once (`names`): one that could leave its folder is refused, a link is
//! skipped, dot-names and `__MACOSX` are left out. Sizes are capped against
//! zip bombs, and saying so is part of each answer.

pub mod extract;
mod format;
pub mod list;
mod names;
#[cfg(test)]
mod tests;
pub mod unpack;
mod walk;

pub use extract::{archive_extract, Extracted, VIEW_CAP};
pub use list::{archive_list, ListedEntry, Listing, MAX_LISTED};
pub use unpack::{archive_extract_all, Caps, Skipped, Unpacked};

/// One mebibyte, for the caps and the sentences that name them.
const MB: u64 = 1024 * 1024;

/// A size cap as the sentences say it: "200 MB", "2 GB".
pub(in crate::library::files) fn shown_cap(cap: u64) -> String {
    if cap >= 1024 * MB && cap.is_multiple_of(1024 * MB) {
        format!("{} GB", cap / (1024 * MB))
    } else {
        format!("{} MB", cap.div_ceil(MB))
    }
}
