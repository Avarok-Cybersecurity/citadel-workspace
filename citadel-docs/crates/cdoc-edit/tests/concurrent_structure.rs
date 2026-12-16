//! Shrunk cases of `collaboration.rs`'s `concurrent_editing_converges`, each a way two
//! replicas editing a table or undoing at once once ended apart or invalid. Each runs on the
//! kitchen sink (replica A when the first flag is set, delivering both ways when the last is):
//! the replicas converge, every update arrives with what it depends on, and both validate.

mod common;

use cdoc_model::{Block, InlineContent, Table};
use common::ops::converge;
use common::ops::Op::{Cmd, Select, Undo};

/// The body's tables, as (grid columns, cells per row, the text of each cell's blocks).
fn tables(doc: &cdoc_model::Document) -> Vec<(usize, Vec<Vec<String>>)> {
    let text = |blocks: &[Block]| -> String {
        blocks
            .iter()
            .filter_map(|b| match b {
                Block::Paragraph(p) => Some(p.inlines.iter().filter_map(|i| match &i.content {
                    InlineContent::Text(run) => Some(run.text.as_str()),
                    _ => None,
                })),
                Block::Table(_) => None,
            })
            .flatten()
            .collect()
    };
    let shape = |t: &Table| {
        let rows = t
            .rows
            .iter()
            .map(|r| r.cells.iter().map(|c| text(&c.blocks)).collect())
            .collect();
        (t.column_widths.len(), rows)
    };
    doc.sections
        .iter()
        .flat_map(|s| &s.blocks)
        .filter_map(|b| match b {
            Block::Table(t) => Some(shape(t)),
            Block::Paragraph(_) => None,
        })
        .collect()
}

/// B selects everything; A inserts a table and a link; B inserts an image; both sync; A types
/// in the table's first cell while B deletes that cell's column. A's text outlives its cell,
/// and once opened a cell of its own beside the one left: a row wider than its narrowed grid
/// ("a row spans more columns than the grid"). It joins the cell that is left.
#[test]
fn a_column_deleted_while_its_table_is_typed_in_leaves_a_valid_table() {
    let doc = converge(&[
        (false, Cmd(33, 0, 0), false),
        (true, Cmd(20, 11271, 1087), false),
        (true, Cmd(29, 0, 0), false),
        (false, Cmd(27, 0, 0), true),
        (true, Cmd(0, 0, 0), false),
        (false, Select(7115, 112), false),
        (false, Cmd(24, 0, 3802), false),
    ]);
    // The column stays deleted; A's text is in the one cell left, not in a cell of its own.
    assert_eq!(tables(&doc)[0], (1, vec![vec!["a".to_owned()]]));
}

/// B inserts a table; both sync; B deletes a column while A adds a row with a cell for every
/// column it saw. The new row is wider than the narrowed grid, from a well-formed sequence;
/// the grid widens to it.
#[test]
fn a_row_added_while_a_column_is_deleted_leaves_a_valid_table() {
    converge(&[
        (false, Select(55838, 0), false),
        (false, Cmd(20, 20260, 23041), true),
        (true, Select(19287, 0), false),
        (false, Cmd(24, 0, 0), false),
        (true, Cmd(21, 0, 0), false),
    ]);
}

/// B replaces text in a table row while A deletes the row; B then undoes its replacement. The
/// restored text lands where its row was, outside any paragraph: no structural atom moved, but
/// the outline must still be rebuilt, or the editor cannot place the repaired row it lays out.
#[test]
fn an_undo_restoring_text_into_a_deleted_row_is_placed() {
    converge(&[
        (false, Cmd(6, 0, 0), false),
        (false, Cmd(6, 0, 0), false),
        (true, Select(2027, 40465), false),
        (false, Cmd(32, 25094, 863), false),
        (true, Cmd(23, 0, 0), false),
        (false, Select(0, 0), true),
        (false, Undo, false),
    ]);
}

/// A inserts a footnote; B types in it; both sync; A's undo is refused part-way (the structure
/// is irregular). The steps before the refusal once stayed in A's replica but in no update, so
/// A's next keystroke reached B waiting on operations B never received.
#[test]
fn a_refused_undo_leaves_nothing_a_peer_never_receives() {
    converge(&[
        (true, Cmd(28, 0, 0), true),
        (false, Cmd(35, 43813, 0), false),
        (false, Cmd(0, 0, 0), true),
        (true, Undo, false),
        (true, Cmd(0, 0, 0), false),
    ]);
}
