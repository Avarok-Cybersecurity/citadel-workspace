//! Resizing a table: its grid's column widths, or one row's height. Each column's width is a
//! register of its own in the CRDT, keyed by the column (`cdoc_crdt::ColumnKey`), as is each
//! row's height: two people resizing different columns both keep their change, and two
//! resizing one column converge on one of their widths. The table is the one holding `at`,
//! not necessarily the caret's (a border can be dragged without moving the caret).

use super::{done, Ctx, Outcome};
use crate::error::EditError;
use crate::position::Position;
use cdoc_crdt::Atom;
use cdoc_model::{Length, RowHeight};

/// The narrowest a column may be made: a quarter inch, room for a caret and a letter.
pub const MIN_COLUMN_WIDTH: Length = Length(1800);
/// The least height a row may be given: about one line of small text.
pub const MIN_ROW_HEIGHT: Length = Length(900);

/// Sets the column widths of the grid of the table holding `at`: one width per grid column,
/// each at least [`MIN_COLUMN_WIDTH`].
pub(crate) fn set_column_widths(
    ctx: &mut Ctx<'_, '_>,
    at: Position,
    widths: &[Length],
) -> Result<Outcome, EditError> {
    let t = ctx.table_of(ctx.cell_at(at.index(ctx.tx.doc)?)?)?;
    if widths.len() != t.model.column_widths.len() {
        return Err(EditError::InvalidArgument(
            "a width is needed for every column of the table",
        ));
    }
    if widths.iter().any(|w| w.0 < MIN_COLUMN_WIDTH.0) {
        return Err(EditError::InvalidArgument(
            "a column cannot be narrower than a quarter inch",
        ));
    }
    ctx.set_widths(&t, widths)?;
    Ok(done(ctx.selection))
}

/// Sets the height rule of row `row` of the table holding `at`: `None` grows with its content.
pub(crate) fn set_row_height(
    ctx: &mut Ctx<'_, '_>,
    at: Position,
    row: u32,
    height: Option<RowHeight>,
) -> Result<Outcome, EditError> {
    let t = ctx.table_of(ctx.cell_at(at.index(ctx.tx.doc)?)?)?;
    let r = usize::try_from(row).map_err(|_| EditError::InvalidArgument("no such row"))?;
    let (Some(&(node, _)), Some(model)) = (t.rows.get(r), t.model.rows.get(r)) else {
        return Err(EditError::InvalidArgument("the table has no such row"));
    };
    if let Some(RowHeight::AtLeast { height } | RowHeight::Exact { height }) = height {
        if height.0 < MIN_ROW_HEIGHT.0 {
            return Err(EditError::InvalidArgument(
                "a row cannot be lower than nine points",
            ));
        }
    }
    let index = ctx.node_index(node)?;
    let atom = Atom::Row {
        height,
        cant_split: model.cant_split,
    };
    ctx.tx.set_block(index, &atom)?;
    Ok(done(ctx.selection))
}
