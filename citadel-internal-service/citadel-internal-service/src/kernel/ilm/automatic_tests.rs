use super::worthless_late;
use crate::kernel::conversations::cbor::Value;
use citadel_internal_service_types::{
    InternalServicePayload, InternalServiceRequest, SecurityLevel,
};
use uuid::Uuid;

/// What the page wrote (tests/fixtures/p2p_commands, generated from the UI's constructors).
pub(crate) fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(format!(
        "{}/tests/fixtures/p2p_commands/{name}.cbor",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn queued(message: Vec<u8>) -> InternalServicePayload {
    InternalServicePayload::Request(InternalServiceRequest::Message {
        request_id: Uuid::nil(),
        message,
        cid: 1,
        peer_cid: Some(2),
        security_level: SecurityLevel::Standard,
    })
}

fn command(kind: &str, payload: Value) -> Vec<u8> {
    Value::object(vec![("type", Value::text(kind)), ("payload", payload)]).encode()
}

pub(crate) fn layer(kind: &str) -> Vec<u8> {
    command(
        "MessagingLayerCommand",
        Value::object(vec![(
            "layer",
            Value::object(vec![("type", Value::text(kind))]),
        )]),
    )
}

pub(crate) fn call(kind: &str) -> Vec<u8> {
    command(
        "CallSignal",
        Value::object(vec![
            ("kind", Value::text(kind)),
            ("call_id", Value::text("call-1")),
        ]),
    )
}

pub(crate) fn read_receipt() -> Vec<u8> {
    command(
        "MessageAck",
        Value::object(vec![
            ("message_id", Value::text("id-1")),
            ("ack_type", Value::text("read")),
        ]),
    )
}

#[test]
fn receipts_probes_typing_presence_and_replaced_call_signals_go() {
    let mut automatic = vec![fixture("ack-delivered"), fixture("typing"), read_receipt()];
    for kind in [
        "Away",
        "Online",
        "Offline",
        "CustomState",
        "CheckState",
        "CheckStateResponse",
    ] {
        automatic.push(layer(kind));
    }
    for kind in ["CallKeyframeRequest", "CallHeartbeat", "CallAnnotate"] {
        automatic.push(call(kind));
    }
    for bytes in automatic {
        assert!(worthless_late(&queued(bytes.clone())), "{bytes:?}");
    }
}

#[test]
fn messages_files_failures_and_call_control_stay() {
    let mut kept: Vec<Vec<u8>> = [
        "message",
        "message-full",
        "message-long",
        "edit",
        "delete",
        "reaction",
        "screenshot",
        "ack-failed",
        "call-invite",
        "call-signal",
        "group-invite-details",
    ]
    .into_iter()
    .map(fixture)
    .collect();
    for kind in [
        "CallAccept",
        "CallDecline",
        "CallEnd",
        "CallMediaState",
        "CallRenegotiate",
    ] {
        kept.push(call(kind));
    }
    kept.push(command(
        "FileTransferOffer",
        Value::object(vec![("file_id", Value::text("f"))]),
    ));
    kept.push(b"not cbor at all".to_vec());
    for bytes in kept {
        assert!(!worthless_late(&queued(bytes.clone())), "{bytes:?}");
    }
}
