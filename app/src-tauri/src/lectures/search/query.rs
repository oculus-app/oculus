//! The query's words: lower-case `[a-z0-9]+` runs, less the stop list and
//! single characters, joined with OR for FTS5.

/// Question words and filler a student types around the subject's terms;
/// each would match nearly every window.
const STOP: &[&str] = &[
    "a",
    "an",
    "the",
    "of",
    "to",
    "in",
    "on",
    "for",
    "and",
    "or",
    "is",
    "are",
    "was",
    "were",
    "be",
    "been",
    "what",
    "why",
    "how",
    "when",
    "which",
    "who",
    "does",
    "do",
    "did",
    "can",
    "could",
    "should",
    "would",
    "i",
    "me",
    "my",
    "we",
    "our",
    "you",
    "your",
    "it",
    "its",
    "this",
    "that",
    "these",
    "those",
    "with",
    "as",
    "at",
    "by",
    "from",
    "about",
    "into",
    "than",
    "then",
    "so",
    "if",
    "not",
    "no",
    "vs",
    "between",
    "difference",
    "explain",
    "lecture",
    "lecturer",
    "say",
    "said",
    "talk",
    "talked",
    "where",
    "they",
    "he",
    "she",
];

/// The words of `query` that are searched for, in order, repeats kept.
pub fn terms(query: &str) -> Vec<String> {
    query
        .to_lowercase()
        .split(|c: char| !(c.is_ascii_lowercase() || c.is_ascii_digit()))
        .filter(|t| t.len() > 1 && !STOP.contains(t))
        .map(str::to_string)
        .collect()
}

/// Which of the query's words a window must hold.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Words {
    /// At least one: the CLI's reading of a question.
    Any,
    /// Every one: the app's exact-word search.
    Every,
}

/// `terms` as an FTS5 query. Each is quoted, so a word FTS5 reads as an
/// operator stays a word.
pub(super) fn matching(terms: &[String], words: Words) -> String {
    let join = if words == Words::Any { " OR " } else { " AND " };
    terms
        .iter()
        .map(|t| format!("\"{t}\""))
        .collect::<Vec<_>>()
        .join(join)
}
