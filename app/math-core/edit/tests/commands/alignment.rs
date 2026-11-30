//! Alignment points delete as syntax; only consecutive aligned rows stay wrapped.

use super::harness::{check_all, field, marked};
use oculus_math_edit::{Affinity, Command};

#[test]
fn deleting_points_shrinks_and_splits_the_aligned_runs() {
    check_all(
        &[
            (
                r"\begin{aligned}a&|=b\\c&=d\\e&=f\end{aligned}",
                &["bs"],
                r"a|=b\\\begin{aligned}c&=d\\e&=f\end{aligned}",
            ),
            (
                r"\begin{aligned}a&=b\\c&|=d\\e&=f\end{aligned}",
                &["bs"],
                r"\begin{aligned}a&=b\end{aligned}\\c|=d\\\begin{aligned}e&=f\end{aligned}",
            ),
            (
                r"\begin{aligned}a&=b\\c&=d\\e&|=f\end{aligned}",
                &["bs"],
                r"\begin{aligned}a&=b\\c&=d\end{aligned}\\e|=f",
            ),
            (
                r"\begin{aligned}a&|=b&c\\d&=e&f\end{aligned}",
                &["bs"],
                r"\begin{aligned}a|=b&c\\d&=e&f\end{aligned}",
            ),
            (
                r"\begin{aligned}a|&=b\\c&=d\end{aligned}",
                &["del"],
                r"a|=b\\\begin{aligned}c&=d\end{aligned}",
            ),
        ],
        true,
    );
}

#[test]
fn removing_every_point_leaves_only_plain_rows() {
    let mut f = field(r"\begin{aligned}|a&=b\\c&=d\\e&=f\\g&=h\end{aligned}", true);
    for _ in 0..4 {
        let at = f.source().find('&').unwrap() + 1;
        f = f
            .caret_at(at, Affinity::After)
            .run(&Command::Backspace)
            .field;
    }
    assert_eq!(marked(&f), r"a=b\\c=d\\e=f\\g|=h");
}

#[test]
fn nested_structures_keep_the_grouping_they_need() {
    check_all(
        &[
            (
                r"\frac{\begin{aligned}a&|=b\end{aligned}}{x}",
                &["bs"],
                r"\frac{a|=b}{x}",
            ),
            (
                r"\frac{\begin{aligned}a&|=b\\c=d\end{aligned}}{x}",
                &["bs"],
                r"\frac{\begin{gathered}a|=b\\c=d\end{gathered}}{x}",
            ),
            (r"\begin{aligned}a&|=b\end{aligned}^2", &["bs"], "{a|=b}^2"),
            (
                r"\begin{aligned}a&|=b\\c&=d\end{aligned}+x",
                &["bs"],
                r"\begin{gathered}a|=b\\\begin{aligned}c&=d\end{aligned}\end{gathered}+x",
            ),
            (
                r"\begin{aligned}a&|\begin{matrix}x&y\end{matrix}\end{aligned}",
                &["bs"],
                r"a|\begin{matrix}x&y\end{matrix}",
            ),
        ],
        true,
    );
}

#[test]
fn empty_cells_and_literal_ampersands_do_not_keep_alignment_alive() {
    check_all(
        &[
            (r"\begin{aligned}&|=b\end{aligned}", &["bs"], "|=b"),
            (r"\begin{aligned}a|&\end{aligned}", &["del"], "a|"),
            (r"\begin{aligned}|&\end{aligned}", &["bs"], "|"),
            (
                r"\begin{aligned}\text{a\&b}&|=c\end{aligned}",
                &["bs"],
                r"\text{a\&b}|=c",
            ),
            (r"\begin{aligned}‹a&›=b\end{aligned}", &["bs"], "|=b"),
        ],
        true,
    );
}

#[test]
fn syntax_spacing_and_local_styles_survive() {
    check_all(
        &[
            (
                r"\begin{aligned}\alpha&|b\end{aligned}",
                &["bs"],
                r"\alpha |b",
            ),
            (
                r"\begin{aligned}[t]a&|=b\\[2pt]c&=d\end{aligned}",
                &["bs"],
                r"[t]a|=b\\[2pt]\begin{aligned}c&=d\end{aligned}",
            ),
            (
                "\\begin{aligned}\na&|=b \\\\\nc&=d\n\\end{aligned}",
                &["bs"],
                "\na|=b \\\\\n\\begin{aligned}c&=d\n\\end{aligned}",
            ),
            (
                r"\begin{aligned}\color{red}a&|=b\end{aligned}",
                &["bs"],
                r"{\color{red}a|=b}",
            ),
            (
                "\\begin{aligned}a% & comment\n&|=b\\end{aligned}",
                &["bs"],
                "a|% & comment\n=b",
            ),
        ],
        true,
    );
}

