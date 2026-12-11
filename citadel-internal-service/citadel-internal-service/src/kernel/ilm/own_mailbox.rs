//! ILM frames between this account's own devices, carried by the account's device mailbox: the
//! account's other devices have no P2P link to reach them by, but each has a mailbox the server
//! keeps for it. Pure; `own_sync.rs` and `transport.rs` move the bytes.
//!
//! One deposit reaches every other device of the account, so each body names the device its
//! frame is for, and the others pass over it. A data frame also names the account the message
//! was sent to: on the other devices it is a message this account sent, recorded in that
//! conversation (kernel/conversations/own_copy.rs).

use citadel_user::device_cert::DeviceId;
use std::collections::BTreeMap;

/// Marks a body as an ILM frame, so nothing else deposited in the mailbox is read as one.
const MAGIC: &[u8; 4] = b"ILM1";
const HEADER: usize = MAGIC.len() + 16 + 8;

/// A frame for one of the account's devices.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct OwnFrame {
    /// The device it is for.
    pub to: DeviceId,
    /// The account the message was sent to; `None` for a control frame (ACK, Poll).
    pub about: Option<u64>,
    /// The frame as it crosses a P2P link (`wire::to_request`'s `message`).
    pub frame: Vec<u8>,
}

/// One item the mailbox handed over: who deposited it, its place in that device's sequence.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct MailboxCopy {
    pub from_cid: u64,
    pub from_device: DeviceId,
    pub seq: u64,
    pub body: Vec<u8>,
}

pub(crate) fn encode(frame: &OwnFrame) -> Vec<u8> {
    let mut body = Vec::with_capacity(HEADER + frame.frame.len());
    body.extend_from_slice(MAGIC);
    body.extend_from_slice(&frame.to);
    body.extend_from_slice(&frame.about.unwrap_or(0).to_be_bytes());
    body.extend_from_slice(&frame.frame);
    body
}

/// Whether `body` is one of ILM's frames, not something a window deposited.
pub(crate) fn is_frame(body: &[u8]) -> bool {
    body.len() >= HEADER && &body[..MAGIC.len()] == MAGIC
}

/// The frame in `body`; `None` when it is not one of ILM's.
pub(crate) fn decode(body: &[u8]) -> Option<OwnFrame> {
    if !is_frame(body) {
        return None;
    }
    let to: DeviceId = body[4..20].try_into().ok()?;
    let about = u64::from_be_bytes(body[20..28].try_into().ok()?);
    Some(OwnFrame {
        to,
        about: (about != 0).then_some(about),
        frame: body[HEADER..].to_vec(),
    })
}

/// How far to commit each sender's items once all were handed on: through the highest seq
/// (the messenger hands ILM only ILM's own items, live/split.rs).
pub(crate) fn commit_through(items: &[MailboxCopy]) -> Vec<(u64, DeviceId, u64)> {
    let mut highest: BTreeMap<(u64, DeviceId), u64> = BTreeMap::new();
    for item in items {
        let seq = highest
            .entry((item.from_cid, item.from_device))
            .or_default();
        *seq = (*seq).max(item.seq);
    }
    highest
        .into_iter()
        .map(|((cid, device), seq)| (cid, device, seq))
        .collect()
}

#[cfg(test)]
#[path = "own_mailbox_tests.rs"]
mod tests;
