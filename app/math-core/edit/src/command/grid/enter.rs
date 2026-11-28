//! Enter and Backspace on array rows (`aligned`, `cases`, a matrix):
//! adding a row of empty cells and removing an all-empty row.

use super::{find::read_array, model::Piece, write::cell_path};
use crate::{
    command::{Target, finish, splice::splice},
    field::{Field, Outcome, Selection},
    slot::{SlotId, SlotKind},
};

/// A new row of empty cells after `cell`'s row, as wide as that row, the
/// caret in its first cell; the caret just goes to the next row when that
/// one is empty, and an empty row adds nothing. KaTeX drops a last row
/// of one empty cell, so a one-column array gets no new last row.
pub fn array_row(field: &Field, cell: SlotId) -> Outcome {
    let stops = field.stops();
    let (Some((slot, atom)), SlotKind::Cell { row, .. }) =
        (stops.owner(cell), stops.slot(cell).kind)
    else {
        return Outcome::none(field);
    };
    let Some(array) = read_array(field, slot, atom) else {
        return Outcome::none(field);
    };
    let empty = |cells: &[SlotId]| cells.iter().all(|&c| stops.slot(c).is_empty());
    let current = &array.cells[row];
    if empty(current) {
        return Outcome::none(field);
    }
    if let Some(next) = array.cells.get(row + 1)
        && empty(next)
    {
        let caret = stops.first_stop(next[0]);
        return Outcome::moved(field.clone().select(Selection::caret(caret)));
    }
    let width = current.len();
    if width == 1 && row + 1 == array.cells.len() {
        return Outcome::none(field);
    }
    let mut model = array.model;
    model.insert_row(row, width);
    let written = model.write();
    let spliced = splice(field, slot, array.content, &written.text);
    let target = Target::Slot {
        path: cell_path(&stops.slot(slot).path, atom, model.index(row + 1, 0)),
        offset: spliced.at + written.cells[row + 1][0].start,
    };
    let outcome = finish(field, spliced.source, &target);
    let new = outcome.field.stops();
    let landed = new.stop(outcome.field.selection().head).slot;
    if outcome.changes.is_empty()
        || !matches!(new.slot(landed).kind, SlotKind::Cell { row: r, col: 0 } if r == row + 1)
    {
        return Outcome::none(field);
    }
    outcome
}

/// Backspace at the start of the first cell of an all-empty row in an
/// array of more than one row removes that row, caret at the end of the
/// row before (or at the first cell's start when row 0 is removed).
pub fn remove_array_row(field: &Field, cell: SlotId) -> Option<Outcome> {
    let stops = field.stops();
    let (Some((slot, atom)), SlotKind::Cell { row, col: 0 }) =
        (stops.owner(cell), stops.slot(cell).kind)
    else {
        return None;
    };
    let array = read_array(field, slot, atom)?;
    if array.cells.len() <= 1 || !array.cells[row].iter().all(|&c| stops.slot(c).is_empty()) {
        return None;
    }
    let mut model = array.model;
    // An empty last cell's stop sits against `\end{...}`, so the newline
    // closing a block-laid-out array sits at the end of the row's last `&`.
    if row + 1 == model.rows.len()
        && model.tail.is_empty()
        && let Some(Piece::Kept(sep)) = model.rows[row].seps.last()
    {
        let tail_ws = &sep[sep.trim_end().len()..];
        if let Some(nl) = tail_ws.find(['\r', '\n']) {
            tail_ws[nl..].clone_into(&mut model.tail);
        }
    }
    model.remove_row(row);
    let written = model.write();
    let (target_row, target_col, at_end) = if row > 0 {
        let prev = row - 1;
        let last_col = model.rows[prev].cells.len().checked_sub(1)?;
        (prev, last_col, true)
    } else {
        (0, 0, false)
    };
    let cell_range = written.cells.get(target_row)?.get(target_col)?;
    let spliced = splice(field, slot, array.content, &written.text);
    let offset = spliced.at
        + if at_end {
            cell_range.end
        } else {
            cell_range.start
        };
    let target = Target::Slot {
        path: cell_path(
            &stops.slot(slot).path,
            atom,
            model.index(target_row, target_col),
        ),
        offset,
    };
    let mut outcome = finish(field, spliced.source, &target);
    if outcome.changes.is_empty() {
        return None;
    }
    outcome.isolate = true;
    Some(outcome)
}
