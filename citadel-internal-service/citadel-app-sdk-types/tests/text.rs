//! `ui.text` and `files.opened`: a text field the page draws, and the one file a member opened
//! saved back. Both are additive over minor 3.

use citadel_app_sdk_types::abi::{ABI_MINOR, ABI_MINOR_LOOK, ABI_MINOR_TEXT};
use citadel_app_sdk_types::calls::*;
use citadel_app_sdk_types::{decode, encode, AppEvent, Bytes, Capability, Group, HostOp, OPS};
use serde::Serialize;

#[test]
fn the_text_field_is_abi_minor_4() {
    assert_eq!(ABI_MINOR_TEXT, ABI_MINOR_LOOK + 1);
    const { assert!(ABI_MINOR >= ABI_MINOR_TEXT) };
}

#[test]
fn the_text_ops_are_group_22_and_need_ui_text_alone() {
    assert_eq!(Group::Text.index(), 22);
    let ops: Vec<(i32, &str)> = OPS
        .iter()
        .filter(|o| o.group == Group::Text)
        .map(|o| {
            assert_eq!(o.granted_by, Some(Capability::UiText.alone()), "{}", o.name);
            (o.op, o.name)
        })
        .collect();
    assert_eq!(
        ops,
        [
            (1, "TextShow"),
            (2, "TextRead"),
            (3, "TextMark"),
            (4, "TextHide")
        ]
    );
}

#[test]
fn saving_an_opened_file_needs_neither_the_right_to_read_nor_to_write_files() {
    let save = OpenedFileSave {
        file: 1,
        base: "r1".into(),
        bytes: Bytes(b"a".to_vec()),
    };
    assert_eq!(save.granted_by(), [Capability::FilesOpened]);
    assert_eq!(Capability::FilesOpened.name(), "files.opened");
    let group = OPS.iter().filter(|o| o.group == Group::Files);
    let others = group.filter(|o| !["OpenedFileSave", "NewFileSave"].contains(&o.name));
    for op in others {
        assert!(
            !op.granted_by.unwrap().contains(&Capability::FilesOpened),
            "{}",
            op.name
        );
    }
}

/// `AppEvent::OpenFile` as it was before minor 4.
#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
enum EventBefore {
    OpenFile {
        name: String,
        mime: String,
        bytes: Bytes,
    },
}

#[test]
fn a_file_from_a_host_before_minor_4_opens_and_cannot_be_saved() {
    let before = encode(&EventBefore::OpenFile {
        name: "a.txt".into(),
        mime: String::new(),
        bytes: Bytes(vec![1]),
    });
    let now: AppEvent = decode(&before).unwrap();
    assert_eq!(
        now,
        AppEvent::OpenFile {
            name: "a.txt".into(),
            mime: String::new(),
            bytes: Bytes(vec![1]),
            saves: None,
        }
    );
    assert_eq!(
        encode(&now),
        before,
        "nothing is sent for what is not there"
    );
}

#[test]
fn what_the_person_types_and_what_became_of_it_cross_the_boundary() {
    let changed = AppEvent::Text(TextEvent::Changed { revision: 7 });
    assert_eq!(decode::<AppEvent>(&encode(&changed)).unwrap(), changed);
    for state in [
        TextState::Saved {
            revision: 7,
            base: "r2".into(),
        },
        TextState::Saving,
        TextState::Unsaved {
            why: "The server did not answer.".into(),
            actions: vec![DialogAction {
                id: "again".into(),
                label: "Try again".into(),
            }],
        },
    ] {
        let mark = TextMark { state };
        assert_eq!(decode::<TextMark>(&encode(&mark)).unwrap(), mark);
    }
    for saved in [
        OpenedFileSaved::Saved { rev: "r2".into() },
        OpenedFileSaved::Changed {
            rev: "r3".into(),
            bytes: Bytes(vec![2]),
        },
    ] {
        assert_eq!(decode::<OpenedFileSaved>(&encode(&saved)).unwrap(), saved);
    }
}
