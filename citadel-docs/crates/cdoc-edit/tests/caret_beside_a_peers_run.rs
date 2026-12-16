//! A caret standing at the end of a peer's text while the peer types there. The peer's new
//! characters continue the peer's own run, so the caret moves along to the run's end and this
//! replica's typing lands after it: never inside the peer's text, and never ahead of it, where
//! every line the peer then breaks would carry the peer's text (and caret) down with this
//! replica's. A break the peer types is not skipped: this caret stays on its line. Two real
//! replicas, each update delivered as the relay delivers it.

mod common;

use cdoc_edit::{Command, Editor};
use cdoc_model::BreakKind;
use common::{caret, editor, gap, paragraphs, peer, text, type_chars, ROOM};

/// A (client 1) wrote "hello"; B (client 2) holds the same document.
fn pair() -> (Editor<'static>, Editor<'static>) {
    let a = editor(&paragraphs(&["hello"]), 1);
    let b = peer(&a, 2);
    (a, b)
}

fn caret_at_end(e: &mut Editor<'_>) {
    let g = gap(e, 0, 5);
    caret(e, g);
}

/// Types `text` on `from` and delivers each keystroke to `to`.
fn typed(from: &mut Editor<'_>, to: &mut Editor<'_>, command: Command) {
    let applied = from.apply(command).expect("applies");
    to.apply_remote(&applied.update, ROOM).expect("applies");
}

#[test]
fn a_caret_at_the_end_of_a_peers_run_follows_the_peer_typing_there() {
    let (mut a, mut b) = pair();
    caret_at_end(&mut a);
    caret_at_end(&mut b);
    for c in ["a", "b", "c"] {
        typed(&mut a, &mut b, Command::InsertText(c.into()));
    }
    typed(&mut b, &mut a, Command::InsertText("Z".into()));
    typed(&mut a, &mut b, Command::InsertText("d".into()));
    assert_eq!(
        text(&a, 0),
        "helloabcdZ",
        "A's run stays whole, B's text after it"
    );
    typed(&mut b, &mut a, Command::InsertBreak(BreakKind::Line));
    type_chars(&mut a, "e");
    assert_eq!(
        text(&a, 0),
        "helloabcdeZ\u{fffc}",
        "B's break never carries A down"
    );
}

#[test]
fn a_caret_beside_a_peers_run_stays_on_its_line_when_the_peer_breaks_it() {
    for command in [
        Command::InsertBreak(BreakKind::Line),
        Command::SplitParagraph,
    ] {
        let (mut a, mut b) = pair();
        caret_at_end(&mut a);
        caret_at_end(&mut b);
        typed(&mut a, &mut b, command.clone());
        typed(&mut a, &mut b, Command::InsertText("xy".into()));
        type_chars(&mut b, "Q");
        assert!(
            text(&b, 0).starts_with("helloQ"),
            "B stays on its line: {:?}",
            text(&b, 0)
        );
        assert!(
            text(&b, 0).ends_with("xy") || text(&b, 1) == "xy",
            "A's text after its break"
        );
    }
}

#[test]
fn a_caret_after_its_own_text_is_not_carried_by_a_peers_insert_there() {
    let (mut a, mut b) = pair();
    caret_at_end(&mut a);
    typed(&mut a, &mut b, Command::InsertText("!?".into()));
    let g = gap(&b, 0, 7);
    caret(&mut b, g);
    typed(&mut b, &mut a, Command::InsertText("bb".into()));
    type_chars(&mut a, "#");
    assert!(text(&a, 0).starts_with("hello!?#"), "{:?}", text(&a, 0));
}

#[test]
fn a_caret_inside_a_peers_word_is_not_moved_along_it() {
    let (mut a, mut b) = pair();
    let g = gap(&b, 0, 2);
    caret(&mut b, g);
    caret_at_end(&mut a);
    typed(&mut a, &mut b, Command::InsertText("x".into()));
    type_chars(&mut b, "Q");
    assert_eq!(text(&b, 0), "heQllox");
}
