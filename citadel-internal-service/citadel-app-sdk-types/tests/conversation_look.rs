//! ABI minor 3: the look of a conversation. Every addition is left out when it is not used, so an
//! app that does not ask for a look sends the bytes it sent before, and an older host that is
//! sent one draws what it knows.

use citadel_app_sdk_types::abi::{ABI_MINOR, ABI_MINOR_LOOK};
use citadel_app_sdk_types::calls::conversation::*;
use citadel_app_sdk_types::calls::DialogAction;
use citadel_app_sdk_types::{decode, encode};
use serde_json::json;

fn json<T: serde::Serialize>(v: &T) -> serde_json::Value {
    serde_json::to_value(v).unwrap()
}

fn card() -> ConversationCard {
    ConversationCard {
        heading: "Set up a machine".into(),
        lines: Vec::new(),
        copy: None,
        words: Vec::new(),
        field: None,
        error: None,
        busy: false,
        actions: Vec::new(),
        guide: None,
    }
}

#[test]
fn a_host_that_draws_looks_says_so_with_its_minor() {
    assert_eq!(ABI_MINOR_LOOK, 3);
    const { assert!(ABI_MINOR >= ABI_MINOR_LOOK) };
}

#[test]
fn without_a_look_a_call_is_the_bytes_it_was() {
    let show = ConversationShow {
        face: ConversationFace::Card(card()),
        look: None,
    };
    let said = json(&show);
    assert!(said.get("look").is_none(), "{said}");
    assert!(said["face"]["card"].get("guide").is_none(), "{said}");
    let row = ConversationRow {
        id: "n".into(),
        from: "m".into(),
        sender: "m".into(),
        own: false,
        to: Vec::new(),
        to_label: None,
        at_ms: 1,
        text: "t".into(),
        waiting: None,
        acks: Vec::new(),
        bot: None,
    };
    assert!(json(&row).get("bot").is_none());
}

#[test]
fn a_call_of_minor_2_still_decodes() {
    let old = json!({ "face": { "card": {
        "heading": "h", "lines": [], "copy": null, "words": [], "field": null, "error": null,
        "busy": false, "actions": [],
    } } });
    let mut bytes = Vec::new();
    ciborium::into_writer(&old, &mut bytes).unwrap();
    let show: ConversationShow = decode(&bytes).unwrap();
    assert_eq!(show.look, None);
}

#[test]
fn a_look_is_a_skin_by_name_a_title_and_sections() {
    let look = ConversationLook {
        skin: ConversationSkin::Landscape,
        title: "Conversation".into(),
        subtitle: "The notes your bots write each other, and yours to them".into(),
        sections: vec![ConversationSection {
            id: "bots".into(),
            label: "Bots".into(),
            icon: ConversationIcon::Tiles,
        }],
        section: Some("bots".into()),
        layout: ConversationLayout::Tiles,
        loading: false,
        add: Some(DialogAction {
            id: "setup".into(),
            label: "Set up a machine".into(),
        }),
    };
    assert_eq!(
        json(&look),
        json!({
            "skin": "landscape", "title": "Conversation",
            "subtitle": "The notes your bots write each other, and yours to them",
            "sections": [{ "id": "bots", "label": "Bots", "icon": "tiles" }], "section": "bots",
            "layout": "tiles", "loading": false,
            "add": { "id": "setup", "label": "Set up a machine" },
        })
    );
    assert_eq!(decode::<ConversationLook>(&encode(&look)).unwrap(), look);
}

#[test]
fn a_bot_states_what_it_runs_on_or_nothing() {
    let stated = ConversationBot {
        key: "m3/claude".into(),
        claim: Some(ConversationClaim {
            provider: "Claude".into(),
            model: "Opus".into(),
        }),
    };
    assert_eq!(
        json(&stated),
        json!({ "key": "m3/claude", "claim": { "provider": "Claude", "model": "Opus" } })
    );
    let silent = ConversationBot {
        key: "m3/cursor".into(),
        claim: None,
    };
    assert_eq!(json(&silent), json!({ "key": "m3/cursor", "claim": null }));
}

#[test]
fn a_guide_is_steps_to_copy_and_what_is_waited_for() {
    let guide = ConversationGuide {
        steps: vec![ConversationStep {
            heading: "Mac or Linux".into(),
            lines: vec!["It signs the machine in.".into()],
            copy: Some(ConversationCopy {
                label: "Copy".into(),
                text: "sw-mcp setup".into(),
            }),
        }],
        status: Some(ConversationStatus {
            kind: ConversationStatusKind::Waiting,
            text: "Waiting for a machine".into(),
        }),
    };
    assert_eq!(
        json(&guide),
        json!({
            "steps": [{ "heading": "Mac or Linux", "lines": ["It signs the machine in."],
                "copy": { "label": "Copy", "text": "sw-mcp setup" } }],
            "status": { "kind": "waiting", "text": "Waiting for a machine" },
        })
    );
    let mut with = card();
    with.guide = Some(Box::new(guide));
    assert_eq!(decode::<ConversationCard>(&encode(&with)).unwrap(), with);
}
