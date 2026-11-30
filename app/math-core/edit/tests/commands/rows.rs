//! Enter.

use super::harness::{Case, check_all};

#[test]
fn enter_in_inline_maths_leaves() {
    check_all(&[("a|b", &["enter"], "a|b  => Leave(Right)")], false);
}

/// A display block keeps one row per line, as the note
/// stores it (`a \\`, a newline, `b`).
#[test]
fn enter_in_display_maths_adds_a_row_never_a_second_empty_one() {
    let cases: &[Case] = &[
        ("a|b", &["enter"], "a \\\\\n|b"),
        ("ab|", &["enter"], "ab \\\\\n|"),
        // The new row starts its line: what is typed goes after the
        // newline, and Backspace joins the rows back.
        ("ab|", &["enter", "t:c"], "ab \\\\\nc|"),
        ("ab|", &["enter", "bs"], "ab|"),
        ("a| b", &["enter"], "a \\\\\n|b"),
        // Inside a structure the row splits after it.
        (r"\frac{a|}{b}c", &["enter"], "\\frac{a}{b} \\\\\n|c"),
        // On an empty row nothing happens.
        ("|", &["enter"], "|"),
        ("ab|", &["enter", "enter"], "ab \\\\\n|"),
        // A formula with rows already keeps its own break.
        (r"a\\b|", &["enter"], r"a\\b\\|"),
        (r"a|\\", &["enter"], r"a\\|"),
        (r"a\\|", &["enter"], r"a\\|"),
        (r"\\|a", &["enter"], r"\\|a"),
    ];
    check_all(cases, true);
}

/// In an environment's rows, a new row of empty cells.
#[test]
fn enter_in_an_array_adds_an_array_row() {
    let cases: &[Case] = &[
        // A whole block's environment goes one row per line.
        (
            r"\begin{aligned}a&=b|\end{aligned}",
            &["enter"],
            "\\begin{aligned}\na&=b \\\\\n|&\n\\end{aligned}",
        ),
        (
            r"\begin{aligned}a|&=b\\c&=d\end{aligned}",
            &["enter"],
            r"\begin{aligned}a&=b\\|&\\c&=d\end{aligned}",
        ),
        // Beside an array that is the whole row: the row joins it.
        (
            r"\begin{aligned}a&=b\end{aligned}|",
            &["enter"],
            "\\begin{aligned}\na&=b \\\\\n|&\n\\end{aligned}",
        ),
        // Beside a matrix, a value, the formula's row splits instead.
        (
            r"\begin{bmatrix}1&2&3\end{bmatrix}|",
            &["enter"],
            "\\begin{bmatrix}1&2&3\\end{bmatrix} \\\\\n|",
        ),
        (
            r"|\begin{pmatrix}a\\b\end{pmatrix}",
            &["enter"],
            " \\\\\n|\\begin{pmatrix}a\\\\b\\end{pmatrix}",
        ),
        // Inside a larger formula the rows stay on one line.
        (
            r"x=\begin{aligned}a&=b|\end{aligned}",
            &["enter"],
            r"x=\begin{aligned}a&=b\\|&\end{aligned}",
        ),
        // An empty array row: nothing; one after: the caret goes there.
        (
            r"\begin{aligned}a&=b\\|&\end{aligned}",
            &["enter"],
            r"\begin{aligned}a&=b\\|&\end{aligned}",
        ),
        (
            r"\begin{aligned}a&=b|\\&\end{aligned}",
            &["enter"],
            r"\begin{aligned}a&=b\\|&\end{aligned}",
        ),
        // KaTeX drops a last row of one empty cell: no row to add.
        (
            r"\begin{gathered}a|\end{gathered}",
            &["enter"],
            r"\begin{gathered}a|\end{gathered}",
        ),
        (
            r"\begin{cases}a&b|\end{cases}",
            &["enter"],
            "\\begin{cases}\na&b \\\\\n|&\n\\end{cases}",
        ),
        (
            "\\begin{bmatrix}\na & b \\\\\nc & d|\n\\end{bmatrix}",
            &["enter"],
            "\\begin{bmatrix}\na & b \\\\\nc & d \\\\\n|&\n\\end{bmatrix}",
        ),
        // Enter then Backspace twice (out of the alignment, then gone)
        // removes the empty row; block layout keeps its leading and
        // trailing newlines around the remaining row.
        (
            r"\begin{aligned}a&=b\\c&=d|\end{aligned}",
            &["enter", "bs", "bs"],
            r"\begin{aligned}a&=b\\c&=d|\end{aligned}",
        ),
        (
            r"\begin{aligned}a&=b|\end{aligned}",
            &["enter", "bs", "bs"],
            "\\begin{aligned}\na&=b|\n\\end{aligned}",
        ),
        // An empty last cell ends its line on the `&` again.
        (
            r"\begin{aligned}{}&|\end{aligned}",
            &["enter", "bs", "bs"],
            "\\begin{aligned}\n{}&\n|\\end{aligned}",
        ),
    ];
    check_all(cases, true);
}
