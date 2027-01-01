//! `window.people`: who else is in the app's window. Additive over minor 4.

use citadel_app_sdk_types::abi::{ABI_MINOR, ABI_MINOR_PEOPLE, ABI_MINOR_TEXT};
use citadel_app_sdk_types::calls::people::{PersonHere, PersonKind};
use citadel_app_sdk_types::calls::{PeopleHere, WindowPeople};
use citadel_app_sdk_types::{
    decode, encode, AppEvent, Capability, GrantCategory, Group, HostOp, OPS,
};
use serde::Deserialize;

fn here() -> PeopleHere {
    PeopleHere {
        people: vec![PersonHere {
            id: "9f2c".into(),
            name: "Ada".into(),
            kind: PersonKind::Bot,
        }],
    }
}

#[test]
fn the_people_in_a_window_are_abi_minor_5() {
    assert_eq!(ABI_MINOR_PEOPLE, ABI_MINOR_TEXT + 1);
    const { assert!(ABI_MINOR >= ABI_MINOR_PEOPLE) };
}

#[test]
fn the_one_op_is_group_23_and_needs_window_people_alone() {
    assert_eq!(Group::Window.index(), 23);
    let ops: Vec<_> = OPS.iter().filter(|o| o.group == Group::Window).collect();
    assert_eq!(ops.len(), 1);
    assert_eq!((ops[0].op, ops[0].name), (1, "WindowPeople"));
    assert_eq!(WindowPeople {}.granted_by(), [Capability::WindowPeople]);
    assert_eq!(Capability::WindowPeople.name(), "window.people");
    assert_eq!(
        Capability::WindowPeople.category(),
        GrantCategory::PeopleAndChat
    );
    assert!(!Capability::WindowPeople.is_intrinsic());
}

#[test]
fn a_person_is_an_id_a_name_and_what_they_are_and_nothing_more() {
    #[derive(Deserialize, Debug, PartialEq)]
    #[serde(deny_unknown_fields)]
    struct Only {
        id: String,
        name: String,
        kind: String,
    }
    let wire = encode(&here().people[0]);
    assert_eq!(
        decode::<Only>(&wire).unwrap(),
        Only {
            id: "9f2c".into(),
            name: "Ada".into(),
            kind: "bot".into()
        }
    );
}

#[test]
fn who_came_or_went_is_everyone_who_is_there_now() {
    let event = AppEvent::People(here());
    assert_eq!(decode::<AppEvent>(&encode(&event)).unwrap(), event);
}
