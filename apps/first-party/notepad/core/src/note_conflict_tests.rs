//! One file in two windows: neither writes over the other without being asked.

use crate::act::Do;
use crate::note::Note;
use crate::note_elsewhere::{KEEP_MINE, TAKE_THEIRS};
use crate::note_tests::{mark_saved, open, save, saved_as, saves, shown, typed};
use citadel_app_sdk_types::calls::*;
use citadel_app_sdk_types::Bytes;

fn is_asked(done: &[Do]) -> bool {
    let Some(Do::Mark(TextState::Unsaved { actions, .. })) = done.last() else {
        return false;
    };
    let ids: Vec<&str> = actions.iter().map(|a| &a.id[..]).collect();
    ids == [KEEP_MINE, TAKE_THEIRS]
}

fn became(rev: &str, text: &str) -> Result<OpenedFileSaved, String> {
    let bytes = Bytes(text.as_bytes().to_vec());
    let rev = rev.into();
    Ok(OpenedFileSaved::Changed { rev, bytes })
}

/// Typed "mine" over `r1`, while the file became "theirs" at `r9`.
fn asked() -> Note {
    let mut note = open("a");
    note.changed();
    note.read(typed(2, "mine"));
    assert!(is_asked(&note.answered(became("r9", "theirs"))));
    note
}

#[test]
fn a_note_nobody_types_in_follows_the_other_window() {
    let mut note = open("a");
    let done = note.changed_elsewhere("r2".into(), b"b");
    let [Do::Show(show)] = &done[..] else {
        panic!("{done:?}")
    };
    assert_eq!((&show.text[..], show.only_at), ("b", Some(1)));
    assert_eq!(show.keep.as_ref().unwrap().base, "r2");
    assert_eq!(note.shown(shown(2, None)), [mark_saved(2, "r2")]);
    note.changed();
    assert_eq!(note.read(typed(3, "bc")), save("r2", "bc"));
}

#[test]
fn a_field_somebody_types_in_is_not_replaced_and_its_save_is_over_the_old_version() {
    let mut note = open("a");
    note.changed_elsewhere("r2".into(), b"b");
    assert_eq!(note.changed(), [], "after the field answered");
    assert_eq!(note.shown(None), [Do::Read]);
    assert_eq!(note.read(typed(3, "ax")), save("r1", "ax"));
}

#[test]
fn a_save_over_a_changed_file_asks_and_typing_on_does_not_save() {
    let mut note = asked();
    assert_eq!(note.changed(), []);
    assert_eq!(note.closing(), []);
}

#[test]
fn keeping_this_text_saves_it_over_what_the_file_became() {
    let mut note = asked();
    assert_eq!(
        note.pressed(KEEP_MINE),
        [Do::Mark(TextState::Saving), Do::Read]
    );
    assert_eq!(note.read(typed(4, "mine too")), save("r9", "mine too"));
}

#[test]
fn showing_the_other_text_writes_nothing() {
    let mut note = asked();
    let done = note.pressed(TAKE_THEIRS);
    assert!(
        matches!(&done[..], [Do::Mark(_), Do::Show(s)] if s.text == "theirs" && s.only_at.is_none()),
        "{done:?}"
    );
    assert_eq!(note.shown(shown(5, None)), [mark_saved(5, "r9")]);
}

#[test]
fn the_same_text_from_both_windows_is_saved() {
    let mut note = open("a");
    note.changed();
    note.read(typed(2, "same"));
    assert_eq!(note.answered(became("r9", "same")), [mark_saved(2, "r9")]);
}

#[test]
fn a_kept_text_typed_over_an_older_version_asks_and_stays_kept_as_that() {
    let (mut note, _) = Note::open("Notes.txt", b"theirs", saves("r9"));
    let back = note.shown(shown(1, Some(("r1", "mine"))));
    assert!(is_asked(&back), "{back:?}");
    let Do::Show(show) = &back[0] else {
        panic!("{back:?}")
    };
    // Kept as typed over r9, a second crash would save it over r9 unasked.
    assert_eq!(show.keep.as_ref().unwrap().base, "r1");
}

#[test]
fn a_file_that_changes_again_while_asked_asks_about_the_newest() {
    let mut note = asked();
    assert!(is_asked(&note.changed_elsewhere("r10".into(), b"newer")));
    note.pressed(KEEP_MINE);
    assert_eq!(note.read(typed(4, "mine")), save("r10", "mine"));
}

#[test]
fn the_answer_to_this_window_s_own_save_is_not_a_change_elsewhere() {
    let mut note = open("a");
    note.changed();
    note.read(typed(2, "ab"));
    note.answered(saved_as("r2"));
    assert_eq!(note.changed_elsewhere("r2".into(), b"ab"), []);
}
