//! Offers of a UDP channel, each named by the peer connection that made it.
//!
//! The SDK offers one UDP channel per peer connection, and a peer has several over time: a link
//! that ended and was dialled again, a crossed dial, a route that fell back and returned. The
//! offers used to sit in a plain list and an open took the first to deliver. Nothing in the list
//! said which connection an offer was of, so an open could start a call on the channel of a
//! connection the peer no longer used, while the peer's agent did the same in reverse: both
//! ends sending, neither receiving, and messages between them fine (they go by `peer.instance`).
//!
//! An offer now cannot be stored without its connection, and an open asks for the offers OF a
//! connection: the one its messages go by. An offer of any other connection is not a candidate,
//! whatever it delivers and however soon. docs/plans/connection-identity-2-invariants.md, A1.
//!
//! This file is the one place offers are raced (scripts/check-media-selects-by-id.mjs).

use crate::kernel::reconnect::instance::Instance;
use tokio::sync::oneshot::Receiver as OneshotReceiver;

/// The peer connection an offer, a channel or a call belongs to: the SDK's `connection_id()`,
/// the same value at both peers. `None` from an SDK that names none.
pub type OfConnection = Option<Instance>;

/// Whether something of connection `tag` belongs to the connection that is `current`.
///
/// Equal names, and nothing else. Two unnamed ones cannot be told apart and are taken as the
/// same, as every channel was before connections were named; a named one never belongs to an
/// unnamed one or the reverse, since one of the two is then certainly from another connection.
pub fn belongs(tag: OfConnection, current: OfConnection) -> bool {
    tag == current
}

struct TaggedOffer<T> {
    connection: OfConnection,
    rx: OneshotReceiver<T>,
}

/// The outstanding offers for one peer.
pub struct Offers<T> {
    offers: Vec<TaggedOffer<T>>,
    superseded: u64,
}

impl<T> Default for Offers<T> {
    fn default() -> Self {
        Self {
            offers: Vec::new(),
            superseded: 0,
        }
    }
}

impl<T> Offers<T> {
    pub fn one(connection: OfConnection, rx: OneshotReceiver<T>) -> Self {
        let mut offers = Self::default();
        offers.push(connection, rx);
        offers
    }

    pub fn push(&mut self, connection: OfConnection, rx: OneshotReceiver<T>) {
        self.offers.push(TaggedOffer { connection, rx });
    }

    /// Takes every offer of `other` into this set.
    pub fn absorb(&mut self, other: Self) {
        self.superseded += other.superseded;
        self.offers.extend(other.offers);
    }

    pub fn is_empty(&self) -> bool {
        self.offers.is_empty()
    }

    pub fn len(&self) -> usize {
        self.offers.len()
    }

    /// How many offers were discarded for being of a connection that had been replaced.
    pub fn superseded(&self) -> u64 {
        self.superseded
    }

    /// How many offers are of `current`.
    pub fn of(&self, current: OfConnection) -> usize {
        self.offers
            .iter()
            .filter(|offer| belongs(offer.connection, current))
            .count()
    }

    /// Discards the offers of every connection but `current`, and says how many went. Dropping
    /// one ends the channel it would have delivered, which is right: its connection is not the
    /// one this peer is reached by.
    pub fn keep_only(&mut self, current: OfConnection) -> usize {
        let before = self.offers.len();
        self.offers
            .retain(|offer| belongs(offer.connection, current));
        let dropped = before - self.offers.len();
        self.superseded += dropped as u64;
        dropped
    }

    /// The first of `current`'s offers to deliver something `usable` makes use of, as what it
    /// made. `None` once every one of them is withdrawn or delivered something that was not.
    ///
    /// Offers of other connections are discarded first and never raced. A withdrawn offer (its
    /// sender dropped) does not end the race for the others. What `usable` turns down is dropped
    /// and the race goes on. Awaited through `&mut`, so on a timeout the offers that have not
    /// delivered stay for the next open.
    pub async fn first_usable_of<U>(
        &mut self,
        current: OfConnection,
        mut usable: impl FnMut(T) -> Option<U>,
    ) -> Option<U> {
        self.keep_only(current);
        while !self.offers.is_empty() {
            let waiting = self.offers.iter_mut().map(|offer| &mut offer.rx);
            let (result, index, _) = futures::future::select_all(waiting).await;
            self.offers.remove(index);
            if let Some(taken) = result.ok().and_then(&mut usable) {
                return Some(taken);
            }
        }
        None
    }
}

#[cfg(test)]
#[path = "tagged_offer_tests.rs"]
mod tests;
