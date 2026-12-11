//! The passage of time: expiry and retries.

use super::send::Outcome;
use super::{Clock, Entropy, Messenger};
use crate::ids::{DeviceId, MessageId};
use crate::outbox::OutboxStore;
use crate::path::{PeerPath, ServerPath};
use crate::state::{AccountState, DeviceCrypto};
use alloc::string::String;
use alloc::vec::Vec;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    /// Tried again, with this result.
    Retried {
        device: DeviceId,
        id: MessageId,
        outcome: Outcome,
    },
    /// Its TTL passed before the device acknowledged it. The sender is told,
    /// and a tombstone takes its place in the stream. The device may still
    /// have it, if only the ack was lost.
    Expired { device: DeviceId, id: MessageId },
    /// The durable store refused a change the outbox made.
    StoreFailed { why: String },
    /// Owed acks could not be sealed; they stay owed.
    AckFailed(super::ack::AckError),
}

impl<S, P, A, C, K, O> Messenger<S, P, A, C, K, O>
where
    S: ServerPath,
    P: PeerPath,
    A: AccountState,
    C: DeviceCrypto,
    K: Clock + Entropy,
    O: OutboxStore,
{
    /// Send owed acks, expire what has outlived its TTL, then try again whatever is due,
    /// including everything on hold: a path may have come up since.
    pub async fn tick(&mut self) -> Vec<Event> {
        let now = self.env.now();
        let mut events = Vec::new();
        if let Err(e) = self.flush_acks().await {
            events.push(Event::AckFailed(e));
        }
        for (id, entry) in self.outbox.expire(now) {
            if let Err(why) = self.store.put(&entry).await {
                events.push(Event::StoreFailed { why });
            }
            events.push(Event::Expired {
                device: entry.key().0,
                id,
            });
        }
        for key in self.outbox.due(now) {
            let Some(id) = self.outbox.get(&key).map(|e| e.env.header.id) else {
                continue;
            };
            if let Some(outcome) = self.dispatch(key).await {
                events.push(Event::Retried {
                    device: key.0,
                    id,
                    outcome,
                });
            }
        }
        events
    }
}
