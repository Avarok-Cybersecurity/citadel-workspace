//! A table to edit: a 2 x 3 table as block 0, the table a block holds, a position in one of
//! its cells, and its column widths read and set.

use super::{caret, check, editor, gap, paragraphs};
use cdoc_edit::{Command, EditError, Editor, ModelPath, Position};
use cdoc_model::{Block, Length, Table};

pub fn table(e: &Editor<'_>, block: usize) -> Table {
    match &e.model().sections[0].blocks[block] {
        Block::Table(t) => t.clone(),
        Block::Paragraph(_) => panic!("block {block} is a paragraph"),
    }
}

pub fn in_cell(e: &Editor<'_>, block: usize, row: usize, cell: usize) -> Position {
    let path = ModelPath {
        section: 0,
        block,
        cells: vec![(row, cell, 0)],
        offset: 0,
    };
    e.position_at_path(&path).unwrap()
}

/// A 2 × `cols` table as block 0, then a paragraph "after".
pub fn with_columns(cols: u32) -> Editor<'static> {
    let mut e = editor(&paragraphs(&["after"]), 1);
    let g = gap(&e, 0, 0);
    caret(&mut e, g);
    e.apply(Command::InsertTable { rows: 2, cols }).unwrap();
    check(&e);
    e
}

/// A 2 × 3 table as block 0, then a paragraph "after".
pub fn with_table() -> Editor<'static> {
    with_columns(3)
}

pub fn widths(e: &Editor<'_>) -> Vec<i32> {
    table(e, 0).column_widths.iter().map(|l| l.0).collect()
}

pub fn set_widths(e: &mut Editor<'_>, w: &[i32]) -> Result<Vec<u8>, EditError> {
    let at = in_cell(e, 0, 0, 0);
    let widths = w.iter().map(|&v| Length(v)).collect();
    e.apply(Command::SetColumnWidths { at, widths })
        .map(|a| a.update)
}
