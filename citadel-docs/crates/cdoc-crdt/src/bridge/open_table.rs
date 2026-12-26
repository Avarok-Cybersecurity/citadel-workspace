//! A table being folded (`build.rs`): its rows and cells so far, and the blocks that arrived in
//! its last row before any cell did.
//!
//! Those blocks are what was typed into a cell that a concurrent edit deleted (one person
//! deletes a column while another types in it: the deleted cell's start is gone, the new text
//! stays). They join the row's next cell, so the row keeps the cells it has and the grid it
//! was given. Only when the row gets no cell at all do they open a plain cell of their own,
//! as a block in a row with no cell always did. Opening a cell for them whenever they arrived
//! added a cell to a row whose grid had already lost that column: converged, but a row wider
//! than its grid, which is no valid table.
//!
//! A row can still come out wider than its grid from a well-formed sequence: one person
//! deletes a column while another adds a row (the new row has a cell for the deleted column)
//! or splits a cell. Those cells are where the editor's outline says they are, so they stay,
//! and the grid is widened to the widest row instead, each added column as wide as the last
//! one. Nothing typed is lost, and every replica folds the same sequence into the same table.

use cdoc_model::{Block, CellProperties, Table, TableCell, TableRow};

pub(super) struct OpenTable {
    table: Table,
    /// Blocks in the last row before its first cell.
    loose: Vec<Block>,
}

const fn plain_row() -> TableRow {
    TableRow {
        height: None,
        cant_split: false,
        cells: Vec::new(),
    }
}

fn plain_cell(blocks: Vec<Block>) -> TableCell {
    TableCell {
        properties: CellProperties::single(),
        header: false,
        blocks,
    }
}

impl OpenTable {
    pub(super) const fn new(table: Table) -> Self {
        Self {
            table,
            loose: Vec::new(),
        }
    }

    /// A block inside the table: into the open cell, or held for the row's next cell.
    pub(super) fn push_block(&mut self, block: Block) {
        if self.table.rows.is_empty() {
            self.table.rows.push(plain_row());
        }
        let row = self.table.rows.last_mut().expect("a row exists");
        match row.cells.last_mut() {
            Some(cell) => cell.blocks.push(block),
            None => self.loose.push(block),
        }
    }

    pub(super) fn row(&mut self, row: TableRow) {
        self.settle();
        self.table.rows.push(row);
    }

    /// A cell start: it takes the blocks its row held for it, ahead of its own.
    pub(super) fn cell(&mut self, mut cell: TableCell) {
        if self.table.rows.is_empty() {
            self.table.rows.push(plain_row());
        }
        cell.blocks.splice(0..0, self.loose.drain(..));
        let row = self.table.rows.last_mut().expect("a row exists");
        row.cells.push(cell);
    }

    pub(super) fn finish(mut self) -> Table {
        self.settle();
        let widest = self.table.rows.iter().map(span).max().unwrap_or(0);
        if let Some(&last) = self.table.column_widths.last() {
            while (self.table.column_widths.len() as u64) < widest {
                self.table.column_widths.push(last);
            }
        }
        self.table
    }

    /// Held blocks whose row ends with no cell for them get a plain cell of their own.
    fn settle(&mut self) {
        if self.loose.is_empty() {
            return;
        }
        let blocks = std::mem::take(&mut self.loose);
        let row = self
            .table
            .rows
            .last_mut()
            .expect("held blocks are in a row");
        row.cells.push(plain_cell(blocks));
    }
}

/// The grid columns `row` spans.
fn span(row: &TableRow) -> u64 {
    row.cells
        .iter()
        .map(|c| u64::from(c.properties.col_span))
        .sum()
}
