//! The page and the agent class every frame alike.
//!
//! The page decides, per kind of P2P frame, whether it is kept and retried (`reliable`) or sent
//! once on the live link (`plain`): citadel-workspaces/src/lib/p2p/delivery-class.ts, whose tables
//! do not compile with a kind missing. It writes that decision to
//! tests/fixtures/p2p_commands/delivery-classes.json. This reads it, so a kind added on the page
//! cannot be classed there and forgotten here: automatic frames once rode the reliable queue by
//! default and filled the 1024 frames a contact device's queue holds.
//!
//! Two rules, over every kind in the manifest:
//!   - a `reliable` kind is never shed from a queue (`worthless_late` is false): it must arrive;
//!   - a `plain` kind is shed when an older build queued it, unless it is named below with the
//!     reason it is kept.

use super::tests::{call, layer};
use super::worthless_late;
use crate::kernel::conversations::cbor::Value;
use citadel_internal_service_types::{
    InternalServicePayload, InternalServiceRequest, SecurityLevel,
};
use std::collections::BTreeMap;
use uuid::Uuid;

/// Sent plain by today's page, and still kept when found in an older build's queue.
const PLAIN_BUT_KEPT: [(&str, &str); 3] = [
    // A failure receipt changes what the sender is shown; one that was queued is still news.
    ("acks", "failed"),
    // Document sync never rode the queue (the page hands it to the Message request as bytes),
    // so there is none to shed, and the reader leaves both to a window.
    ("commands", "YjsP2PSync"),
    ("commands", "CdocChatSync"),
];

type Manifest = BTreeMap<String, BTreeMap<String, String>>;

fn manifest() -> Manifest {
    let path = format!(
        "{}/tests/fixtures/p2p_commands/delivery-classes.json",
        env!("CARGO_MANIFEST_DIR")
    );
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("{path}: {e}"))
}

fn frame(table: &str, kind: &str) -> Vec<u8> {
    let command = |kind: &str, payload: Value| {
        Value::object(vec![("type", Value::text(kind)), ("payload", payload)]).encode()
    };
    match table {
        "layers" => layer(kind),
        "call_signals" => call(kind),
        "acks" => command(
            "MessageAck",
            Value::object(vec![
                ("message_id", Value::text("id-1")),
                ("ack_type", Value::text(kind)),
            ]),
        ),
        "commands" => command(kind, Value::object(vec![("file_id", Value::text("f"))])),
        other => panic!("delivery-classes.json has a table this test cannot build: {other}"),
    }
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

#[test]
fn the_page_and_the_agent_class_every_frame_alike() {
    let manifest = manifest();
    let mut seen = (0, 0);
    let mut wrong = Vec::new();
    for (table, kinds) in &manifest {
        for (kind, class) in kinds {
            let shed = worthless_late(&queued(frame(table, kind)));
            let kept_by_name = PLAIN_BUT_KEPT.contains(&(table.as_str(), kind.as_str()));
            match class.as_str() {
                "reliable" => {
                    seen.0 += 1;
                    if shed {
                        wrong.push(format!(
                            "{table}/{kind} must arrive, and the agent sheds it"
                        ));
                    }
                    if kept_by_name {
                        wrong.push(format!(
                            "{table}/{kind} is reliable: drop it from PLAIN_BUT_KEPT"
                        ));
                    }
                }
                "plain" => {
                    seen.1 += 1;
                    if shed == kept_by_name {
                        wrong.push(format!(
                            "{table}/{kind} is plain on the page; the agent {} (worthless_late, or PLAIN_BUT_KEPT with a reason)",
                            if shed { "sheds it and also names it kept" } else { "would keep and retry it" }
                        ));
                    }
                }
                other => wrong.push(format!(
                    "{table}/{kind} has no class the agent knows: {other}"
                )),
            }
        }
    }
    for (table, kind) in PLAIN_BUT_KEPT {
        if manifest
            .get(table)
            .and_then(|kinds| kinds.get(kind))
            .is_none()
        {
            wrong.push(format!(
                "PLAIN_BUT_KEPT names {table}/{kind}, which the page no longer has"
            ));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    // Not vacuous: the manifest was read and holds both classes.
    assert!(
        seen.0 > 5 && seen.1 > 5,
        "{seen:?} kinds read from the manifest"
    );
}
