//! Matrices typed as in MATLAB (`[a b; c d]`): Space between terms starts
//! a cell, `;` a row, Backspace in an empty cell takes its column or row
//! back, and the closing bracket trims empty ends. A grid is a matrix
//! environment's cells ([`find::MATRIX_ENVS`]), or a bracket group as one
//! cell, which becomes the matrix its brackets draw at its first new cell
//! or row. Each key's rule is in its own file; `write` splices the result
//! into the source (one change, its own undo step), keeping the text of
//! every cell and separator it did not touch.

mod backspace;
mod close;
mod enter;
mod find;
mod layout;
mod model;
mod row;
mod space;
mod write;

use super::{
    Target, alignment, finish,
    template::{place, selection_slot},
};
use crate::{
    field::{Field, Outcome, Selection},
    slot::{SlotId, SlotKind},
};
use find::grid_at;
use model::{Model, Piece};

pub use enter::{array_row, remove_array_row};
pub use find::MATRIX_ENVS;
pub(super) use find::{Array, read_array};
pub use layout::top_break;

/// Which end of a cell the caret goes to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum At {
    Start,
    End,
}

/// A cell, by row and column, and which end of it.
#[derive(Clone, Copy, Debug)]
pub struct CellTarget {
    pub row: usize,
    pub col: usize,
    pub at: At,
}

/// What a key does to a grid.
#[derive(Clone, Debug)]
pub enum GridEdit {
    /// The grid rewritten (a bracket group when one cell is left), the
    /// caret in a cell.
    Edit(Model, CellTarget),
    /// Only the caret moves.
    Move(CellTarget),
    /// A matrix closed: the caret after it.
    Close(Model),
}

/// The key that closes a matrix as its right bracket.
fn close_key(env: &str) -> Option<char> {
    Some(match env {
        "pmatrix" => ')',
        "bmatrix" => ']',
        "Bmatrix" => '}',
        "vmatrix" => '|',
        _ => return None,
    })
}

/// A plain key in the grid at the caret: Space, `;` or a matrix's closing
/// bracket (a bracket group's closer is typed as itself). `None` when it
/// isn't a grid key there, or would change nothing.
pub fn key(field: &Field, c: char) -> Option<Outcome> {
    if !matches!(c, ' ' | ';' | ')' | ']' | '}' | '|') {
        return None;
    }
    let at = grid_at(field)?;
    let edit = match c {
        ' ' => space::space(&at)?,
        ';' => row::semicolon(&at),
        _ if !at.group && close_key(at.env) == Some(c) => close::close(&at),
        _ => return None,
    };
    acted(field, write::apply(field, &at, edit))
}

/// Backspace at the start of an empty cell of a grid of more than one:
/// its column or row goes when all empty.
pub fn backspace(field: &Field) -> Option<Outcome> {
    let at = grid_at(field)?;
    let edit = backspace::backspace(&at)?;
    acted(field, write::apply(field, &at, edit))
}

/// Whether Space edits or moves in a grid here (so it is not the view's).
pub fn takes_space(field: &Field) -> bool {
    key(field, ' ').is_some()
}

/// `&`: in an array cell a raw `&`, starting a new cell, the caret at its
/// start; when the next cell in the row is empty, the caret goes into it
/// instead, taking what followed it there. A plain display row starts
/// alignment and joins adjacent aligned rows; elsewhere, or where a new
/// cell would not render, `\&`.
pub fn ampersand(field: &Field) -> Outcome {
    if let Some(outcome) = alignment::insert(field) {
        return outcome;
    }
    let (slot, range) = selection_slot(field);
    let stops = field.stops();
    if let SlotKind::Cell { row, col } = stops.slot(slot).kind {
        if field.selection().is_caret()
            && let Some(outcome) = ampersand_next_cell(field, slot, row, col)
        {
            return outcome;
        }
        let mut path = stops.slot(slot).path.clone();
        if let Some(last) = path.steps.last_mut() {
            last.1 += 1;
        }
        let spliced = super::splice::splice(field, slot, range.clone(), "&");
        let outcome = finish(
            field,
            spliced.source,
            &Target::Slot {
                path,
                offset: spliced.end,
            },
        );
        if !outcome.changes.is_empty() {
            return outcome;
        }
    }
    place(field, slot, range, r"\&", "")
}

/// `&` at a caret in an array cell whose next cell in the same row exists
/// and is empty: moves into that cell, carrying any text after the caret.
fn ampersand_next_cell(field: &Field, slot: SlotId, row: usize, col: usize) -> Option<Outcome> {
    let stops = field.stops();
    let (parent, atom) = stops.owner(slot)?;
    let array = read_array(field, parent, atom)?;
    let next = *array.cells.get(row)?.get(col + 1)?;
    if !stops.slot(next).is_empty() {
        return None;
    }
    let offset = stops.offset(field.selection().head);
    let interior = &stops.slot(slot).interior;
    let at = offset.clamp(interior.start, interior.end);
    let source = field.source();
    let before = &source[interior.start..at];
    let after = &source[at..interior.end];
    if after.trim().is_empty() {
        return Some(Outcome::moved(
            field
                .clone()
                .select(Selection::caret(stops.first_stop(next))),
        ));
    }
    let mut model = array.model;
    before
        .trim_end()
        .clone_into(&mut model.rows[row].cells[col]);
    after
        .trim_start()
        .clone_into(&mut model.rows[row].cells[col + 1]);
    space_filled_cell(&mut model, row, col);
    let written = model.write();
    let spliced = super::splice::splice(field, parent, array.content, &written.text);
    let outcome = finish(
        field,
        spliced.source,
        &Target::Slot {
            path: write::cell_path(&stops.slot(parent).path, atom, model.index(row, col + 1)),
            offset: spliced.at + written.cells[row][col + 1].start,
        },
    );
    (!outcome.changes.is_empty()).then_some(outcome)
}

/// Keeps a filled empty cell's spacing consistent with `splice::cell_space`:
/// a trailing newline after `&` moves past the new cell content, and a spaced
/// separator keeps a space before a following `&` or `\\`.
fn space_filled_cell(model: &mut Model, row: usize, col: usize) {
    let sep = match &mut model.rows[row].seps[col] {
        Piece::Kept(text) => text,
        Piece::New => return,
    };
    let line_end = sep.trim_end().len();
    let suffix = if sep[..line_end].ends_with('&') && sep[line_end..].contains('\n') {
        let rest = sep[line_end..].to_owned();
        sep.truncate(line_end);
        sep.push(' ');
        Some(rest)
    } else if sep.ends_with(char::is_whitespace) {
        Some(" ".to_owned())
    } else {
        None
    };
    let Some(suffix) = suffix else {
        return;
    };
    let needs_sep = suffix == " ";
    let after = if let Some(Piece::Kept(text)) = model.rows[row].seps.get_mut(col + 1) {
        Some(text)
    } else if col + 1 + 1 == model.rows[row].cells.len() {
        if let Some(Piece::Kept(text)) = model.breaks.get_mut(row) {
            Some(text)
        } else if row + 1 == model.rows.len() {
            Some(&mut model.tail)
        } else {
            None
        }
    } else {
        None
    };
    if let Some(text) = after
        && (!needs_sep || text.starts_with('&') || text.starts_with(r"\\"))
    {
        text.insert_str(0, &suffix);
    }
}

/// The outcome, when it changed the source or moved the caret.
fn acted(field: &Field, outcome: Outcome) -> Option<Outcome> {
    (!outcome.changes.is_empty() || outcome.field.selection() != field.selection())
        .then_some(outcome)
}
