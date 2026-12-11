use crate::{platform_timestamp_secs, Backend, BackendError, MessageMetadata, MAX_MAP_SIZE};
use dashmap::DashMap;
use num::One;
use std::sync::Arc;

pub struct MessageTracker<M: MessageMetadata, B: Backend<M>> {
    pub last_acked: DashMap<M::PeerId, M::MessageId>,
    pub last_sent: DashMap<M::PeerId, M::MessageId>,
    pub next_unique_id: DashMap<M::PeerId, M::MessageId>,
    pub received_messages: DashMap<(M::PeerId, M::MessageId), u64>,
    /// Messages already handed to the application, as a fast in-memory check.
    ///
    /// A redundant fast path, not the authority: the durable `last_delivered`
    /// frontier is what `safe_to_ack` consults, and the inbound path says so —
    /// "asked of the DURABLE frontier rather than the in-memory `has_delivered`
    /// set, because that set does not survive a restart". So evicting an entry
    /// costs at most a fallback to the check that was always correct.
    ///
    /// Bounded for that reason. It was insert-only: one entry per delivered
    /// message for the life of the process, which in a long-lived browser tab is
    /// every message ever received. Timestamped so `drop_lru_if_full` can evict
    /// the oldest, exactly as it does for `received_messages`.
    pub has_delivered: DashMap<(M::PeerId, M::MessageId), u64>,
    /// Tracks the highest message ID received FROM each peer (for resync)
    pub last_received_from: DashMap<M::PeerId, M::MessageId>,
    /// The highest id delivered from each peer with NO GAP beneath it.
    ///
    /// `last_received_from` is the highest id that ARRIVED, which is a
    /// different thing the moment more than one message is in flight: 5 can
    /// arrive while 4 is still on the wire. Acknowledgement is cumulative --
    /// `update_ack` keeps the maximum and discards anything lower -- so an ACK
    /// for 5 tells the sender that 4 is done too, and it will never send 4
    /// again. Acknowledging out of order is silent, permanent loss.
    ///
    /// This is the id it is safe to acknowledge up to.
    pub last_delivered: DashMap<M::PeerId, M::MessageId>,
    /// Peers whose send window is closed to one until they acknowledge
    /// something new. In memory: a restart opens it from `last_acked`, as before.
    pub probing: DashMap<M::PeerId, ()>,
    /// Per peer, the highest id this node expired from its outbound queue
    /// without an acknowledgement. Outstanding until `last_acked` reaches it.
    pub expired_through: DashMap<M::PeerId, M::MessageId>,
    /// Per peer, the highest id this node has ever put on the wire. Unlike
    /// `last_sent` it is never cleared by a resync, so it can tell a row the
    /// peer's frontier covers because it was delivered from one it covers
    /// without ever having been sent (sent_through.rs).
    pub sent_through: DashMap<M::PeerId, M::MessageId>,
    /// Serialises the read-modify-write of `last_delivered` around a commit.
    pub(crate) commit_lock: citadel_io::tokio::sync::Mutex<()>,
    /// The store is behind what was said and heard under this address, and whose frontier that
    /// leaves in doubt; and whether it ever was (settle.rs).
    pub(crate) behind: bool,
    pub(crate) in_doubt: DashMap<M::PeerId, ()>,
    pub(crate) settled: std::sync::atomic::AtomicBool,
    /// Queued rows on their way to new ids (renumber.rs).
    pub(crate) moves: crate::renumber::Moves<M>,
    pub backend: Arc<B>,
}

