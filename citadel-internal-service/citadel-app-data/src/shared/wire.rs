//! What members say to each other on a shared folder's topic, and how much of it.
//!
//! ```text
//! a member opens        Have      every version it has, by id, in ranges
//! anyone who lacks some Want      from that member
//! anyone who has more   Offer     those ids; the member asks one of them (Want)
//! the member asked      Put, Part the version, and its contents in pieces
//! a member changes      Put, Part at once, to everyone on the topic
//! ```
//!
//! A message lost, or a member away, is made good by the next `Have`. Everything that arrives is
//! from outside: it is decoded into these types, checked, and bounded.

use super::version::{Id, Version};
use citadel_app_sdk_types::{decode, encode, Bytes};
use serde::{Deserialize, Serialize};

/// The first byte of every message; another one is a later protocol's and is passed over.
const PROTOCOL: u8 = 1;
/// Room for a message's own fields beside its data.
pub(crate) const OVERHEAD: usize = 64;
/// The least a topic's `max_msg_bytes` may be: a version with the longest path and past fits.
pub const MIN_MESSAGE_BYTES: usize = 5120;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) enum Wire {
    /// All the ids the sender has from `first` to `last`.
    Have {
        first: Id,
        last: Id,
        ids: Vec<Id>,
    },
    Offer {
        ids: Vec<Id>,
    },
    /// Asks member `of` for these.
    Want {
        of: String,
        ids: Vec<Id>,
    },
    /// A version; `data` is a file's contents when they fit.
    Put {
        version: Version,
        data: Option<Bytes>,
    },
    /// A piece of the contents of the version put before.
    Part {
        id: Id,
        at: u32,
        data: Bytes,
    },
}

pub(crate) fn pack(message: &Wire) -> Vec<u8> {
    let mut bytes = vec![PROTOCOL];
    bytes.extend(encode(message));
    bytes
}

pub(crate) fn unpack(bytes: &[u8]) -> Option<Wire> {
    let (protocol, message) = bytes.split_first()?;
    (*protocol == PROTOCOL).then(|| decode(message).ok())?
}

pub(crate) fn ids_per_message(max: usize) -> usize {
    (max - OVERHEAD) / 17
}

/// `ids`, sorted, as `Have`s that together cover every id there can be.
pub(crate) fn haves(ids: &[Id], max: usize) -> Vec<Wire> {
    let mut messages = Vec::new();
    let mut first = Id([0; 16]);
    let mut rest = ids;
    loop {
        let (now, later) = rest.split_at(rest.len().min(ids_per_message(max)));
        let last = match now.last() {
            Some(last) if !later.is_empty() => *last,
            _ => Id([0xff; 16]),
        };
        messages.push(Wire::Have {
            first,
            last,
            ids: now.to_vec(),
        });
        if later.is_empty() {
            return messages;
        }
        first = last;
        rest = later;
    }
}
