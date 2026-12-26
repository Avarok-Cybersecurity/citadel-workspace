//! A peer's edits never move this replica's caret or selection off its own text: typing before
//! it, at it, a line break or paragraph split before or at it, and a deletion across it. Two
//! real replicas (no stand-in for the CRDT), each update delivered as the relay delivers it.

mod common;

use cdoc_crdt::Unit;
use cdoc_edit::{Command, DeleteUnit, Editor};
use cdoc_model::BreakKind;
use common::{caret, editor, gap, paragraphs, peer, select, text, type_chars, ROOM};

/// A ("mine", client 1) and B (client 2) over `texts`.
fn pair(texts: &[&str]) -> (Editor<'static>, Editor<'static>) {
    let a = editor(&paragraphs(texts), 1);
    let b = peer(&a, 2);
    (a, b)
}

/// Puts `e`'s caret `offset` units into body paragraph `block`.
fn caret_in(e: &mut Editor<'_>, block: usize, offset: usize) {
    let g = gap(e, block, offset);
    caret(e, g);
}

/// Runs `command` on B with its caret `offset` units into paragraph `block`, and delivers the
/// update to A.
fn remote(
    a: &mut Editor<'_>,
    b: &mut Editor<'_>,
    (block, offset): (usize, usize),
    command: Command,
) {
    caret_in(b, block, offset);
    let applied = b.apply(command).expect("the peer's command applies");
    a.apply_remote(&applied.update, ROOM).expect("applies");
}

/// The character just before A's caret.
fn before_caret(a: &Editor<'_>) -> Option<char> {
    let head = a.selection().head.index(a.doc()).expect("held");
    match a.doc().unit_at(head.checked_sub(1)?) {
        Some(Unit::Char(c)) => Some(c),
        _ => None,
    }
}

#[test]
fn remote_typing_before_the_caret_leaves_it_on_its_character() {
    let (mut a, mut b) = pair(&["hello world"]);
    caret_in(&mut a, 0, 5);
    remote(&mut a, &mut b, (0, 0), Command::InsertText("XYZ".into()));
    assert_eq!(before_caret(&a), Some('o'));
    type_chars(&mut a, "!");
    assert_eq!(text(&a, 0), "XYZhello! world");
}

#[test]
fn a_remote_insert_at_the_caret_does_not_carry_it_past_the_insert() {
    let (mut a, mut b) = pair(&["hello world"]);
    caret_in(&mut a, 0, 5);
    remote(&mut a, &mut b, (0, 5), Command::InsertText("BB".into()));
    assert_eq!(before_caret(&a), Some('o'));
    type_chars(&mut a, "!?");
    assert_eq!(
        text(&a, 0),
        "hello!?BB world",
        "the next keystrokes continue A's own text"
    );
}

#[test]
fn concurrent_typing_at_one_gap_keeps_each_side_contiguous() {
    let (mut a, mut b) = pair(&["hello"]);
    caret_in(&mut a, 0, 5);
    caret_in(&mut b, 0, 5);
    let (mut to_a, mut to_b) = (Vec::new(), Vec::new());
    for (x, y) in "abc".chars().zip("xyz".chars()) {
        to_b.push(
            a.apply(Command::InsertText(x.into()))
                .expect("types")
                .update,
        );
        to_a.push(
            b.apply(Command::InsertText(y.into()))
                .expect("types")
                .update,
        );
    }
    for u in to_a {
        a.apply_remote(&u, ROOM).expect("applies");
    }
    for u in to_b {
        b.apply_remote(&u, ROOM).expect("applies");
    }
    type_chars(&mut a, "d");
    let merged = text(&a, 0);
    assert!(merged.contains("abcd"), "A's text is contiguous: {merged}");
    assert!(merged.contains("xyz"), "B's text is contiguous: {merged}");
}

