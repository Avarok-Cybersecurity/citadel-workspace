//! ABI minor 2: `system` (random bytes, the time) and `conversation` (`ui.conversation`), the op
//! rows and wire forms asserted literally, since the host is written from them in another language.

use citadel_app_sdk_types::abi::{ABI_MINOR, ABI_MINOR_CONVERSATION};
use citadel_app_sdk_types::calls::*;
use citadel_app_sdk_types::{decode, encode, AppEvent, Capability, Group, OPS};
use serde_json::json;

fn json<T: serde::Serialize>(v: &T) -> serde_json::Value {
    serde_json::to_value(v).unwrap()
}

type Row = (&'static str, i32, Option<&'static [Capability]>);

fn rows(group: Group) -> Vec<Row> {
    let of = OPS.iter().filter(|o| o.group == group);
    of.map(|o| (o.name, o.op, o.granted_by)).collect()
}

#[test]
fn system_is_19_and_each_of_its_ops_has_a_permission_of_its_own() {
    assert_eq!(Group::System.index(), 20);
    assert_eq!(Group::from_import_name("system"), Some(Group::System));
    let random: &[Capability] = &[Capability::Random];
    let clock: &[Capability] = &[Capability::Clock];
    assert_eq!(
        rows(Group::System),
        [
            ("RandomBytes", 1, Some(random)),
            ("ClockNow", 2, Some(clock))
        ]
    );
    assert_eq!(Capability::Random.name(), "random");
    assert_eq!(Capability::Clock.name(), "clock");
}

#[test]
fn conversation_is_20_and_every_op_is_admitted_by_ui_conversation_alone() {
    assert_eq!(Group::Conversation.index(), 21);
    assert_eq!(
        Group::from_import_name("conversation"),
        Some(Group::Conversation)
    );
    let cap: &[Capability] = &[Capability::UiConversation];
    assert_eq!(
        rows(Group::Conversation),
        [
            ("ConversationShow", 1, Some(cap)),
            ("ConversationRows", 2, Some(cap)),
            ("ConversationAnswer", 3, Some(cap)),
            ("ConversationHide", 4, Some(cap)),
        ]
    );
    assert_eq!(Capability::UiConversation.name(), "ui.conversation");
}

/// Held by every install would mean shown to nobody: an admin grants these like any other.
#[test]
fn none_of_the_new_permissions_is_held_without_being_granted() {
    for cap in [
        Capability::Random,
        Capability::Clock,
        Capability::UiConversation,
    ] {
        assert!(!cap.is_intrinsic(), "{}", cap.name());
    }
}

#[test]
fn a_row_says_who_when_what_and_who_acknowledged() {
    let row = ConversationRow {
        id: "n1".into(),
        from: "m3".into(),
        sender: "nologik-m3 · calls itself Claude".into(),
        own: false,
        to: vec!["dgx".into()],
        to_label: Some("dgx".into()),
        at_ms: 1_798_000_000_000,
        text: "Build is green".into(),
        waiting: None,
        acks: vec![ConversationAck {
            by: "dgx".into(),
            at_ms: 1_798_000_060_000,
            text: Some("taking them".into()),
        }],
        bot: None,
    };
    let call = ConversationRows {
        put: vec![row],
        gone: vec!["n0".into()],
    };
    assert_eq!(
        json(&call),
        json!({ "put": [{
            "id": "n1", "from": "m3", "sender": "nologik-m3 · calls itself Claude", "own": false,
            "to": ["dgx"], "to_label": "dgx", "at_ms": 1_798_000_000_000_u64,
            "text": "Build is green", "waiting": null,
            "acks": [{ "by": "dgx", "at_ms": 1_798_000_060_000_u64, "text": "taking them" }],
        }], "gone": ["n0"] })
    );
    assert_eq!(decode::<ConversationRows>(&encode(&call)).unwrap(), call);
}

#[test]
fn what_the_person_does_comes_back_as_one_event_type() {
    let send = AppEvent::Conversation(ConversationEvent::Send {
        send: 3,
        to: vec!["dgx".into()],
        text: "hold on".into(),
    });
    assert_eq!(
        json(&send),
        json!({ "conversation": { "send": { "send": 3, "to": ["dgx"], "text": "hold on" } } })
    );
    let action = AppEvent::Conversation(ConversationEvent::Action {
        id: "code".into(),
        text: Some("K7QM-2XRA".into()),
    });
    assert_eq!(
        json(&action),
        json!({ "conversation": { "action": { "id": "code", "text": "K7QM-2XRA" } } })
    );
}

#[test]
fn the_composer_is_absent_or_off_with_a_reason_or_on() {
    assert_eq!(json(&ConversationComposer::Absent), json!("absent"));
    let off = ConversationComposer::Off {
        why: "Not connected".into(),
    };
    assert_eq!(json(&off), json!({ "off": { "why": "Not connected" } }));
    let on = ConversationComposer::On { max_bytes: 4096 };
    assert_eq!(json(&on), json!({ "on": { "max_bytes": 4096 } }));
}

#[test]
fn a_host_that_has_this_says_so_with_its_minor() {
    assert_eq!(ABI_MINOR_CONVERSATION, 2);
    const { assert!(ABI_MINOR >= ABI_MINOR_CONVERSATION) };
}