impl<M, B> MessageTracker<M, B>
where
    M: MessageMetadata,
    B: Backend<M>,
{
    pub async fn new(backend: Arc<B>) -> Result<Self, BackendError<M>> {
        let mut tracker = Self {
            last_acked: Default::default(),
            last_sent: Default::default(),
            next_unique_id: Default::default(),
            received_messages: Default::default(),
            has_delivered: Default::default(),
            probing: Default::default(),
            expired_through: Default::default(),
            sent_through: Default::default(),
            commit_lock: Default::default(),
            behind: false,
            in_doubt: Default::default(),
            settled: Default::default(),
            moves: Default::default(),
            last_received_from: Default::default(),
            last_delivered: Default::default(),
            backend,
        };

        // Load existing state using batched request (single network roundtrip)
        // This avoids sequential await blocking in WASM which can freeze the UI
        let keys = [
            "last_acked",
            "last_sent",
            "next_unique_id",
            "received_messages",
            "last_received_from",
            "last_delivered",
            "expired_through",
            "sent_through",
            crate::settle::STORE_IS_BEHIND,
            crate::settle::IN_DOUBT,
            crate::settle::SETTLED,
            crate::renumber::MOVING,
        ];
        let results = tracker.backend.load_values_batched(&keys).await?;

        // Process results in order
        if let Some(Some(last_acked_bytes)) = results.first() {
            if let Ok(map) = bincode2::deserialize(last_acked_bytes) {
                tracker.last_acked = map;
            }
        }

        if let Some(Some(last_sent_bytes)) = results.get(1) {
            if let Ok(map) = bincode2::deserialize(last_sent_bytes) {
                tracker.last_sent = map;
            }
        }

        if let Some(Some(next_id_bytes)) = results.get(2) {
            if let Ok(map) = bincode2::deserialize(next_id_bytes) {
                tracker.next_unique_id = map;
            }
        }

        if let Some(Some(received_bytes)) = results.get(3) {
            if let Ok(map) = bincode2::deserialize(received_bytes) {
                tracker.received_messages = map;
            }
        }

        if let Some(Some(last_received_bytes)) = results.get(4) {
            if let Ok(map) = bincode2::deserialize(last_received_bytes) {
                tracker.last_received_from = map;
            }
        }

        if let Some(Some(last_delivered_bytes)) = results.get(5) {
            if let Ok(map) = bincode2::deserialize(last_delivered_bytes) {
                tracker.last_delivered = map;
            }
        }

        if let Some(Some(expired_bytes)) = results.get(6) {
            if let Ok(map) = bincode2::deserialize(expired_bytes) {
                tracker.expired_through = map;
            }
        }

        tracker.adopt_settling(results.get(8..).unwrap_or_default())?;
        tracker.adopt_moves(results.get(11).and_then(|bytes| bytes.as_ref()))?;

        let stored_sent_through: Option<DashMap<M::PeerId, M::MessageId>> = results
            .get(7)
            .and_then(|bytes| bytes.as_ref())
            .and_then(|bytes| bincode2::deserialize(bytes).ok());
        // Before the stale `last_sent` entries are cleared below.
        tracker.adopt_sent_through(stored_sent_through).await?;

        // A store written before this field existed has no `last_delivered`,
        // and the frontier decides whether an arriving message may be
        // delivered. Getting the seed wrong is not a stall, it is loss: the
        // frontier is also the highest id it is safe to acknowledge, and
        // acknowledgement is cumulative.
        //
        // `last_received_from` looks like the answer -- until this change one
        // message was in flight per peer, so what arrived was delivered in
        // order -- and it is wrong. RECEIVED is not DELIVERED. A message whose
        // local delivery failed (a closed channel, a full queue) stays pending
        // and is retried, while `last_received_from` has already moved past it.
        // Seeding from it claimed such a message as delivered and dropped it;
        // `test_hard_disconnect_queued_message_delivery` catches exactly that,
        // reporting [1, 2, 3, 4] where [0, 1, 2, 3, 4] was expected.
        //
        // So the seed is taken only where it is provably true: peers with
        // NOTHING still pending inbound. There, everything received was
        // delivered by definition. Where something is pending, the frontier is
        // left unset and the lowest pending id starts the run -- which is the
        // right answer for an upgrade, because under one-in-flight the lowest
        // undelivered id is exactly where the old build stopped.
        // Propagated, not defaulted.
        //
        // `unwrap_or_default()` turned a FAILED query into an empty vec, which
        // reads as "no peer has anything pending" -- so the seed above was applied
        // to every peer, which is precisely the case the comment says it must not
        // be. An undelivered message is then claimed as delivered, ACKed and
        // cleared, and the sender never retransmits it.
        //
        // `new` already returns `Result` and its only production caller uses `?`,
        // so refusing costs nothing: a tracker that cannot read what is pending
        // has no basis for deciding what was delivered, and starting anyway is
        // how the decision gets made on evidence that was never read.
        let still_pending = tracker.backend.get_pending_inbound().await?;
        let mut has_pending: std::collections::HashSet<M::PeerId> =
            std::collections::HashSet::new();
        for message in &still_pending {
            has_pending.insert(message.source_id());
        }
        for entry in tracker.last_received_from.iter() {
            if has_pending.contains(entry.key()) {
                continue;
            }
            tracker
                .last_delivered
                .entry(*entry.key())
                .or_insert(*entry.value());
        }

        // Handle reconnection inconsistency: if last_sent has entries but last_acked
        // doesn't have corresponding entries for those peers, clear last_sent.
        // This happens after hard disconnect when ACK was never received.
        // Without this fix, can_send() returns false forever for (None, Some(_)) case.
        let mut needs_persist = false;
        let peers_to_clear: Vec<_> = tracker
            .last_sent
            .iter()
            .filter(|entry| !tracker.last_acked.contains_key(entry.key()))
            .map(|entry| *entry.key())
            .collect();

        for peer_id in peers_to_clear {
            log::info!(target: "ism", "[RESYNC-INIT] Clearing stale last_sent for peer {:?} (no corresponding ACK)", peer_id);
            tracker.last_sent.remove(&peer_id);
            needs_persist = true;
        }

        // Validate next_unique_id is not behind last_sent or last_acked.
        // This prevents message ID conflicts when state is partially loaded
        // (e.g., next_unique_id wasn't persisted but last_sent/last_acked was).
        for entry in tracker.last_sent.iter() {
            let peer_id = *entry.key();
            let last_sent_id = *entry.value();
            let min_next = last_sent_id + M::MessageId::one();

            let current_next = tracker.next_unique_id.get(&peer_id).map(|v| *v);
            if current_next.is_none() || current_next.unwrap() < min_next {
                log::info!(target: "ism", "[RESYNC-INIT] Updating next_unique_id[{:?}] from {:?} to {:?}",
                    peer_id, current_next, min_next);
                tracker.next_unique_id.insert(peer_id, min_next);
                needs_persist = true;
            }
        }

        // Also check against last_acked (in case last_sent was cleared but last_acked remains)
        for entry in tracker.last_acked.iter() {
            let peer_id = *entry.key();
            let last_acked_id = *entry.value();
            let min_next = last_acked_id + M::MessageId::one();

            let current_next = tracker.next_unique_id.get(&peer_id).map(|v| *v);
            if current_next.is_none() || current_next.unwrap() < min_next {
                log::info!(target: "ism", "[RESYNC-INIT] Updating next_unique_id[{:?}] from {:?} to {:?} (based on last_acked)",
                    peer_id, current_next, min_next);
                tracker.next_unique_id.insert(peer_id, min_next);
                needs_persist = true;
            }
        }

        if needs_persist {
            // Persist all modified state
            tracker
                .backend
                .store_value(
                    "last_sent",
                    &bincode2::serialize(&tracker.last_sent).unwrap(),
                )
                .await?;
            tracker
                .backend
                .store_value(
                    "next_unique_id",
                    &bincode2::serialize(&tracker.next_unique_id).unwrap(),
                )
                .await?;
        }

        Ok(tracker)
    }

    /// Records an acknowledgement, monotonically.
    ///
    /// `last_acked` is a high-water mark, and an ACK for an OLDER id must never
    /// move it backwards. Duplicate and out-of-order ACKs are normal traffic --
    /// a retransmission is acknowledged again, and nothing on this path
    /// promises ordering -- so an unconditional insert lets a late ACK re-open
    /// a window the sender has already closed, and `can_send` then re-sends
    /// messages the peer has long since received.
    ///
    /// This was always latent; re-ACKing duplicates made it routine rather
    /// than rare, which is how it surfaced.
    pub async fn update_ack(
        &self,
        peer_id: M::PeerId,
        msg_id: M::MessageId,
    ) -> Result<(), BackendError<M>> {
        // The Ref is confined to this statement: holding a dashmap read guard
        // across the insert below would deadlock.
        let stale = self
            .last_acked
            .get(&peer_id)
            .map(|current| msg_id <= *current)
            .unwrap_or(false);
        if stale {
            return Ok(());
        }
        self.last_acked.insert(peer_id, msg_id);
        self.probing.remove(&peer_id);
        self.backend
            .store_value(
                "last_acked",
                &bincode2::serialize(&self.last_acked).unwrap(),
            )
            .await
    }

    pub async fn mark_sent(
        &self,
        peer_id: M::PeerId,
        msg_id: M::MessageId,
    ) -> Result<(), BackendError<M>> {
        self.last_sent.insert(peer_id, msg_id);
        self.raise_sent_through(peer_id, msg_id);
        let entries: Vec<(&str, Vec<u8>)> = vec![
            ("last_sent", bincode2::serialize(&self.last_sent).unwrap()),
            (
                "sent_through",
                bincode2::serialize(&self.sent_through).unwrap(),
            ),
        ];
        self.backend.store_values_batched(&entries).await
    }

    pub async fn get_next_id(&self, peer_id: M::PeerId) -> Result<M::MessageId, BackendError<M>> {
        // Seeded, not zeroed. See `MessageMetadata::initial_message_id`: a
        // store loss that re-minted from zero had every message swallowed by
        // the receiver's surviving delivery frontier.
        let first = !self.next_unique_id.contains_key(&peer_id);
        let mut entry = self
            .next_unique_id
            .entry(peer_id)
            .or_insert_with(M::initial_message_id);
        let current = *entry;
        *entry = current + M::MessageId::one();
        drop(entry);
        // A store that was once behind may not know of a peer that knows this node.
        if first
            && current > M::MessageId::default()
            && self.settled.load(std::sync::atomic::Ordering::Relaxed)
        {
            self.record_vacated_through(peer_id, current - M::MessageId::one())
                .await?;
        }
        self.backend
            .store_value(
                "next_unique_id",
                &bincode2::serialize(&self.next_unique_id).unwrap(),
            )
            .await?;
        Ok(current)
    }

    /// Give back an id that was minted but never entered the outbound queue.
    ///
    /// `get_next_id` advances the counter and persists it BEFORE the caller
    /// knows whether the message will actually be stored. Every failure after
    /// that point -- backpressure refusal, a failed `store_outbound`, a
    /// rejected source/destination -- left a number that the receiver would
    /// wait for and never see. Ids are consumed in order, so the next real
    /// message arrives as `n+1` with `n` missing: the receiver holds it behind
    /// the gap, and delivery is strictly ordered, so it would wait until the
    /// missing id expired at the sender. One refused send would stall that
    /// peer until something closed the gap.
    ///
    /// Only the id at the head of the counter can be returned. If something
    /// else minted in between, `next_unique_id` has already moved past it and
    /// rewinding would hand the same number out twice -- a far worse failure
    /// than the gap. In that case this is a no-op and the gap stands.
    pub async fn release_unused_id(
        &self,
        peer_id: M::PeerId,
        message_id: M::MessageId,
    ) -> Result<(), BackendError<M>> {
        let released = {
            let mut entry = self.next_unique_id.entry(peer_id).or_default();
            // The compare and the set happen under the same entry guard, so a
            // concurrent `get_next_id` cannot slip between them.
            if *entry == message_id + M::MessageId::one() {
                *entry = message_id;
                true
            } else {
                false
            }
        };

        if !released {
            log::debug!(target: "ism", "Not reclaiming id {message_id} for peer {peer_id}: another send has already minted past it");
            return Ok(());
        }

        self.backend
            .store_value(
                "next_unique_id",
                &bincode2::serialize(&self.next_unique_id).unwrap(),
            )
            .await
    }

    pub fn can_send(&self, peer_id: &M::PeerId, msg_id: &M::MessageId) -> bool {
        let last_acked = self.last_acked.get(peer_id);
        let last_sent = self.last_sent.get(peer_id);

        match (last_acked, last_sent) {
            (None, None) => true,
            (None, Some(last_sent)) => *msg_id > *last_sent, // Allow newer messages even without first ACK
            (Some(last_acked), Some(last_sent)) => *msg_id > *last_acked && *msg_id > *last_sent,
            (Some(last_acked), None) => *msg_id > *last_acked,
        }
    }

    /// Whether this message is the next one deliverable from that peer.
    ///
    /// Delivery has to be gapless because acknowledgement is cumulative: an ACK
    /// for 5 retires 1..5 at the sender. Delivering 5 while 4 is still missing
    /// would acknowledge 4 and lose it.
    ///
    /// `None` for a peer means nothing has been delivered yet, and then the
    /// lowest id waiting from that peer starts the run — `first_pending`.
    ///
    /// It cannot guess zero. `send_raw_message` lets a caller choose the id, and
    /// a sender resuming with a persisted `next_unique_id` against a receiver
    /// whose store was cleared begins wherever it left off. Demanding zero
    /// would hold every such message for ever.
    ///
    /// Accepting the lowest pending is only safe because a sender may not open
    /// its window until it has an acknowledgement from this peer — see
    /// SEND_WINDOW. Until then exactly one message is in flight, so "the lowest
    /// pending" and "the start of the run" are the same id and no gap can hide
    /// beneath it. Were the window open first, losing the true first message
    /// would make the second one look like the start, and acknowledging it
    /// would cumulatively retire the one that was lost.
    pub fn is_next_deliverable(
        &self,
        peer_id: &M::PeerId,
        msg_id: &M::MessageId,
        first_pending: bool,
    ) -> bool {
        match self.last_delivered.get(peer_id) {
            Some(frontier) => *msg_id == *frontier + M::MessageId::one(),
            None => first_pending && !self.in_doubt.contains_key(peer_id),
        }
    }

    /// Whether acknowledging this id would claim anything not yet delivered.
    ///
    /// The duplicate-ACK paths need this as much as the delivery path does: a
    /// message that arrives twice while a lower one is missing must not be
    /// acknowledged just because it is a duplicate.
    pub fn safe_to_ack(&self, peer_id: &M::PeerId, msg_id: &M::MessageId) -> bool {
        match self.last_delivered.get(peer_id) {
            Some(frontier) => *msg_id <= *frontier,
            None => false,
        }
    }

    /// Have we already accepted this message, without recording anything?
    ///
    /// `mark_received` answers the same question but records the answer as a
    /// side effect, which forces callers to commit to "received" BEFORE they
    /// have stored the message. Separating the read lets the store happen first,
    /// so a failed store leaves nothing claiming the message arrived.
    pub fn has_received(&self, peer_id: M::PeerId, msg_id: M::MessageId) -> bool {
        self.received_messages.contains_key(&(peer_id, msg_id))
            || self.has_delivered.contains_key(&(peer_id, msg_id))
    }

    /// Record that a message arrived: the receipt (which is both the dedup
    /// record) and the per-peer high-water mark, in
    /// ONE store round trip.
    ///
    /// These were two calls, `mark_received` then `update_last_received_from`,
    /// each serializing its own map and awaiting its own acknowledgement. That
    /// is two round trips per arriving message, inline in the single sequential
    /// listener -- and each is a five-second window in which one lost response
    /// freezes ALL inbound processing, ACKs included, so the senders retransmit
    /// into a receiver that has stopped reading.
    ///
    /// Returns whether this is the first time the message has been seen, which
    /// is what the caller uses to decide between delivering and re-ACKing.
    pub async fn record_arrival(
        &self,
        peer_id: M::PeerId,
        msg_id: M::MessageId,
    ) -> Result<bool, BackendError<M>> {
        if self.received_messages.contains_key(&(peer_id, msg_id))
            || self.has_delivered.contains_key(&(peer_id, msg_id))
        {
            return Ok(false);
        }

        let _ = self
            .received_messages
            .insert((peer_id, msg_id), platform_timestamp_secs());
        self.drop_lru_if_full();

        // Only the maps that actually changed are written. The high-water mark
        // moves only forwards, exactly as it did when it was its own call.
        let advances_high_water = match self.last_received_from.get(&peer_id) {
            Some(current) => msg_id > *current,
            None => true,
        };
        if advances_high_water {
            self.last_received_from.insert(peer_id, msg_id);
        }

        let mut entries: Vec<(&str, Vec<u8>)> = vec![(
            "received_messages",
            bincode2::serialize(&self.received_messages).unwrap(),
        )];
        if advances_high_water {
            entries.push((
                "last_received_from",
                bincode2::serialize(&self.last_received_from).unwrap(),
            ));
        }

        self.backend.store_values_batched(&entries).await?;
        Ok(true)
    }

    pub async fn mark_received(
        &self,
        peer_id: M::PeerId,
        msg_id: M::MessageId,
    ) -> Result<bool, BackendError<M>> {
        if self.received_messages.contains_key(&(peer_id, msg_id)) {
            return Ok(false);
        }

        if self.has_delivered.contains_key(&(peer_id, msg_id)) {
            return Ok(false);
        }

        let _ = self
            .received_messages
            .insert((peer_id, msg_id), platform_timestamp_secs());
        self.drop_lru_if_full();
        self.backend
            .store_value(
                "received_messages",
                &bincode2::serialize(&self.received_messages).unwrap(),
            )
            .await?;
        Ok(true)
    }

    pub fn drop_lru_if_full(&self) {
        fn safe_to_ack_key<M: MessageMetadata, B: Backend<M>>(
            tracker: &MessageTracker<M, B>,
            key: &(M::PeerId, M::MessageId),
        ) -> bool {
            tracker.safe_to_ack(&key.0, &key.1)
        }

        while self.received_messages.len() > MAX_MAP_SIZE {
            // NOT simply the oldest.
            //
            // Prefer an entry whose message has already been delivered. A
            // receipt for a message still HELD behind a gap is what stops its
            // retransmissions being stored again; a delivered one is covered
            // by the durable frontier (`safe_to_ack`), which reads a different
            // map, so iterating this one stays safe.
            let delivered_victim = self
                .received_messages
                .iter()
                .filter(|entry| safe_to_ack_key(self, entry.key()))
                .min_by_key(|entry| *entry.value())
                .map(|entry| *entry.key());

            let victim = match delivered_victim {
                Some(key) => key,
                None => {
                    // Every entry is still held. Memory must stay bounded, so
                    // the oldest goes -- and that should not pass in silence.
                    log::warn!(target: "ism", "received_messages is at its ceiling and NOTHING in it has been delivered; evicting the receipt of a held message, so its retransmission will be stored again");
                    match self
                        .received_messages
                        .iter()
                        .min_by_key(|v| *v.value())
                        .map(|v| *v.key())
                    {
                        Some(key) => key,
                        None => break,
                    }
                }
            };
            let _ = self.received_messages.remove(&victim);
        }
        // Same ceiling for the delivered set. It was insert-only, so a tab that
        // stayed open accumulated one entry per message ever received; the
        // durable frontier is the authority, so an eviction costs a fallback to
        // the check that was always correct.
        while self.has_delivered.len() > MAX_MAP_SIZE {
            let oldest = self
                .has_delivered
                .iter()
                .min_by_key(|v| *v.value())
                .map(|v| *v.key());
            match oldest {
                Some(key) => {
                    let _ = self.has_delivered.remove(&key);
                }
                None => break,
            }
        }
    }

    /// Clears the last_sent entry for a peer, allowing messages to be resent.
    /// This is used during resync when we detect that a peer never received our message.
    pub async fn clear_last_sent(&self, peer_id: &M::PeerId) -> Result<(), BackendError<M>> {
        if self.last_sent.remove(peer_id).is_some() {
            log::info!(target: "ism", "[RESYNC] Cleared last_sent for peer {:?}, allowing resend", peer_id);
            self.backend
                .store_value("last_sent", &bincode2::serialize(&self.last_sent).unwrap())
                .await?;
        }
        Ok(())
    }

    /// Gets the last message ID received from a specific peer (for resync)
    pub fn get_last_received_from(&self, peer_id: &M::PeerId) -> Option<M::MessageId> {
        self.last_received_from.get(peer_id).map(|v| *v)
    }

    /// Updates the last received message ID from a peer
    pub async fn update_last_received_from(
        &self,
        peer_id: M::PeerId,
        msg_id: M::MessageId,
    ) -> Result<(), BackendError<M>> {
        // Only update if this is a higher message ID
        let should_update = match self.last_received_from.get(&peer_id) {
            Some(current) => msg_id > *current,
            None => true,
        };

        if should_update {
            self.last_received_from.insert(peer_id, msg_id);
            self.backend
                .store_value(
                    "last_received_from",
                    &bincode2::serialize(&self.last_received_from).unwrap(),
                )
                .await?;
        }
        Ok(())
    }

    // Sync all states to the backend
    pub async fn sync_backend(&self) -> Result<(), BackendError<M>> {
        // ONE round trip for all five maps, not five.
        //
        // This is called on the ACK path and on the delivery path, i.e. for
        // ordinary traffic, and it ran inline in the single sequential
        // listener. Five sequential `store_value` awaits is five separate
        // five-second `wait_for_response` windows per call: one lost response
        // froze ALL inbound processing -- ACKs included -- and the senders
        // began retransmitting into a receiver that had stopped reading. The
        // maps were also written one at a time, so a failure partway through
        // left the persisted set inconsistent with itself.
        let entries: Vec<(&str, Vec<u8>)> = vec![
            ("last_acked", bincode2::serialize(&self.last_acked).unwrap()),
            ("last_sent", bincode2::serialize(&self.last_sent).unwrap()),
            (
                "next_unique_id",
                bincode2::serialize(&self.next_unique_id).unwrap(),
            ),
            (
                "received_messages",
                bincode2::serialize(&self.received_messages).unwrap(),
            ),
            (
                "last_received_from",
                bincode2::serialize(&self.last_received_from).unwrap(),
            ),
        ];
        self.backend.store_values_batched(&entries).await
    }
}

