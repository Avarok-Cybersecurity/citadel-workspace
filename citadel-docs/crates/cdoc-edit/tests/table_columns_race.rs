//! A resize racing the deletion of a column, on random tables: the deleted column's width is
//! dropped when the table is read, the same on both replicas, so the grid has exactly the
//! columns its rows have and every column kept has the width it was given.

mod common;

use cdoc_edit::{Command, Editor, Selection};
use common::ops::deliver;
use common::tables::{in_cell, set_widths, table, widths, with_columns};
use common::{check, peer};
use proptest::prelude::*;

fn delete_column(e: &mut Editor<'_>, column: usize) -> Vec<u8> {
    let at = in_cell(e, 0, 0, column);
    e.apply(Command::SetSelection(Selection::caret(at)))
        .unwrap();
    e.apply(Command::DeleteColumn).unwrap().update
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    #[test]
    fn a_resize_racing_a_column_delete_leaves_no_extra_column(
        cols in 2u32..6,
        deleted in 0usize..6,
        sizes in prop::collection::vec(1800i32..20_000, 6),
        deleter_is_first in any::<bool>(),
    ) {
        let n = cols as usize;
        let deleted = deleted % n;
        let a = with_columns(cols);
        let b = peer(&a, 2);
        let (mut resizer, mut deleter) = if deleter_is_first { (b, a) } else { (a, b) };
        let given = &sizes[..n];
        let resize = set_widths(&mut resizer, given).unwrap();
        let delete = delete_column(&mut deleter, deleted);
        deliver(&mut deleter, &mut vec![resize]);
        deliver(&mut resizer, &mut vec![delete]);
        prop_assert_eq!(resizer.model(), deleter.model());
        check(&resizer);
        check(&deleter);
        let t = table(&resizer, 0);
        for row in &t.rows {
            let span: u32 = row.cells.iter().map(|c| c.properties.col_span).sum();
            prop_assert_eq!(span as usize, n - 1);
        }
        let mut kept = given.to_vec();
        kept.remove(deleted);
        prop_assert_eq!(widths(&resizer), kept);
    }
}