#[test]
fn unrelated_edits_and_other_environments_keep_their_source() {
    check_all(
        &[
            (
                r"\begin{aligned}a|=b\end{aligned}",
                &["t:x"],
                r"\begin{aligned}ax|=b\end{aligned}",
            ),
            (
                r"\begin{aligned}\text{a\&|b}\end{aligned}",
                &["bs"],
                r"\begin{aligned}\text{a|b}\end{aligned}",
            ),
            (
                r"\begin{cases}a&|b\end{cases}",
                &["bs"],
                r"\begin{cases}a|&b\end{cases}",
            ),
            (
                r"\begin{matrix}a&|b\end{matrix}",
                &["bs"],
                r"\begin{matrix}a|&b\end{matrix}",
            ),
        ],
        true,
    );
}

#[test]
fn middle_rows_losing_their_last_point_and_replaced_points_are_normalized() {
    check_all(
        &[(
            r"\begin{aligned}a&=b\\x|&\\c&=d\end{aligned}",
            &["del"],
            r"\begin{aligned}a&=b\end{aligned}\\x|\\\begin{aligned}c&=d\end{aligned}",
        )],
        true,
    );
    let f = field(r"\begin{aligned}‹a&=b\\c=›d\end{aligned}", true);
    let next = f.run(&Command::Paste(r"a=b\\c&=".to_owned()));
    assert_eq!(
        next.field.source(),
        r"a=b\\\begin{aligned}c&=d\end{aligned}"
    );
}

#[test]
fn an_ampersand_starts_and_restores_display_alignment() {
    check_all(
        &[
            ("a|", &["t:&=b"], r"\begin{aligned}a&=b|\end{aligned}"),
            ("a|=b", &["t:&"], r"\begin{aligned}a&|=b\end{aligned}"),
            ("|", &["t:&="], r"\begin{aligned}&=|\end{aligned}"),
            (
                r"a=b\\c|=d\\e=f",
                &["t:&"],
                r"a=b\\\begin{aligned}c&|=d\end{aligned}\\e=f",
            ),
            (
                r"\begin{aligned}a&|=b\end{aligned}",
                &["bs", "t:&"],
                r"\begin{aligned}a&|=b\end{aligned}",
            ),
            (
                r"\begin{aligned}a&=b\\c&|=d\\e&=f\end{aligned}",
                &["bs", "t:&"],
                r"\begin{aligned}a&=b\\c&|=d\\e&=f\end{aligned}",
            ),
        ],
        true,
    );
}

#[test]
fn adding_alignment_keeps_literal_and_nested_contexts_distinct() {
    check_all(
        &[
            ("a|", &["t:&="], r"a\&=|"),
            (r"\text{a|}", &["t:&="], r"\text{a\&=|}"),
            (r"\frac{a|}{b}", &["t:&="], r"\frac{a\&=|}{b}"),
        ],
        false,
    );
    check_all(
        &[
            (r"\text{a|}", &["t:&="], r"\text{a\&=|}"),
            (r"\frac{a|}{b}", &["t:&="], r"\frac{a\&=|}{b}"),
            ("a|", &[r"t:\&"], r"a\&|"),
            (
                r"\frac{\begin{gathered}a|=b\\c=d\end{gathered}}{x}",
                &["t:&"],
                r"\frac{\begin{gathered}\begin{aligned}a&|=b\end{aligned}\\c=d\end{gathered}}{x}",
            ),
            (
                r"\begin{aligned}\color{red}a&=b\end{aligned}\\c|=d",
                &["t:&"],
                r"\begin{aligned}\color{red}a&=b\end{aligned}\\\begin{aligned}c&|=d\end{aligned}",
            ),
            (
                r"\begin{aligned}a&=b\end{aligned}\\\\c|=d",
                &["t:&"],
                r"\begin{aligned}a&=b\end{aligned}\\\\\begin{aligned}c&|=d\end{aligned}",
            ),
        ],
        true,
    );
}