#[cfg(all(test, feature = "testing"))]
mod tests {
    use super::MessageTracker;
    use crate::testing::{InMemoryBackend, TestMessage};
    use std::sync::Arc;

    const ALICE: usize = 1;

    async fn tracker() -> MessageTracker<TestMessage, InMemoryBackend<TestMessage>> {
        MessageTracker::new(Arc::new(InMemoryBackend::<TestMessage>::new()))
            .await
            .expect("tracker")
    }

    /// A late ACK for an older id must not move the high-water mark backwards.
    ///
    /// This is the hazard re-ACKing duplicates introduces: every retransmission
    /// now produces an acknowledgement, so an old ACK arriving after a newer
    /// one stops being rare. `can_send` gates on `msg_id > last_acked`, so a
    /// regressed mark re-opens a window the sender has already closed and it
    /// re-sends messages the peer received long ago.
    #[citadel_io::tokio::test]
    async fn an_out_of_order_ack_does_not_regress_the_high_water_mark() {
        let tracker = tracker().await;

        tracker.update_ack(ALICE, 5).await.expect("ack 5");
        tracker
            .update_ack(ALICE, 2)
            .await
            .expect("the late duplicate");

        assert!(
            !tracker.can_send(&ALICE, &3),
            "a stale ACK must not make an already-acknowledged id sendable again"
        );
        assert!(
            tracker.can_send(&ALICE, &6),
            "ids beyond the mark must still be sendable"
        );
    }

