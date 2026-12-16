//! Two people resizing one table at once. Each column's width is a register of its own, keyed
//! by the column: resizes of different columns both survive, resizes of one column converge on
//! the greatest client's, and a resize racing a column insert or delete leaves exactly the
//! columns the rows have. A row's height is one property write.

mod common;

use cdoc_edit::{Command, Editor, Selection};
use cdoc_model::{Length, RowHeight};
use common::ops::deliver;
use common::tables::{in_cell, set_widths, table, widths, with_table};
use common::{check, peer};

/// Two replicas of one table, synced.
fn pair() -> (Editor<'static>, Editor<'static>) {
    let a = with_table();
    let b = peer(&a, 2);
    (a, b)
}

fn exchange(a: &mut Editor<'_>, b: &mut Editor<'_>, from_a: Vec<u8>, from_b: Vec<u8>) {
    deliver(b, &mut vec![from_a]);
    deliver(a, &mut vec![from_b]);
    assert_eq!(a.model(), b.model(), "the replicas converge");
    check(a);
    check(b);
}

#[test]
fn two_people_resizing_the_same_column_at_once_converge_on_the_greater_clients_width() {
    let (mut a, mut b) = pair();
    let rest = &widths(&a)[1..];
    let ua = set_widths(&mut a, &[[5000].as_slice(), rest].concat()).unwrap();
    let ub = set_widths(&mut b, &[[9000].as_slice(), rest].concat()).unwrap();
    exchange(&mut a, &mut b, ua, ub);
    assert_eq!(
        widths(&a),
        [[9000].as_slice(), rest].concat(),
        "client 2 wins"
    );
}

#[test]
fn two_people_resizing_different_columns_at_once_both_keep_their_change() {
    let (mut a, mut b) = pair();
    let before = widths(&a);
    let ua = set_widths(&mut a, &[6000, before[1], before[2]]).unwrap();
    let ub = set_widths(&mut b, &[before[0], before[1], 7000]).unwrap();
    exchange(&mut a, &mut b, ua, ub);
    assert_eq!(widths(&a), [6000, before[1], 7000]);
}

#[test]
fn a_resize_and_a_column_change_made_at_once_converge_to_a_valid_table() {
    for insert in [true, false] {
        let (mut a, mut b) = pair();
        let ua = set_widths(&mut a, &[5000, 4000, 4000]).unwrap();
        b.apply(Command::SetSelection(Selection::caret(in_cell(
            &b, 0, 0, 1,
        ))))
        .unwrap();
        let change = if insert {
            Command::InsertColumnRight
        } else {
            Command::DeleteColumn
        };
        let ub = b.apply(change).unwrap().update;
        exchange(&mut a, &mut b, ua, ub);
        let t = table(&a, 0);
        let spans: Vec<u32> = t
            .rows
            .iter()
            .map(|r| r.cells.iter().map(|c| c.properties.col_span).sum())
            .collect();
        let n = if insert { 4 } else { 2 };
        assert!(
            spans.iter().all(|&s| s as usize == n) && t.column_widths.len() == n,
            "insert {insert}: {spans:?} in {:?}",
            t.column_widths
        );
        let ends = (t.column_widths[0].0, t.column_widths[n - 1].0);
        assert_eq!(ends, (5000, 4000), "insert {insert}: the resize survives");
    }
}

#[test]
fn a_resize_reaches_a_peer_and_a_row_height_too() {
    let (mut a, mut b) = pair();
    let ua = set_widths(&mut a, &[3000, 3000, 7000]).unwrap();
    let at = in_cell(&b, 0, 0, 0);
    let height = Some(RowHeight::AtLeast {
        height: Length(3600),
    });
    let ub = b
        .apply(Command::SetRowHeight { at, row: 0, height })
        .unwrap()
        .update;
    exchange(&mut a, &mut b, ua, ub);
    assert_eq!(widths(&b), [3000, 3000, 7000]);
    assert_eq!(table(&a, 0).rows[0].height, height);
}

#[test]
fn undoing_a_resize_puts_back_only_its_own_column() {
    let (mut a, mut b) = pair();
    let before = widths(&a);
    let ua = set_widths(&mut a, &[6000, before[1], before[2]]).unwrap();
    let ub = set_widths(&mut b, &[before[0], before[1], 7000]).unwrap();
    exchange(&mut a, &mut b, ua, ub);
    let undo = a.undo().unwrap().expect("a step to undo").update;
    deliver(&mut b, &mut vec![undo]);
    assert_eq!(a.model(), b.model());
    assert_eq!(widths(&a), [before[0], before[1], 7000], "b's resize stays");
}

#[test]
fn undoing_a_column_delete_brings_it_back_beside_a_peers_resize() {
    let (mut a, mut b) = pair();
    let before = widths(&a);
    a.apply(Command::SetSelection(Selection::caret(in_cell(
        &a, 0, 0, 1,
    ))))
    .unwrap();
    let ua = a.apply(Command::DeleteColumn).unwrap().update;
    let ub = set_widths(&mut b, &[before[0], before[1], 7000]).unwrap();
    exchange(&mut a, &mut b, ua, ub);
    let undo = a.undo().unwrap().expect("a step to undo").update;
    deliver(&mut b, &mut vec![undo]);
    assert_eq!(a.model(), b.model());
    assert_eq!(widths(&a), [before[0], before[1], 7000]);
}