#[test]
fn an_ampersand_fills_an_empty_next_cell_rather_than_adding_one() {
    check_all(
        &[
            (
                r"\begin{aligned}a&=b\\c&=d|\end{aligned}",
                &["enter", "t:1&="],
                r"\begin{aligned}a&=b\\c&=d\\1&=|\end{aligned}",
            ),
            (
                r"\begin{aligned}a&=b|\end{aligned}",
                &["enter", "t:1&="],
                "\\begin{aligned}\na&=b \\\\\n1 & =|\n\\end{aligned}",
            ),
            // A stale empty row behaves the same as a freshly entered one.
            (
                r"\begin{aligned}a&=b\\c&=d\\|&\end{aligned}",
                &["t:1&="],
                r"\begin{aligned}a&=b\\c&=d\\1&=|\end{aligned}",
            ),
            (
                r"\begin{aligned}a&=b\\c|&\end{aligned}",
                &["t:&="],
                r"\begin{aligned}a&=b\\c&=|\end{aligned}",
            ),
            // Mid-cell `&` carries what followed the caret into the empty next cell.
            (
                r"\begin{aligned}a&=b\\1|=5&\end{aligned}",
                &["t:&"],
                r"\begin{aligned}a&=b\\1&|=5\end{aligned}",
            ),
            // Spaced empty middle cell keeps its spacing around the moved text.
            (
                r"\begin{aligned}a & = b & x \\ 1|=5 & & y\end{aligned}",
                &["t:&"],
                r"\begin{aligned}a & = b & x \\ 1 & |=5 & y\end{aligned}",
            ),
            // Four columns: `&&` moves through empty cells instead of expanding `\land`.
            (
                r"\begin{aligned}a&=b&&x\\|&&&\end{aligned}",
                &["t:c&=d&&y"],
                r"\begin{aligned}a&=b&&x\\c&=d&&y|\end{aligned}",
            ),
            // Deliberate extra column at the row's end still inserts a raw `&`.
            (
                r"\begin{aligned}a&=b\\c&=d|\end{aligned}",
                &["enter", "t:1&=&"],
                r"\begin{aligned}a&=b\\c&=d\\1&=&|\end{aligned}",
            ),
            // Non-empty next cell still inserts a raw `&`.
            (
                r"\begin{aligned}a|&=b\end{aligned}",
                &["t:&"],
                r"\begin{aligned}a&|&=b\end{aligned}",
            ),
        ],
        true,
    );
}