    /// The guard must not block genuine progress.
    #[citadel_io::tokio::test]
    async fn a_newer_ack_still_advances_the_mark() {
        let tracker = tracker().await;

        tracker.update_ack(ALICE, 2).await.expect("ack 2");
        tracker.update_ack(ALICE, 5).await.expect("ack 5");

        assert!(!tracker.can_send(&ALICE, &5), "5 is acknowledged");
        assert!(tracker.can_send(&ALICE, &6), "6 is past the mark");
    }
}

#[cfg(all(test, feature = "testing"))]
mod bounded_maps_tests {
    use super::*;
    use crate::testing::{InMemoryBackend, TestMessage};

    const PEER: usize = 1;

    async fn tracker() -> MessageTracker<TestMessage, InMemoryBackend<TestMessage>> {
        MessageTracker::new(Arc::new(InMemoryBackend::<TestMessage>::new()))
            .await
            .expect("tracker")
    }

    /// `has_delivered` was insert-only: one entry per message, for the life of
    /// the process. In a browser tab that stays open for a working day that is
    /// every message ever received, in a set nothing removed from — while its
    /// sibling in this struct, `received_messages`, is
    /// capped by `drop_lru_if_full`.
    ///
    /// Evicting is safe because the set is a fast path, not the authority: the
    /// durable `last_delivered` frontier is what `safe_to_ack` consults, and the
    /// inbound path says so — "asked of the DURABLE frontier rather than the
    /// in-memory `has_delivered` set, because that set does not survive a
    /// restart". An eviction costs a fallback to the check that was always
    /// correct.
    #[citadel_io::tokio::test]
    async fn the_delivered_set_is_capped() {
        let tracker = tracker().await;

        for id in 0..(MAX_MAP_SIZE * 3) {
            tracker.has_delivered.insert((PEER, id), id as u64);
            tracker.drop_lru_if_full();
        }

        assert!(
            tracker.has_delivered.len() <= MAX_MAP_SIZE + 1,
            "the delivered set holds {} entries after {} messages; nothing bounds \
             it and a long-lived tab accumulates one per message ever received",
            tracker.has_delivered.len(),
            MAX_MAP_SIZE * 3
        );
    }

