//! What a closing note leaves, and how the next window takes it up.

use crate::act::Do;
use crate::menus;
use crate::note::Note;
use crate::note_stop::Left;
use crate::note_tests::{open, save, saved_as, saves, shown, typed};
use citadel_app_sdk_types::suspension::Kept;
use citadel_app_sdk_types::Bytes;

#[test]
fn a_saved_note_can_stop_and_an_unsaved_one_cannot() {
    let mut note = open("a\nb\nc");
    assert!(note.can_stop());
    note.changed();
    assert!(!note.can_stop(), "what was typed is not read yet");
    note.read(typed(2, "a\nB\nc"));
    assert!(!note.can_stop(), "the save is under way");
    assert_eq!(note.not_saved(), "1 line not saved");
    note.answered(Err("gone".into()));
    assert!(!note.can_stop());
    note.changed();
    note.read(typed(2, "a\nB\nc"));
    note.answered(saved_as("r2"));
    assert!(note.can_stop());
}

#[test]
fn what_is_over_the_limit_is_not_left_behind_unsaid() {
    let mut note = open("a");
    note.changed();
    note.read(None);
    assert!(!note.can_stop());
}

#[test]
fn lines_are_counted_as_a_person_would() {
    let (mut note, _) = Note::fresh(String::new());
    note.shown(shown(1, None));
    note.changed();
    note.read(typed(2, "one\ntwo\nthree"));
    assert_eq!(note.not_saved(), "3 lines not saved");
}

#[test]
fn what_is_left_reads_back() {
    let (fresh, _) = Note::fresh("Milk".into());
    let left = Left::read(&fresh.kept()).unwrap();
    assert_eq!((left.text.as_str(), &left.base), ("Milk", &None));
    let of_file = Left::read(&open("ab").kept()).unwrap();
    assert_eq!(of_file.base.as_deref(), Some("r1"));
    let later = Kept {
        version: 9,
        bytes: Bytes(b"x".to_vec()),
    };
    assert_eq!(Left::read(&later), None);
}

#[test]
fn a_resumed_note_of_a_file_saves_what_was_left() {
    let left = Left {
        text: "ab".into(),
        base: Some("r1".into()),
    };
    let (note, _) = Note::open("n.txt", b"a", saves("r1"));
    let mut note = note.with_left(left);
    assert!(!note.can_stop(), "what was left is not shown yet");
    let did = note.shown(shown(1, None));
    assert_eq!(did.last(), Some(&Do::Read));
    assert_eq!(note.read(typed(2, "ab")), save("r1", "ab"));
    let did = note.answered(saved_as("r2"));
    assert_eq!(did.last(), Some(&Do::Keep(note.kept())));
}

#[test]
fn a_resumed_note_of_a_file_that_changed_asks() {
    let left = Left {
        text: "mine".into(),
        base: Some("r0".into()),
    };
    let (note, _) = Note::open("n.txt", b"theirs", saves("r1"));
    let mut note = note.with_left(left);
    let did = note.shown(shown(1, None));
    assert!(matches!(&did[0], Do::Show(f) if f.text == "mine"));
    assert!(!note.can_stop());
}

#[test]
fn the_window_is_called_by_its_first_words_until_it_has_a_file() {
    let (fresh, _) = Note::fresh(String::new());
    assert_eq!(menus::of(&fresh).0.as_deref(), Some("Untitled"));
    let (fresh, _) = Note::fresh("\n# Ring the\troller people\nTwo".into());
    assert_eq!(
        menus::title(&fresh).as_deref(),
        Some("Ring the roller people")
    );
    assert_eq!(menus::of(&open("a")).0, None);
}

#[test]
fn a_new_note_cannot_stop_while_what_was_typed_is_not_read_yet() {
    let (mut note, _) = Note::fresh(String::new());
    note.shown(shown(1, None));
    assert!(note.can_stop(), "nothing was typed");
    note.changed();
    assert!(!note.can_stop());
    note.read(typed(2, "milk"));
    assert!(!note.can_stop() && note.kept().bytes.0 == b"milk");
}

#[test]
fn what_is_typed_before_the_field_is_answered_for_is_read_once_it_is() {
    let file = Note::open("a.txt", b"a", saves("r1"));
    for (mut note, _) in [Note::fresh(String::new()), file] {
        assert!(note.can_stop());
        assert!(note.changed().is_empty(), "the field is not shown yet");
        assert!(!note.can_stop());
        assert_eq!(note.shown(shown(1, None)).last(), Some(&Do::Read));
        note.read(typed(2, "milk"));
        assert!(!note.can_stop() && note.kept().bytes.0.starts_with(b"milk"));
    }
}
