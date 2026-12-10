//! The words a library says: counted over text, for the spelling suggestions
//! (`pages::retrieval::vocabulary`). A word is three to twenty-four ASCII
//! letters; a token with a digit or any other character in it (`MAST10006`,
//! `naïve`) is not one.

use std::collections::HashMap;

/// Shortest and longest word kept.
const LEN: std::ops::RangeInclusive<usize> = 3..=24;

/// How often a word occurs, and how often it starts with a capital.
#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub struct Tally {
    pub count: u32,
    pub capitalised: u32,
}

impl Tally {
    /// A name rather than a common word: capitalised wherever it occurs
    /// (nine in ten, to allow the start of a sentence), and seen twice.
    pub fn is_proper(&self) -> bool {
        self.count >= 2 && self.capitalised * 10 >= self.count * 9
    }
}

/// The words of every text in `texts`, lowercased, with their tallies.
pub fn tally<'a>(texts: impl IntoIterator<Item = &'a str>) -> HashMap<String, Tally> {
    let mut out: HashMap<String, Tally> = HashMap::new();
    for text in texts {
        for token in text.split(|c: char| !c.is_alphanumeric()) {
            if !LEN.contains(&token.len()) || !token.bytes().all(|b| b.is_ascii_alphabetic()) {
                continue;
            }
            let entry = out.entry(token.to_ascii_lowercase()).or_default();
            entry.count += 1;
            if token.as_bytes()[0].is_ascii_uppercase() {
                entry.capitalised += 1;
            }
        }
    }
    out
}