    /// The opposite failure: evicting the NEWEST would make the fast path
    /// useless exactly when it matters — a duplicate arriving close behind its
    /// original — and the cap assertion above cannot tell the two apart.
    #[citadel_io::tokio::test]
    async fn it_evicts_by_age_and_keeps_the_recent() {
        let tracker = tracker().await;

        for id in 0..(MAX_MAP_SIZE * 2) {
            tracker.has_delivered.insert((PEER, id), id as u64);
            tracker.drop_lru_if_full();
        }

        let newest = MAX_MAP_SIZE * 2 - 1;
        assert!(
            tracker.has_delivered.contains_key(&(PEER, newest)),
            "the most recently delivered id was evicted, so a duplicate arriving \
             straight after its original misses the fast path"
        );
        assert!(
            !tracker.has_delivered.contains_key(&(PEER, 0)),
            "the oldest id survived, so eviction is not by age"
        );
    }
}

#[cfg(test)]
mod init_reads_what_it_needs {
    //! A tracker that cannot read what is pending must not decide what was delivered.
    //!
    //! `MessageTracker::new` seeds its delivery frontier from `last_received_from`,
    //! but ONLY for peers with nothing still pending inbound — for those, everything
    //! received was delivered by definition. The comment on that seed is explicit
    //! that this is the one case where it is provably true.
    //!
    //! `get_pending_inbound().await.unwrap_or_default()` broke exactly that. A
    //! FAILED query yielded an empty vec, which reads as "no peer has anything
    //! pending", so the seed was applied to every peer. A message that had been
    //! received but not yet delivered was then claimed as delivered — ACKed,
    //! cleared, and never retransmitted. Silent loss, from an error nobody saw.

