//! Opening, typing and saving in one window.

use crate::act::{Do, AGAIN};
use crate::note::Note;
use crate::text_file::NOT_TEXT;
use crate::MAX_FILE_BYTES;
use citadel_app_sdk_types::calls::*;

pub(crate) fn saves(rev: &str) -> Option<OpenedFileSaves> {
    Some(OpenedFileSaves {
        file: 3,
        name: "n".into(),
        rev: rev.into(),
    })
}

pub(crate) fn shown(revision: u32, draft: Option<(&str, &str)>) -> Option<TextShown> {
    let draft = draft.map(|(base, text)| TextDraft {
        base: base.into(),
        text: text.into(),
    });
    Some(TextShown { revision, draft })
}

pub(crate) fn typed(revision: u32, text: &str) -> Option<TextValue> {
    let text = text.into();
    Some(TextValue { revision, text })
}

pub(crate) fn saved_as(rev: &str) -> Result<OpenedFileSaved, String> {
    Ok(OpenedFileSaved::Saved { rev: rev.into() })
}

pub(crate) fn save(base: &str, text: &str) -> Vec<Do> {
    let bytes = text.as_bytes().to_vec();
    let save = Do::Save {
        file: 3,
        base: base.into(),
        bytes,
    };
    vec![Do::Mark(TextState::Saving), save]
}

pub(crate) fn mark_saved(revision: u32, base: &str) -> Do {
    let base = base.into();
    Do::Mark(TextState::Saved { revision, base })
}

/// A note open at version `r1` holding `text`, at the field's revision 1.
pub(crate) fn open(text: &str) -> Note {
    let (mut note, first) = Note::open("Notes.txt", text.as_bytes(), saves("r1"));
    assert!(matches!(&first[..], [Do::Show(s)] if s.text == text && s.read_only.is_none()));
    assert_eq!(note.shown(shown(1, None)), []);
    note
}

#[test]
fn a_file_is_shown_under_its_name_and_kept_under_the_page_s() {
    let (_, first) = Note::open("Notes.txt", b"a", saves("r1"));
    let [Do::Show(show)] = &first[..] else {
        panic!("{first:?}")
    };
    assert_eq!(show.label, "Text of Notes.txt");
    assert_eq!(show.max_bytes, MAX_FILE_BYTES);
    let keep = show.keep.as_ref().expect("kept");
    assert_eq!((&keep.name[..], &keep.base[..]), ("n", "r1"));
}

#[test]
fn what_is_typed_is_saved_over_the_version_it_was_typed_over() {
    let mut note = open("a");
    assert_eq!(note.changed(), [Do::Read]);
    assert_eq!(note.read(typed(2, "ab")), save("r1", "ab"));
    assert_eq!(note.answered(saved_as("r2")), [mark_saved(2, "r2")]);
    assert_eq!(note.changed(), [Do::Read]);
    assert_eq!(note.read(typed(3, "abc")), save("r2", "abc"));
}

#[test]
fn typing_during_a_save_is_saved_after_it_and_never_beside_it() {
    let mut note = open("a");
    note.changed();
    note.read(typed(2, "ab"));
    assert_eq!(note.changed(), []);
    assert_eq!(note.changed(), []);
    let then = note.answered(saved_as("r2"));
    assert_eq!(then, [mark_saved(2, "r2"), Do::Read]);
}

#[test]
fn typing_that_came_back_to_what_is_saved_writes_nothing() {
    let mut note = open("a");
    note.changed();
    assert_eq!(note.read(typed(3, "a")), [mark_saved(3, "r1")]);
}

#[test]
fn a_save_that_failed_says_why_and_is_made_again_when_asked_or_typed_on() {
    for typed_on in [false, true] {
        let mut note = open("a");
        note.changed();
        note.read(typed(2, "ab"));
        let failed = note.answered(Err("The server did not answer.".into()));
        let [Do::Mark(TextState::Unsaved { why, actions })] = &failed[..] else {
            panic!("{failed:?}")
        };
        assert_eq!(why, "The server did not answer.");
        assert_eq!(actions[0].id, AGAIN);
        let again = if typed_on {
            note.changed()
        } else {
            note.pressed(AGAIN)
        };
        assert_eq!(again, [Do::Read]);
        assert_eq!(note.read(typed(2, "ab")), save("r1", "ab"));
    }
}

#[test]
fn closing_saves_what_was_typed_and_not_read_yet() {
    let mut note = open("a");
    assert_eq!(note.closing(), [Do::Read]);
    assert_eq!(note.read(typed(2, "ab")), save("r1", "ab"));
    assert_eq!(note.closing(), [], "the save under way comes first");
    assert_eq!(note.answered(saved_as("r2")).last(), Some(&Do::Read));
}

#[test]
fn a_text_a_page_that_ended_had_not_saved_comes_back_and_is_saved() {
    let (mut note, _) = Note::open("Notes.txt", b"a", saves("r1"));
    let back = note.shown(shown(1, Some(("r1", "a and more"))));
    let [Do::Show(show), Do::Mark(TextState::Saving), Do::Read] = &back[..] else {
        panic!("{back:?}")
    };
    assert_eq!(show.text, "a and more");
    assert_eq!(note.shown(shown(2, Some(("r1", "a and more")))), []);
    assert_eq!(note.read(typed(2, "a and more")), save("r1", "a and more"));
}

#[test]
fn a_kept_text_that_was_saved_after_all_is_let_go() {
    let (mut note, _) = Note::open("Notes.txt", b"ab", saves("r2"));
    let back = note.shown(shown(1, Some(("r1", "ab"))));
    assert_eq!(back, [mark_saved(1, "r2")]);
}

#[test]
fn a_file_that_cannot_be_saved_back_says_so_and_never_is() {
    for (bytes, saves, why) in [
        (&b"a"[..], None, "Save a copy to your files to write in it."),
        (&b"a\x00"[..], saves("r1"), NOT_TEXT),
    ] {
        let (mut note, first) = Note::open("Notes.txt", bytes, saves);
        let [Do::Show(show)] = &first[..] else {
            panic!("{first:?}")
        };
        assert_eq!(show.read_only.as_deref(), Some(why));
        assert_eq!(show.keep, None);
        assert_eq!(note.shown(shown(1, None)), []);
        assert_eq!(note.closing(), []);
    }
}

#[test]
fn a_text_over_the_limit_is_never_cut_and_never_written() {
    let mut note = open("a");
    note.changed();
    assert_eq!(note.read(None), [], "the page says it is too long");
    let (mut note, _) = Note::open("dos.txt", b"a\r\nb\r\n", saves("r1"));
    note.shown(shown(1, None));
    note.changed();
    // It fits the field, and not the file: every line end is two bytes there.
    let lines = "\n".repeat(MAX_FILE_BYTES as usize * 3 / 4);
    let said = note.read(typed(2, &lines));
    assert!(
        matches!(&said[..], [Do::Mark(TextState::Unsaved { .. })]),
        "{} things",
        said.len()
    );
}