#[test]
fn a_remote_line_break_before_the_caret_moves_it_only_with_its_text() {
    let (mut a, mut b) = pair(&["hello world"]);
    caret_in(&mut a, 0, 5);
    remote(
        &mut a,
        &mut b,
        (0, 2),
        Command::InsertBreak(BreakKind::Line),
    );
    assert_eq!(before_caret(&a), Some('o'));
    type_chars(&mut a, "!");
    assert_eq!(text(&a, 0), "he\u{fffc}llo! world");
}

#[test]
fn a_remote_line_break_at_the_caret_leaves_it_before_the_break() {
    let (mut a, mut b) = pair(&["hello world"]);
    caret_in(&mut a, 0, 5);
    remote(
        &mut a,
        &mut b,
        (0, 5),
        Command::InsertBreak(BreakKind::Line),
    );
    assert_eq!(before_caret(&a), Some('o'));
    type_chars(&mut a, "!");
    assert_eq!(text(&a, 0), "hello!\u{fffc} world");
}

#[test]
fn a_remote_paragraph_split_before_the_caret_keeps_it_on_its_character() {
    let (mut a, mut b) = pair(&["hello world"]);
    caret_in(&mut a, 0, 5);
    remote(&mut a, &mut b, (0, 2), Command::SplitParagraph);
    assert_eq!(before_caret(&a), Some('o'));
    type_chars(&mut a, "!");
    assert_eq!(
        (text(&a, 0), text(&a, 1)),
        ("he".into(), "llo! world".into())
    );
}

#[test]
fn a_remote_paragraph_split_at_the_caret_leaves_it_at_the_end_of_its_paragraph() {
    let (mut a, mut b) = pair(&["hello world"]);
    caret_in(&mut a, 0, 5);
    remote(&mut a, &mut b, (0, 5), Command::SplitParagraph);
    assert_eq!(before_caret(&a), Some('o'));
    type_chars(&mut a, "!");
    assert_eq!(
        (text(&a, 0), text(&a, 1)),
        ("hello!".into(), " world".into())
    );
}

#[test]
fn a_remote_delete_across_the_caret_collapses_it_to_the_deletion_point() {
    let (mut a, mut b) = pair(&["hello world"]);
    caret_in(&mut a, 0, 5);
    let (s, t) = (gap(&b, 0, 3), gap(&b, 0, 8));
    select(&mut b, s, t);
    let applied = b
        .apply(Command::DeleteBackward(DeleteUnit::Char))
        .expect("deletes");
    a.apply_remote(&applied.update, ROOM).expect("applies");
    assert_eq!(
        a.selection().head.index(a.doc()).expect("held"),
        gap(&a, 0, 3)
    );
    type_chars(&mut a, "!");
    assert_eq!(text(&a, 0), "hel!rld");
}

/// The text between A's selection's ends.
fn selected(a: &Editor<'_>) -> String {
    a.selection()
        .range(a.doc())
        .expect("a range")
        .filter_map(|i| match a.doc().unit_at(i) {
            Some(Unit::Char(c)) => Some(c),
            _ => None,
        })
        .collect()
}

#[test]
fn a_selection_keeps_exactly_its_text_when_a_peer_types_at_either_end() {
    for backward in [false, true] {
        let (mut a, mut b) = pair(&["hello world"]);
        let (s, t) = (gap(&a, 0, 6), gap(&a, 0, 11));
        let (from, to) = if backward { (t, s) } else { (s, t) };
        select(&mut a, from, to);
        remote(&mut a, &mut b, (0, 6), Command::InsertText("<".into()));
        remote(&mut a, &mut b, (0, 12), Command::InsertText(">".into()));
        remote(&mut a, &mut b, (0, 2), Command::SplitParagraph);
        assert_eq!(selected(&a), "world", "backward: {backward}");
        let typed = a.apply(Command::InsertText("W".into())).expect("replaces");
        b.apply_remote(&typed.update, ROOM).expect("applies");
        assert_eq!(text(&a, 1), "llo <W>", "backward: {backward}");
        assert_eq!(a.model(), b.model());
    }
}
