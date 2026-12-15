//! Which queued frames are worth nothing late, so an older build's queue may let them go
//! (`ILM::shed_queued`, run as each account's ILM starts in host.rs). The kinds that now leave on
//! the live link only (`plain_for_the_agent`, the page's sendPlainCommand): delivered and read
//! receipts, the readiness probe and its answer, typing and presence, and the call signals the
//! next one replaces. Never a message, an edit, a reaction, a file's signal, a failure receipt,
//! call control (invite, accept, decline, end) or a media-state change. Anything unreadable stays.

use super::host::AgentIlm;
use crate::kernel::conversations::cbor::Value;
use crate::kernel::conversations::command::{read, AckKind, Inbound};
use citadel_internal_service_types::{InternalServicePayload, InternalServiceRequest};

const REPLACED_CALL_SIGNALS: [&str; 3] = ["CallKeyframeRequest", "CallHeartbeat", "CallAnnotate"];

/// Lets them go from this account's queue, and says how many went to each peer's device. After
/// the first start of a build that sends them plain, a page still on an older build is all that
/// can queue more, so later starts usually find none. A failure keeps the queue as it was.
pub(super) async fn shed_what_an_older_build_queued(cid: u64, ilm: &AgentIlm) {
    match ilm.shed_queued(worthless_late).await {
        Ok(shed) => {
            for (peer, count) in shed {
                log::warn!(target: "ism", "[ILM-SHED] account {cid}: let go of {count} queued receipts, probes, typing, presence and call keep-alives for {peer:?}; they are worth nothing late");
            }
        }
        Err(err) => {
            log::error!(target: "ism", "[ILM-SHED] account {cid}: could not let go of queued automatic frames; the queue is as it was: {err:?}")
        }
    }
}

pub(crate) fn worthless_late(payload: &InternalServicePayload) -> bool {
    let InternalServicePayload::Request(InternalServiceRequest::Message { message, .. }) = payload
    else {
        return false;
    };
    match read(message) {
        Some(Inbound::Ack {
            kind: AckKind::Delivered | AckKind::Read,
            ..
        }) => true,
        Some(Inbound::CheckState) => true,
        Some(Inbound::Ephemeral) => !is_call_signal(message) || replaced_call_signal(message),
        _ => false,
    }
}

fn is_call_signal(bytes: &[u8]) -> bool {
    Value::decode(bytes)
        .ok()
        .is_some_and(|c| c.get("type").and_then(Value::as_str) == Some("CallSignal"))
}

fn replaced_call_signal(bytes: &[u8]) -> bool {
    Value::decode(bytes).ok().is_some_and(|c| {
        c.get("payload")
            .and_then(|p| p.get("kind"))
            .and_then(Value::as_str)
            .is_some_and(|kind| REPLACED_CALL_SIGNALS.contains(&kind))
    })
}

#[cfg(test)]
#[path = "automatic_tests.rs"]
pub(super) mod tests;

#[cfg(test)]
#[path = "automatic_manifest_tests.rs"]
mod manifest_tests;
