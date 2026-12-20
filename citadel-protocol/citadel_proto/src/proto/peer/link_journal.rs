//! Messages sent over a P2P link that the peer has not yet acknowledged, kept per link.
//!
//! A route can end with packets still queued or in flight: the dual-connect tie-breaker stops the
//! losing stream, a lost path (NAT rebinding, idle timeout) takes whatever was in flight with it,
//! and a C2S session that ends takes what the server held for the relay. The receiver's ordered
//! channel waits for every group id in sequence and there is no retransmit below it, so one lost
//! message would stall the channel forever. Every message a peer receives is answered with a
//! GROUP_HEADER_ACK; until that ack arrives the message is kept here, and is sent again on the
//! route that carries the link next. The receiver drops a copy it already delivered, so each
//! message still arrives exactly once.
//!
//! Messages are kept as plaintext and sealed again for every re-send (the `reseal` argument).
//! Re-sending the original ciphertext does not work: its anti-replay id is as old as the message,
//! and once the receiver has accepted `HISTORY_LEN` (65,536) newer packets from this peer, the
//! window has moved past it and the copy is refused as a replay, leaving the gap unfilled. A fresh
//! seal also uses the current ratchet, so a rekey in between cannot strand it either.
//!
//! What is journaled: a link that resumes by proof (reattach v3), on every route, since it
//! outlives the C2S session its relay rides (P2P.md §5, §6); any other link on a direct route
//! only, as before, since its relay ends with the session anyway.
//!
//! Bounded on a managed node by its `LinkPolicy.journal`: once that many messages (or bytes) are
//! unacknowledged, the link's next send waits for an acknowledgement ([`room`]) rather than drop
//! anything. A journal always takes a message when empty, so one larger than the byte bound still
//! goes. A legacy node keeps no bound, as before.

use bytes::BytesMut;
use citadel_io::time::Instant;
use citadel_io::tokio::sync::watch;
use citadel_io::Mutex;
use citadel_link::JournalPolicy;
use citadel_types::crypto::SecurityLevel;
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;

use crate::proto::outbound_sender::OutboundPrimaryStreamSender;

/// A group header as crafted, before AEAD protection.
pub(crate) struct JournaledMessage {
    pub(crate) plaintext: BytesMut,
    pub(crate) security_level: SecurityLevel,
    /// For a WebRTC route's ack timeout (`peer::direct_probe`).
    recorded_at: Instant,
}

impl JournaledMessage {
    pub(crate) fn new(plaintext: BytesMut, security_level: SecurityLevel) -> Self {
        Self {
            plaintext,
            security_level,
            recorded_at: Instant::now(),
        }
    }
}

pub(crate) struct LinkJournal {
    unacked: BTreeMap<u64, JournaledMessage>,
    bytes: usize,
    bound: Option<JournalPolicy>,
    /// Bumped by every acknowledgement that frees room.
    freed: watch::Sender<()>,
}

/// A link's journal, shared by its sender, which waits on it, and its receiver, which trims it.
pub(crate) type SharedJournal = Arc<Mutex<LinkJournal>>;

impl LinkJournal {
    /// `bound` is the node's `LinkPolicy.journal`, or `None` on a legacy node.
    pub(crate) fn new(bound: Option<JournalPolicy>) -> Self {
        Self {
            unacked: BTreeMap::new(),
            bytes: 0,
            bound,
            freed: watch::Sender::new(()),
        }
    }

    pub(crate) fn shared(bound: Option<JournalPolicy>) -> SharedJournal {
        Arc::new(Mutex::new(Self::new(bound)))
    }

    /// Whether another message may be journaled now.
    pub(crate) fn has_room(&self) -> bool {
        self.bound.as_ref().is_none_or(|bound| {
            self.unacked.is_empty()
                || (self.unacked.len() < bound.max_frames && self.bytes < bound.max_bytes)
        })
    }

    pub(crate) fn record(&mut self, group_id: u64, message: JournaledMessage) {
        self.bytes += message.plaintext.len();
        if let Some(replaced) = self.unacked.insert(group_id, message) {
            self.bytes -= replaced.plaintext.len();
        }
    }

    pub(crate) fn ack(&mut self, group_id: u64) {
        if let Some(acked) = self.unacked.remove(&group_id) {
            self.forget(&acked);
        }
    }

    /// The peer holds every message below `count` (a sealed count, from a resume): they are
    /// acknowledged at once. Returns how many were.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn ack_below(&mut self, count: u64) -> usize {
        let kept = self.unacked.split_off(&count);
        let acked = std::mem::replace(&mut self.unacked, kept);
        acked.values().for_each(|message| self.forget(message));
        acked.len()
    }

    fn forget(&mut self, message: &JournaledMessage) {
        self.bytes -= message.plaintext.len();
        self.freed.send_replace(());
    }

    /// How long the longest-waiting unacknowledged message has waited, as of `now`.
    pub(crate) fn oldest_wait(&self, now: Instant) -> Option<Duration> {
        self.unacked
            .values()
            .map(|message| now.saturating_duration_since(message.recorded_at))
            .max()
    }

    /// Re-sends every unacknowledged message, oldest first, onto another direct route. They stay
    /// journaled: that route can end too.
    pub(crate) fn replay_onto(
        &self,
        route: &OutboundPrimaryStreamSender,
        reseal: impl Fn(&JournaledMessage) -> Option<BytesMut>,
    ) -> usize {
        self.unacked
            .values()
            .filter_map(&reseal)
            .filter(|packet| route.unbounded_send(packet.clone()).is_ok())
            .count()
    }

    /// Re-sends every unacknowledged message, oldest first, onto the server relay and forgets
    /// them: the relay is as reliable as the session itself.
    pub(crate) fn drain_onto(
        &mut self,
        relay: &OutboundPrimaryStreamSender,
        reseal: impl Fn(&JournaledMessage) -> Option<BytesMut>,
    ) -> usize {
        self.bytes = 0;
        self.freed.send_replace(());
        std::mem::take(&mut self.unacked)
            .into_values()
            .filter_map(|message| reseal(&message))
            .filter(|packet| relay.unbounded_send(packet.clone()).is_ok())
            .count()
    }

    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.unacked.len()
    }
}

/// Waits until `journal` has room for another message.
pub(crate) async fn room(journal: &SharedJournal) {
    loop {
        let mut freed = {
            let journal = journal.lock();
            if journal.has_room() {
                return;
            }
            journal.freed.subscribe()
        };
        if freed.changed().await.is_err() {
            return;
        }
    }
}

#[cfg(test)]
#[path = "link_journal_tests.rs"]
pub(crate) mod tests;