    use super::MessageTracker;
    use crate::testing::TestMessage;
    use crate::{Backend, BackendError};
    use async_trait::async_trait;
    use std::sync::Arc;

    /// Reads fail; everything else is fine. Narrow on purpose: a backend that
    /// failed everything would refuse construction for several reasons at once,
    /// and this asserts which one.
    struct PendingInboundUnreadable;

    #[async_trait]
    impl Backend<TestMessage> for PendingInboundUnreadable {
        async fn get_pending_inbound(&self) -> Result<Vec<TestMessage>, BackendError<TestMessage>> {
            Err(BackendError::StorageError("backend unavailable".into()))
        }
        async fn get_pending_outbound(
            &self,
        ) -> Result<Vec<TestMessage>, BackendError<TestMessage>> {
            Ok(Vec::new())
        }
        async fn store_outbound(&self, _: TestMessage) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn store_inbound(&self, _: TestMessage) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn clear_message_inbound(
            &self,
            _: usize,
            _: usize,
        ) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn clear_message_outbound(
            &self,
            _: usize,
            _: usize,
        ) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn store_values_batched(
            &self,
            _: &[(&str, Vec<u8>)],
        ) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn clear_messages_outbound(
            &self,
            _: usize,
            _: &[usize],
        ) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn get_queued(
            &self,
            _: crate::QueueKind,
        ) -> Result<Vec<crate::Queued<TestMessage>>, BackendError<TestMessage>> {
            Ok(Vec::new())
        }
        async fn commit_inbound(
            &self,
            _: usize,
            _: &[usize],
            _: &[(&str, Vec<u8>)],
        ) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn store_value(&self, _: &str, _: &[u8]) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn load_value(&self, _: &str) -> Result<Option<Vec<u8>>, BackendError<TestMessage>> {
            Ok(None)
        }
    }

