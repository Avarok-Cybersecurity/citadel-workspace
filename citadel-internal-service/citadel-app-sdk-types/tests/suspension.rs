//! Menus, a new file's first save, and suspension. Additive over minor 5.

use citadel_app_sdk_types::abi::{self, InitResult, ABI_MINOR, ABI_MINOR_SUSPENSION};
use citadel_app_sdk_types::calls::{
    Menu, MenuItemRow, MenuRow, NewFileSave, NewFileSaved, OpenedFileSaves, SetMenus,
};
use citadel_app_sdk_types::suspension::KeepState;
use citadel_app_sdk_types::{
    decode, encode, AppContext, AppEvent, Bytes, Capability, CloseReason, HostOp, Kept,
    StartedFrom, StopAnswer, Suspension,
};
use serde::de::DeserializeOwned;
use serde::Serialize;
use std::fmt::Debug;

fn same<T: Serialize + DeserializeOwned + PartialEq + Debug>(value: T) {
    assert_eq!(decode::<T>(&encode(&value)).unwrap(), value);
}

fn kept() -> Kept {
    Kept {
        version: 3,
        bytes: Bytes(vec![0, 255]),
    }
}

#[test]
fn it_is_abi_minor_6_and_every_app_may_call_it() {
    assert_eq!(ABI_MINOR_SUSPENSION, 6);
    assert_eq!(ABI_MINOR.max(ABI_MINOR_SUSPENSION), ABI_MINOR);
    assert!(Capability::Ui.is_intrinsic());
    assert_eq!((SetMenus::OP, KeepState::OP), (6, 7));
    assert_eq!(KeepState { kept: kept() }.granted_by(), [Capability::Ui]);
    let new = NewFileSave {
        name: "a".into(),
        extension: "txt".into(),
        bytes: Bytes(vec![]),
    };
    assert_eq!(new.granted_by(), [Capability::FilesOpened]);
}

#[test]
fn asking_an_app_whether_it_can_stop_is_optional() {
    assert!(abi::OPTIONAL_EXPORTS.contains(&abi::EXPORT_STOP));
    assert!(!abi::REQUIRED_EXPORTS.contains(&abi::EXPORT_STOP));
}

#[test]
fn everything_that_crosses_comes_back_as_it_was() {
    same(Suspension {
        kept: kept(),
        app_version: "0.1.0".into(),
    });
    same(StopAnswer {
        clean: false,
        failed: Some("x".into()),
        tooltip: "3 lines".into(),
        kept: Some(kept()),
    });
    same(SetMenus {
        title: None,
        menus: vec![Menu {
            id: "file".into(),
            label: "File".into(),
            rows: vec![
                MenuItemRow::Row(MenuRow::new("save", "Save")),
                MenuItemRow::Line,
            ],
        }],
    });
    same(AppEvent::MenuChosen {
        menu: "file".into(),
        row: "save".into(),
    });
    same(NewFileSaved::Saved {
        name: "a.txt".into(),
        saves: OpenedFileSaves {
            file: 1,
            name: "k".into(),
            rev: "r".into(),
        },
    });
    same(NewFileSaved::Cancelled);
}

#[test]
fn a_context_without_a_suspension_reads_as_a_fresh_start() {
    let bytes = encode(&serde_json::json!({
        "app_id": "a", "install_id": "i", "scope": "workspace", "granted": [],
        "surface": "canvas_pane", "size": { "width": 1, "height": 1 }, "dpr": 1.0, "theme": {},
        "locale": "en", "acting_username": "u", "node_id": "n", "close_grace_ms": 1,
    }));
    let ctx: AppContext = decode(&bytes).unwrap();
    assert_eq!(decode::<StartedFrom>(&bytes).unwrap().suspension, None);
    assert!(!ctx.has_suspension());
}

#[test]
fn the_codes_a_host_reads() {
    assert_eq!(CloseReason::Suspended.code(), 6);
    assert_eq!(CloseReason::from_code(6), Some(CloseReason::Suspended));
    assert_eq!(InitResult::CannotRead.code(), 3);
}
