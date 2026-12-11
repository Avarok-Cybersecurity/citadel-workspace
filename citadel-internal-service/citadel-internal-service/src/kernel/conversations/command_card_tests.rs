use super::super::{message_layer, messaging_layer, read as read_command, Envelope, Inbound};
use super::*;
use citadel_internal_service_types::MessageType;

fn card() -> LinkPreview {
    LinkPreview {
        url: "https://example.com/a".into(),
        title: Some("Cats \u{1f408}".into()),
        site_name: None,
        image: Some(LinkPreviewImage {
            jpeg_base64: "/9j/4AAQ".into(),
            width: 560,
            height: 293,
        }),
    }
}

fn envelope(link_preview: Option<LinkPreview>) -> Envelope {
    Envelope {
        sender_cid: 1001,
        recipient_cid: 2002,
        message_id: "m1".into(),
        index: 7.0,
        reply_to: None,
        mentions: None,
        attachments: None,
        message_type: MessageType::Text,
        document_id: None,
        document_title: None,
        link_preview,
    }
}

fn sent(link_preview: Option<LinkPreview>) -> Vec<u8> {
    messaging_layer(
        message_layer("https://example.com/a", 1.0),
        &envelope(link_preview),
    )
}

fn received(bytes: &[u8]) -> (String, Option<LinkPreview>) {
    match read_command(bytes) {
        Some(Inbound::Message {
            envelope, contents, ..
        }) => (contents, envelope.link_preview),
        other => panic!("a message, not {other:?}"),
    }
}

#[test]
fn a_card_arrives_as_it_was_sent() {
    for card in [
        card(),
        LinkPreview {
            title: None,
            site_name: Some("Example".into()),
            ..card()
        },
        LinkPreview {
            image: None,
            ..card()
        },
    ] {
        assert_eq!(received(&sent(Some(card.clone()))).1, Some(card));
    }
}

/// Byte for byte what went out before cards existed (pinned for every command by the UI
/// encoder's fixtures): a message without one names no such key.
#[test]
fn a_message_without_a_card_does_not_mention_one() {
    let names_it = |bytes: &[u8]| bytes.windows(KEY.len()).any(|w| w == KEY.as_bytes());
    assert!(!names_it(&sent(None)));
    assert!(names_it(&sent(Some(card()))));
}

/// What an older agent does with a card: the decoder reads any key, and the envelope is made
/// from the ones it asks for. The same holds here for a key nobody has thought of yet.
#[test]
fn a_key_the_agent_does_not_know_costs_the_message_nothing() {
    let mut bytes = sent(Some(card()));
    let at = bytes
        .windows(KEY.len())
        .position(|w| w == KEY.as_bytes())
        .expect("the key");
    bytes[at..at + KEY.len()].copy_from_slice(b"later_field!");
    assert_eq!(received(&bytes), ("https://example.com/a".into(), None));
}

/// A peer can send anything: a card no agent would have made is dropped, its message kept.
#[test]
fn a_card_no_agent_would_have_made_is_dropped_and_the_message_kept() {
    let hostile = [
        LinkPreview {
            url: "javascript:alert(1)".into(),
            ..card()
        },
        LinkPreview {
            title: Some("t".repeat(10_000)),
            ..card()
        },
        LinkPreview {
            image: Some(LinkPreviewImage {
                jpeg_base64: "A".repeat(5_000_000),
                width: 1,
                height: 1,
            }),
            ..card()
        },
    ];
    for card in hostile {
        assert_eq!(
            received(&sent(Some(card))),
            ("https://example.com/a".into(), None)
        );
    }
    // Not even a card.
    for value in [Value::Null, Value::text("x"), Value::object(vec![])] {
        assert_eq!(read(&value), None);
    }
}
