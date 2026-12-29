use super::*;
use crate::{ConversationMessage, InternalServiceRequest, ServiceConnectionAccepted};
use serde_json::json;

pub(crate) fn card() -> LinkPreview {
    LinkPreview {
        url: "https://example.com/a".into(),
        title: Some("A title".into()),
        site_name: Some("Example".into()),
        image: Some(LinkPreviewImage {
            jpeg_base64: "/9j/".into(),
            width: 560,
            height: 293,
        }),
    }
}

fn message(extra: serde_json::Value) -> serde_json::Value {
    let mut message = json!({
        "id": "m1", "content": "https://example.com/a", "sender_cid": 1, "recipient_cid": 2,
        "timestamp": 1.0, "index": 1.0, "status": "sent", "message_type": "text",
    });
    for (key, value) in extra.as_object().expect("an object") {
        message[key] = value.clone();
    }
    message
}

#[test]
fn history_written_before_cards_reads_back_with_none() {
    let read: ConversationMessage = serde_json::from_value(message(json!({}))).unwrap();
    assert_eq!(read.link_preview, None);
}

/// What an agent from before this field does with it: serde skips a key it has no field for,
/// and nothing about a stored message says otherwise.
#[test]
fn a_stored_message_ignores_a_key_it_does_not_know() {
    let read: ConversationMessage =
        serde_json::from_value(message(json!({ "a_later_field": { "x": 1 } }))).unwrap();
    assert_eq!(read.id, "m1");
}

#[test]
fn a_window_that_knows_no_cards_still_sends() {
    let request = json!({ "ConversationSend": {
        "request_id": Uuid::nil(), "cid": 1, "peer_cid": 2, "content": "hi",
        "message_type": "text", "reply_to": null, "mentions": null, "attachments": null,
        "document_id": null, "document_title": null, "security_level": "Standard",
    }});
    let read: InternalServiceRequest = serde_json::from_value(request).unwrap();
    assert!(matches!(
        read,
        InternalServiceRequest::ConversationSend {
            link_preview: None,
            ..
        }
    ));
}

#[test]
fn an_agent_that_does_not_say_has_no_previews() {
    let crate::InternalServiceResponse::ServiceConnectionAccepted(greeting) =
        ServiceConnectionAccepted::greeting(Uuid::nil(), false, false, false, true, false, None)
    else {
        panic!("the greeting is ServiceConnectionAccepted");
    };
    assert!(greeting.link_previews);
    let mut older = serde_json::to_value(greeting).unwrap();
    older.as_object_mut().unwrap().remove("link_previews");
    let read: ServiceConnectionAccepted = serde_json::from_value(older).unwrap();
    assert!(!read.link_previews);
}

#[test]
fn only_a_card_an_agent_could_have_made_is_within_limits() {
    assert!(card().is_within_limits());
    let image = |change: fn(&mut LinkPreviewImage)| {
        let mut card = card();
        change(card.image.as_mut().expect("the card has a picture"));
        card
    };
    let outside = [
        LinkPreview {
            url: "http://example.com/".into(),
            ..card()
        },
        LinkPreview {
            url: "javascript:alert(1)".into(),
            ..card()
        },
        LinkPreview {
            url: format!("https://e.com/{}", "a".repeat(2048)),
            ..card()
        },
        LinkPreview {
            title: Some("t".repeat(201)),
            ..card()
        },
        LinkPreview {
            site_name: Some("s".repeat(81)),
            ..card()
        },
        image(|i| i.jpeg_base64 = "a".repeat(40_000)),
        image(|i| i.width = 60_000),
        image(|i| i.height = 0),
    ];
    for card in outside {
        assert!(!card.is_within_limits(), "{card:?}");
    }
}

/// Requests and responses are logged whole at debug level: what a member links to is not.
#[test]
fn a_card_prints_none_of_what_it_says() {
    let printed = format!(
        "{:?} {:?}",
        card(),
        InternalServiceRequest::FetchLinkPreview {
            request_id: Uuid::nil(),
            cid: 1,
            url: "https://example.com/a".into(),
        }
    );
    for secret in ["example.com", "A title", "Example", "/9j/"] {
        assert!(!printed.contains(secret), "{printed}");
    }
}
