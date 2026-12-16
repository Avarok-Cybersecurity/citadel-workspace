//! A device that is behind (behind.rs) catching up: once its stream has emptied, which only its
//! acknowledging everything in it does, what it is owed is queued after, oldest first, from the
//! fan-out record that kept those messages for it.

use crate::fanout::{Change, FanoutBook};
use crate::local_delivery::LocalDelivery;
use crate::{
    Backend, MessageMetadata, NetworkError, QueueLimitKind, UnderlyingSessionTransport, ILM,
};
use serde::{Deserialize, Serialize};

impl<M, B, L, N> ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    /// The refusal a device that is behind stands for: no copy goes in its stream until it has
    /// caught up, so the stream never has a hole in the middle.
    pub(super) fn still_behind(&self, device: M::PeerId, contents: M::Contents) -> NetworkError<M> {
        let local = self.network.local_id();
        NetworkError::QueueFull {
            limit: QueueLimitKind::PerPeer,
            queued: self.limits.max_pending_per_peer(),
            message: M::construct_from_parts(local, device, M::MessageId::default(), contents),
        }
    }

    /// On reading the record back (behind.rs: which devices are behind is not stored): each
    /// listed device a record lacks is behind and owed it, in the order sent, before anything can
    /// let go of a record it was owed.
    pub(super) fn owe_what_is_lacking(&self, book: &mut FanoutBook<M>) {
        let local = self.network.local_id();
        let cap = self.limits.max_pending_per_peer();
        for change in book.plan(|a| self.delivery.directory.devices_of(a), local) {
            if let Change::Join { serial, device } = change {
                book.behind.missed(device, serial, cap);
            }
        }
    }

    /// Queues what each device that is behind is owed, once its stream has emptied, and forgets
    /// a device its account no longer lists.
    pub(super) async fn catch_up(&self, next: &mut FanoutBook<M>) {
        let behind = next.behind.behind();
        if behind.is_empty() {
            return;
        }
        let pending = match self.backend.get_pending_outbound().await {
            Ok(pending) => pending,
            Err(e) => {
                log::error!(target: "ism", "[ILM-FANOUT] the queue could not be read; devices that are behind wait: {e:?}");
                return;
            }
        };
        for device in behind {
            let listed = self
                .delivery
                .directory
                .devices_of(&M::account_of(&device))
                .map(|devices| devices.contains(&device));
            if listed == Some(false) {
                next.behind.forget(&device);
                log::info!(target: "ism", "[ILM-FANOUT] {device} left its account's roster; nothing is owed to it");
                continue;
            }
            if pending.iter().any(|m| m.destination_id() == device) {
                continue;
            }
            let owed = next
                .behind
                .gap(&device)
                .map(|g| g.owed.clone())
                .unwrap_or_default();
            let mut caught_up = true;
            for serial in owed {
                let Some(record) = next.record(serial) else {
                    next.behind.repaid(&device, serial);
                    continue;
                };
                let contents = record.message.contents().clone();
                match self.enqueue(device, contents, None).await {
                    Ok(id) => {
                        next.joined(serial, device, id);
                        next.behind.repaid(&device, serial);
                    }
                    Err(e) => {
                        log::warn!(target: "ism", "[ILM-FANOUT] {device} is catching up; message #{serial} waits: {e:?}");
                        caught_up = false;
                        break;
                    }
                }
            }
            if caught_up {
                if let Some(gap) = next.behind.forget(&device) {
                    if gap.lost > 0 {
                        log::warn!(target: "ism", "[ILM-FANOUT] {device} is caught up; {} earlier messages to it were not kept while it was away", gap.lost);
                    } else {
                        log::info!(target: "ism", "[ILM-FANOUT] {device} is caught up");
                    }
                }
            }
        }
    }
}
