//! A Migrate's rewind on the sender's side (SWAP.md §2): the other end could not read the old
//! path up to its boundary, and asked for every frame after the count it reached. The writer
//! answers between two frames with a sealed `REWIND_MARK`, then those frames as first sent.
//!
//! Which frames those are is read from the journal when the writer takes the packet, not when it
//! is queued: the frames the writer takes meanwhile are past the count too, and read at once they
//! would follow the mark again. The queue's receiver resolves it
//! (`outbound_primary_receiver`), in the writer's order.

use super::journal::{LinkLedger, TailError};
use crate::proto::outbound_sender::OutboundPacket;
use bytes::Bytes;
use std::sync::Arc;

pub struct Rewind {
    mark: Bytes,
    after: u64,
    ledger: Arc<LinkLedger>,
    frames: Option<Result<Vec<OutboundPacket>, TailError>>,
}

impl std::fmt::Debug for Rewind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Rewind {{ after: {} }}", self.after)
    }
}

impl Rewind {
    /// `mark` is the sealed `REWIND_MARK { after }`, written ahead of the frames after `after`.
    pub(crate) fn new(mark: Bytes, after: u64, ledger: Arc<LinkLedger>) -> Self {
        Self {
            mark,
            after,
            ledger,
            frames: None,
        }
    }

    /// The writer takes it now: the frames to send again are those the journal holds now.
    pub(crate) fn resolve(&mut self) {
        self.frames = Some(self.ledger.tail_after(self.after));
    }

    pub(crate) fn mark_len(&self) -> usize {
        self.mark.len()
    }

    /// The mark, then the frames after the count; `Err` when the journal no longer holds them
    /// (the session cannot carry on whole) or the packet was never resolved.
    pub(crate) fn into_parts(self) -> (Bytes, Result<Vec<OutboundPacket>, TailError>) {
        let frames = self.frames.unwrap_or(Err(TailError::Unresolved));
        (self.mark, frames)
    }
}
