//! Search over lecture transcripts: which stretch of which recording says
//! the query's words. Each transcript is cut into windows of about 30 s,
//! the windows are ranked by bm25 in an SQLite FTS5 index built in memory
//! for the one call, and neighbouring hits in one recording merge into a
//! passage. Nothing is stored, so nothing goes stale and a read-only library
//! is enough. The ranking is the lecture-recall eval's prototype
//! (`data/evals/lecture-recall/lecture_search.py`), ported as it is;
//! docs/cli.md says what the CLI prints.

mod clock;
mod index;
mod merge;
mod query;
mod windows;

#[cfg(test)]
mod tests;

pub use clock::{clock, parse_clock};
pub use merge::{passages, Passage};
pub use query::terms;
pub use windows::{windows, Window};

/// How many windows bm25 hands to the merge.
pub const RANKED: usize = 60;

/// The best `n` passages of `windows` for `query`, best first. An empty
/// result means no window holds any of the words; a query with no word left
/// once the stop list is gone is an error, as there is nothing to rank.
pub async fn search(windows: &[Window], query: &str, n: usize) -> Result<Vec<Passage>, String> {
    let terms = terms(query);
    if terms.is_empty() {
        return Err(format!(
            "nothing to search for in \"{query}\" — give a few of the subject's own words"
        ));
    }
    let ranked = index::rank(windows, &terms, RANKED).await?;
    let mut found = passages(windows, &ranked);
    found.truncate(n);
    Ok(found)
}
