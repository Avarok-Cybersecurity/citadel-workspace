//! A note in no file: typed, kept, named.

use crate::act::{Do, AGAIN};
use crate::note::Note;
use crate::note_tests::{mark_saved, save, saves, shown, typed};
use citadel_app_sdk_types::calls::{NewFileSaved, TextState};

fn new(said: &str) -> Do {
    Do::Mark(TextState::New { said: said.into() })
}

fn empty() -> Note {
    let (mut note, _) = Note::fresh(String::new());
    assert_eq!(note.shown(shown(1, None)), vec![new("New note")]);
    note
}

fn write(note: &mut Note, text: &str) -> Vec<Do> {
    assert_eq!(note.changed(), vec![Do::Read]);
    note.read(typed(2, text))
}

fn named(rev: &str) -> Result<NewFileSaved, String> {
    Ok(NewFileSaved::Saved {
        name: "Plan.txt".into(),
        saves: saves(rev).unwrap(),
    })
}

#[test]
fn it_opens_empty_and_can_be_written_in() {
    let (note, first) = Note::fresh(String::new());
    let [Do::Show(field)] = first.as_slice() else {
        panic!("{first:?}")
    };
    assert_eq!((field.text.as_str(), &field.read_only), ("", &None));
    assert!(field.keep.is_some() && note.can_stop());
}

#[test]
fn what_is_typed_is_kept_and_said_to_be_in_no_file() {
    let mut note = empty();
    let did = write(&mut note, "Milk\n");
    assert_eq!(did, vec![new("Not saved yet"), Do::Keep(note.kept())]);
    assert_eq!(note.kept().bytes.0, b"Milk\n");
}

#[test]
fn saving_asks_for_a_name_and_then_it_is_that_files_note() {
    let mut note = empty();
    write(&mut note, "\n# Plan for May\nMilk");
    assert_eq!(note.save(), vec![Do::Read]);
    let did = note.read(typed(2, "\n# Plan for May\nMilk"));
    let Some(Do::SaveNew { name, bytes }) = did.last() else {
        panic!("{did:?}")
    };
    assert_eq!((name.as_str(), bytes.len()), ("Plan for May", 20));
    assert!(note.save().is_empty(), "a name is being asked for");
    let did = note.named(named("r1"));
    assert_eq!(did, vec![mark_saved(2, "r1"), Do::Keep(note.kept())]);
    assert!(!note.is_fresh() && note.can_stop());
    assert_eq!(note.changed(), vec![Do::Read]);
    assert_eq!(note.read(typed(3, "x")), save("r1", "x"));
}

#[test]
fn what_is_typed_while_the_name_is_asked_is_saved_after_it() {
    let mut note = empty();
    note.save();
    note.read(typed(2, "a"));
    assert!(note.changed().is_empty());
    let did = note.named(named("r1"));
    assert_eq!(did.last(), Some(&Do::Read));
    assert_eq!(note.read(typed(3, "ab")), save("r1", "ab"));
}

#[test]
fn saying_no_or_failing_leaves_it_as_it_was() {
    let mut note = empty();
    note.save();
    note.read(typed(2, "a"));
    assert_eq!(
        note.named(Ok(NewFileSaved::Cancelled)),
        vec![new("Not saved yet")]
    );
    note.save();
    note.read(typed(2, "a"));
    let did = note.named(Err("No room.".into()));
    assert!(matches!(&did[..], [Do::Mark(TextState::Unsaved { why, .. })] if why == "No room."));
    assert!(!note.can_stop());
    assert_eq!(note.pressed(AGAIN), vec![Do::Read]);
}

#[test]
fn what_the_field_kept_is_newer_than_what_was_handed_over() {
    let (mut note, _) = Note::fresh("one".into());
    let did = note.shown(shown(1, Some(("", "one two"))));
    assert!(matches!(&did[0], Do::Show(f) if f.text == "one two"));
    assert_eq!(note.kept().bytes.0, b"one two");
}

#[test]
fn a_note_that_cannot_be_kept_says_so() {
    let mut note = empty();
    write(&mut note, "a");
    assert!(matches!(
        &note.not_kept()[..],
        [Do::Mark(TextState::Unsaved { .. })]
    ));
}
