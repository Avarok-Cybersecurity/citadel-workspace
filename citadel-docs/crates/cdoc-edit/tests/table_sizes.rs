//! Resizing tables and splitting cells: column widths and row heights are single property
//! writes that converge between peers, the table is the one named (not the caret's), sizes
//! below the minimum are refused, and a split undoes a merge.

mod common;

use cdoc_edit::{Command, EditError, Selection, MIN_COLUMN_WIDTH};
use cdoc_model::{Block, Length, RowHeight};
use common::tables::{in_cell, set_widths, table, widths, with_table};
use common::{caret, check, gap, peer};

#[test]
fn column_widths_are_set_without_moving_the_caret() {
    let mut e = with_table();
    let g = gap(&e, 1, 2);
    caret(&mut e, g);
    let before = e.selection();
    set_widths(&mut e, &[2000, 9000, 3000]).unwrap();
    check(&e);
    assert_eq!(widths(&e), [2000, 9000, 3000]);
    assert_eq!(e.selection(), before, "the caret stays outside the table");
    e.undo().unwrap();
    assert_ne!(widths(&e), [2000, 9000, 3000], "one undo step");
}

#[test]
fn a_width_for_each_column_at_least_the_minimum_is_required() {
    let mut e = with_table();
    let before = widths(&e);
    let narrow = MIN_COLUMN_WIDTH.0 - 1;
    for bad in [
        &[2000, 3000][..],
        &[2000, 3000, 4000, 5000],
        &[narrow, 3000, 3000],
    ] {
        assert!(
            matches!(set_widths(&mut e, bad), Err(EditError::InvalidArgument(_))),
            "{bad:?}"
        );
    }
    assert_eq!(widths(&e), before, "nothing changed");
    set_widths(&mut e, &[MIN_COLUMN_WIDTH.0; 3]).unwrap();
}

#[test]
fn a_row_height_is_a_rule_on_that_row_only() {
    let mut e = with_table();
    let at = in_cell(&e, 0, 1, 2);
    let exact = Some(RowHeight::Exact {
        height: Length(2400),
    });
    e.apply(Command::SetRowHeight {
        at,
        row: 1,
        height: exact,
    })
    .unwrap();
    check(&e);
    let t = table(&e, 0);
    assert_eq!((t.rows[0].height, t.rows[1].height), (None, exact));
    let low = Some(RowHeight::AtLeast {
        height: Length(899),
    });
    let refused = e.apply(Command::SetRowHeight {
        at,
        row: 1,
        height: low,
    });
    assert!(matches!(refused, Err(EditError::InvalidArgument(_))));
    let missing = e.apply(Command::SetRowHeight {
        at,
        row: 2,
        height: None,
    });
    assert!(matches!(missing, Err(EditError::InvalidArgument(_))));
    e.apply(Command::SetRowHeight {
        at,
        row: 1,
        height: None,
    })
    .unwrap();
    assert_eq!(
        table(&e, 0).rows[1].height,
        None,
        "back to fitting the content"
    );
}

#[test]
fn splitting_a_merged_cell_gives_each_slot_a_cell_and_undo_merges_again() {
    let mut e = with_table();
    common::type_chars(&mut e, "kept");
    let s = Selection {
        anchor: in_cell(&e, 0, 0, 0),
        head: in_cell(&e, 0, 1, 1),
    };
    e.apply(Command::SetSelection(s)).unwrap();
    e.apply(Command::MergeCells).unwrap();
    let merged = table(&e, 0);
    assert_eq!(merged.rows[0].cells[0].properties.col_span, 2);
    let refused = {
        let p = in_cell(&e, 0, 0, 1);
        let mut other = peer(&e, 3);
        other
            .apply(Command::SetSelection(Selection::caret(p)))
            .unwrap();
        other.apply(Command::SplitCell)
    };
    assert!(
        matches!(refused, Err(EditError::NotApplicable(_))),
        "a single cell"
    );
    e.apply(Command::SetSelection(Selection::caret(in_cell(
        &e, 0, 0, 0,
    ))))
    .unwrap();
    e.apply(Command::SplitCell).unwrap();
    check(&e);
    let t = table(&e, 0);
    assert_eq!(
        t.rows.iter().map(|r| r.cells.len()).collect::<Vec<_>>(),
        [3, 3]
    );
    let spans = t
        .rows
        .iter()
        .flat_map(|r| &r.cells)
        .map(|c| (c.properties.col_span, c.properties.row_span));
    assert!(spans.into_iter().all(|s| s == (1, 1)));
    assert_eq!(
        cell_text(&t.rows[0].cells[0].blocks),
        "kept",
        "content stays top left"
    );
    e.undo().unwrap();
    assert_eq!(table(&e, 0), merged);
}

fn cell_text(blocks: &[Block]) -> String {
    blocks
        .iter()
        .flat_map(Block::paragraphs)
        .flat_map(|p| &p.inlines)
        .filter_map(|i| match &i.content {
            cdoc_model::InlineContent::Text(r) => Some(r.text.as_str()),
            _ => None,
        })
        .collect()
}