#[test]
fn backspace_in_an_empty_array_row_unaligns_or_removes_it() {
    check_all(
        &[
            // An empty aligned row leaves the alignment as an empty line;
            // the next Backspace removes the line, and the rows either side
            // share one alignment again.
            (
                r"\begin{aligned}a&=b\\c&=d\\|&\end{aligned}",
                &["bs"],
                r"\begin{aligned}a&=b\\c&=d\end{aligned}\\|",
            ),
            (
                r"\begin{aligned}a&=b\\c&=d\\|&\end{aligned}",
                &["bs", "bs"],
                r"\begin{aligned}a&=b\\c&=d|\end{aligned}",
            ),
            (
                r"\begin{aligned}a&=b\\|&\\c&=d\end{aligned}",
                &["bs"],
                r"\begin{aligned}a&=b\end{aligned}\\|\\\begin{aligned}c&=d\end{aligned}",
            ),
            (
                r"\begin{aligned}a&=b\\|&\\c&=d\end{aligned}",
                &["bs", "bs"],
                r"\begin{aligned}a&=b|\\c&=d\end{aligned}",
            ),
            (
                r"\begin{aligned}|&\\c&=d\end{aligned}",
                &["bs"],
                r"|\\\begin{aligned}c&=d\end{aligned}",
            ),
            // In its second cell too: the points go together.
            (
                r"\begin{aligned}a&=b\\&|\end{aligned}",
                &["bs"],
                r"\begin{aligned}a&=b\end{aligned}\\|",
            ),
            (
                r"\begin{aligned}a&=b\\c&=d|\end{aligned}",
                &["enter", "bs", "bs"],
                r"\begin{aligned}a&=b\\c&=d|\end{aligned}",
            ),
            (
                "\\begin{aligned}\na&=b \\\\\nc&=d|\n\\end{aligned}",
                &["enter", "bs"],
                "\\begin{aligned}\na&=b \\\\\nc&=d\n\\end{aligned}\\\\|",
            ),
            (
                "\\begin{aligned}\na&=b \\\\\nc&=d|\n\\end{aligned}",
                &["enter", "bs", "bs"],
                "\\begin{aligned}\na&=b \\\\\nc&=d|\n\\end{aligned}",
            ),
            // Nested in a structure, an empty aligned row goes at once.
            (
                r"\left(\begin{aligned}a&=b\\|&\end{aligned}\right)",
                &["bs"],
                r"\left(\begin{aligned}a&=b|\end{aligned}\right)",
            ),
            (
                r"\begin{cases}a&b\\|&\end{cases}",
                &["bs"],
                r"\begin{cases}a&b|\end{cases}",
            ),
            // A non-empty row only steps back to the previous row.
            (
                r"\begin{aligned}a&=b\\|&d\end{aligned}",
                &["bs"],
                r"\begin{aligned}a&=b|\\&d\end{aligned}",
            ),
            (
                r"\begin{aligned}a&=b\\c&=d|\end{aligned}",
                &["enter", "t:&", "bs"],
                r"\begin{aligned}a&=b\\c&=d\end{aligned}\\|",
            ),
            (
                r"\begin{aligned}a&=b\\c&=d|\end{aligned}",
                &["enter", "t:&", "bs", "bs", "t:1"],
                r"\begin{aligned}a&=b\\c&=d1|\end{aligned}",
            ),
            (
                r"\begin{aligned}a&=b|\\c&=d\end{aligned}",
                &["enter", "t:&", "bs", "bs"],
                r"\begin{aligned}a&=b|\\c&=d\end{aligned}",
            ),
            // Backspace in an empty cell beside a filled one keeps the
            // point and steps back; once the row is empty it leaves the
            // alignment, then goes.
            (
                r"\begin{aligned}a&=b\\33&|\end{aligned}",
                &["bs"],
                r"\begin{aligned}a&=b\\33|&\end{aligned}",
            ),
            (
                r"\begin{aligned}a&=b\\33&|\end{aligned}",
                &["bs", "bs", "bs", "bs"],
                r"\begin{aligned}a&=b\end{aligned}\\|",
            ),
            (
                r"\begin{aligned}a&=b\\33&|\end{aligned}",
                &["bs", "bs", "bs", "bs", "bs"],
                r"\begin{aligned}a&=b|\end{aligned}",
            ),
            (
                r"\begin{aligned}a&|\end{aligned}",
                &["bs"],
                r"\begin{aligned}a|&\end{aligned}",
            ),
            // The unaligned last row's `\\[…]` goes whole.
            (
                r"\begin{aligned}a&=b\\[2pt]|&\\[2pt]\end{aligned}",
                &["bs"],
                r"\begin{aligned}a&=b\end{aligned}\\|",
            ),
            (
                r"\begin{cases}x\\[2pt]|\\[2pt]\end{cases}",
                &["bs"],
                r"\begin{cases}x|\end{cases}",
            ),
            // Delete mirrors it: through the row's cells, then the row
            // goes, the caret at the start of the row after (or the end of
            // the row before).
            (
                r"\begin{aligned}a&=b\\c&=d\\|&\end{aligned}",
                &["del"],
                r"\begin{aligned}a&=b\\c&=d\\&|\end{aligned}",
            ),
            (
                r"\begin{aligned}a&=b\\c&=d\\|&\end{aligned}",
                &["del", "del"],
                r"\begin{aligned}a&=b\\c&=d|\end{aligned}",
            ),
            (
                r"\begin{aligned}a&=b\\|&\\c&=d\end{aligned}",
                &["del", "del"],
                r"\begin{aligned}a&=b\\|c&=d\end{aligned}",
            ),
            (
                r"\begin{cases}a&b\\|&\end{cases}",
                &["del", "del"],
                r"\begin{cases}a&b|\end{cases}",
            ),
            // A matrix's Delete keeps its own rule: at the end it selects.
            (
                r"\begin{bmatrix}1&2\\|&\end{bmatrix}",
                &["del"],
                r"\begin{bmatrix}1&2\\&|\end{bmatrix}",
            ),
            // CRLF line endings stay CRLF.
            (
                "\\begin{aligned}\r\na&=b \\\\\r\nc&=d \\\\\r\n|&\r\n\\end{aligned}",
                &["bs"],
                "\\begin{aligned}\r\na&=b \\\\\r\nc&=d\r\n\\end{aligned}\\\\|",
            ),
        ],
        true,
    );
}
