//! Splitting a merged cell: the caret's cell gives up its spans, and every grid slot it
//! covered gets a cell of its own, formatted as it was and empty; its content stays in the
//! top-left one.

use super::table_grid::{caret_place, cell_atom, first_paragraph};
use super::{done, Ctx, Outcome};
use crate::error::EditError;
use cdoc_model::CellProperties;

/// Splits the caret's cell into one cell per grid slot it spans.
pub(crate) fn split(ctx: &mut Ctx<'_, '_>) -> Result<Outcome, EditError> {
    let t = ctx.caret_table()?;
    let places = t.model.placements();
    let p = caret_place(&t, &places)?;
    if p.col_span == 1 && p.row_span == 1 {
        return Err(EditError::NotApplicable("the cell is not merged"));
    }
    let single = CellProperties {
        col_span: 1,
        row_span: 1,
        ..p.cell.properties.clone()
    };
    let cell = cell_atom(p.cell, single);
    let paragraph = first_paragraph(p.cell);
    // Where each row's new cells go, and how many: right of the cell in its own row, at its
    // column in the rows it spanned. Found before anything moves.
    let mut inserts = vec![(ctx.slot(&t, &places, p.row, p.col + 1)?, p.col_span - 1)];
    for row in p.row + 1..p.row + p.row_span {
        inserts.push((ctx.slot(&t, &places, row, p.col)?, p.col_span));
    }
    ctx.set_span(&t, &p, 1, 1)?;
    for (at, count) in inserts.into_iter().rev() {
        for _ in 0..count {
            ctx.tx.insert_atom(at, &paragraph)?;
            ctx.tx.insert_atom(at, &cell)?;
        }
    }
    Ok(done(ctx.selection))
}