    /// The same backend with the read working, as the control.
    struct AllReadable;

    #[async_trait]
    impl Backend<TestMessage> for AllReadable {
        async fn get_pending_inbound(&self) -> Result<Vec<TestMessage>, BackendError<TestMessage>> {
            Ok(Vec::new())
        }
        async fn get_pending_outbound(
            &self,
        ) -> Result<Vec<TestMessage>, BackendError<TestMessage>> {
            Ok(Vec::new())
        }
        async fn store_outbound(&self, _: TestMessage) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn store_inbound(&self, _: TestMessage) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn clear_message_inbound(
            &self,
            _: usize,
            _: usize,
        ) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn clear_message_outbound(
            &self,
            _: usize,
            _: usize,
        ) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn store_values_batched(
            &self,
            _: &[(&str, Vec<u8>)],
        ) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn clear_messages_outbound(
            &self,
            _: usize,
            _: &[usize],
        ) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn get_queued(
            &self,
            _: crate::QueueKind,
        ) -> Result<Vec<crate::Queued<TestMessage>>, BackendError<TestMessage>> {
            Ok(Vec::new())
        }
        async fn commit_inbound(
            &self,
            _: usize,
            _: &[usize],
            _: &[(&str, Vec<u8>)],
        ) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn store_value(&self, _: &str, _: &[u8]) -> Result<(), BackendError<TestMessage>> {
            Ok(())
        }
        async fn load_value(&self, _: &str) -> Result<Option<Vec<u8>>, BackendError<TestMessage>> {
            Ok(None)
        }
    }

    #[citadel_io::tokio::test]
    async fn a_tracker_that_cannot_read_what_is_pending_refuses() {
        let result = MessageTracker::new(Arc::new(PendingInboundUnreadable)).await;

        assert!(
            result.is_err(),
            "a failed pending-inbound read was treated as 'nothing is pending', which \
             seeds the delivery frontier for every peer and drops undelivered messages"
        );
    }

    #[citadel_io::tokio::test]
    async fn but_a_readable_backend_still_starts() {
        // The control. Refusing construction unconditionally would satisfy the
        // test above and stop the messenger from ever starting.
        let result = MessageTracker::new(Arc::new(AllReadable)).await;

        assert!(
            result.is_ok(),
            "an empty but READABLE backend must still start"
        );
    }
}
