//! Lifecycle of a peer connection's UDP transport.
//!
//! The SDK offers the UDP channel exactly once per peer connection, and
//! dropping its receive half tears the path down at the protocol level (its
//! Drop sends DisconnectUDP). Every transition below therefore either keeps the
//! halves reachable or deliberately declares the path gone — "accidentally
//! consumed" is not a representable state.
//!
//! "Per peer CONNECTION", not per peer. A simultaneous connect makes two of
//! them — `connect.rs` installs the initiator's offer and `PeerChannelCreated`
//! then arrives carrying a DIFFERENT channel, which its own comment records:
//! "this PeerChannelCreated event may carry a DIFFERENT channel that also needs
//! its stream consumed". Two sessions in one browser produce exactly that
//! shape, because the auto-connect service has both sides initiate.
//!
//! `Pending` therefore holds every outstanding offer, each named by the peer
//! connection that made it (tagged_offer.rs), and the open races only those of
//! the connection the peer is reached by. It once held one offer, and each new
//! one overwrote the last; then all of them in a plain list, where the channel
//! of a connection that had ended could win the race.

use super::tagged_offer::{OfConnection, Offers};
use citadel_sdk::prelude::{OutboundUdpSender, PeerChannelRecvHalf, Ratchet, UdpChannel};
use tokio::sync::oneshot::{self, Receiver as OneshotReceiver};

/// Where a peer connection's UDP transport currently lives.
///
/// This is a lifecycle, not a cache: states only move under the server
/// connection map's write lock, and the open handler's generation check decides
/// races between an awaited open and a close.
pub enum UdpState<R: Ratchet> {
    /// Offers the SDK has not yet delivered on, each with its connection.
    Pending(Offers<UdpChannel<R>>),
    /// A first open is mid-await on its offers. Kept distinct from `Lent` so a
    /// concurrent open reports "in progress" instead of the misleading
    /// "UdpMode disabled", and so a raced close knows an open may still land.
    /// `late` takes a channel the SDK restores meanwhile into that open's race;
    /// `arrived` keeps the offers made meanwhile (the peer dialled again under the open).
    Opening {
        late: LateOffer<UdpChannel<R>>,
        arrived: Offers<UdpChannel<R>>,
    },
    /// Split halves parked between calls, ready for the next open with no wait, and the
    /// connection whose channel they are. `spare` holds the offers kept beside the call they
    /// came back from: they wait beside the halves, and take over if the halves end
    /// ([`UdpState::without_unusable_halves`]). A hang-up once gave them the halves' place,
    /// dropping a live channel for an offer that never delivered, so no second call started.
    Idle {
        tx: OutboundUdpSender,
        rx: PeerChannelRecvHalf<R>,
        connection: OfConnection,
        spare: Offers<UdpChannel<R>>,
    },
    /// The receive half is inside a live session's pump. The send half is
    /// retained here (it is Clone) so the pair can be re-parked on close.
    /// `spare` holds the offers the call did not take, and any made while it runs (a link
    /// dialled again under the call). The connection is the session's (`MediaSession::binding`).
    Lent {
        tx: OutboundUdpSender,
        spare: Offers<UdpChannel<R>>,
    },
    /// No usable UDP path: the peer connected with UdpMode disabled, every offer
    /// was withdrawn, or the stream ended. Not terminal: the next open re-dials
    /// the link with UDP (requests/media/redial.rs), and the fresh handshake
    /// installs a new `Pending`.
    Unavailable,
}

/// A channel that arrives while an open waits, handed into that open's race.
///
/// A route that falls back and recovers mid-open makes the SDK restore the UDP channel, and the
/// restored one is the live one: the open's own offers belong to the route that ended. With no
/// way to reach the waiting open the restored channel was dropped, and dropping a channel tears
/// its path down, so the open timed out on dead offers and the next call found nothing at all.
pub struct LateOffer<T>(Option<oneshot::Sender<T>>);

impl<T> LateOffer<T> {
    /// No open waits for one (a transient `Opening` held under the lock alone).
    pub fn none() -> Self {
        Self(None)
    }

    /// A slot, and the receiver the open races beside its offers.
    pub fn armed() -> (Self, OneshotReceiver<T>) {
        let (tx, rx) = oneshot::channel();
        (Self(Some(tx)), rx)
    }

    /// Hands `value` to the waiting open, or gives it back when none waits on this slot (or it
    /// was already handed one, or the open has finished).
    pub fn deliver(&mut self, value: T) -> Result<(), T> {
        match self.0.take() {
            Some(tx) => tx.send(value),
            None => Err(value),
        }
    }
}

impl<R: Ratchet> UdpState<R> {
    /// `Opening` with no open waiting on a late channel.
    pub fn opening() -> Self {
        Self::Opening {
            late: LateOffer::none(),
            arrived: Offers::default(),
        }
    }

    pub fn from_optional_channel(
        connection: OfConnection,
        udp_rx: Option<OneshotReceiver<UdpChannel<R>>>,
    ) -> Self {
        match udp_rx {
            Some(rx) => Self::Pending(Offers::one(connection, rx)),
            None => Self::Unavailable,
        }
    }

    /// Record `connection`'s offer of a UDP channel, `connection` being the one this peer is
    /// now reached by. Says how many offers of connections it replaced were discarded.
    ///
    /// Whatever the state, the offer is kept with its connection and never replaces one of the
    /// same connection: a simultaneous connect hands the agent the same connection twice, and
    /// keeping only one of its offers made every call to that peer fail. A live call keeps the
    /// channel it has and the offer waits beside it; an open mid-await keeps its marker and the
    /// offer waits for its commit. Parked halves give way: a new offer means a new handshake.
    pub fn offer(&mut self, connection: OfConnection, rx: OneshotReceiver<UdpChannel<R>>) -> usize {
        let held = match self {
            Self::Pending(offers) | Self::Lent { spare: offers, .. } => offers,
            Self::Opening { arrived, .. } => arrived,
            Self::Idle { .. } => {
                let Self::Idle { spare, .. } = std::mem::replace(self, Self::Unavailable) else {
                    unreachable!("matched Idle above")
                };
                *self = Self::Pending(spare);
                let Self::Pending(offers) = self else {
                    unreachable!("set to Pending above")
                };
                offers
            }
            Self::Unavailable => {
                *self = Self::Pending(Offers::one(connection, rx));
                return 0;
            }
        };
        held.push(connection, rx);
        held.keep_only(connection)
    }

    /// What an open to a peer reached by `connection` finds: parked halves that cannot carry
    /// its call (their channel ended while parked, or they are another connection's) give way
    /// to the offers kept beside them that are `connection`'s, or to no path at all.
    pub fn without_unusable_halves(self, connection: OfConnection) -> Self {
        match self {
            Self::Idle {
                tx,
                connection: parked,
                mut spare,
                ..
            } if super::ended(&tx) || !super::belongs(parked, connection) => {
                spare.keep_only(connection);
                Self::after_channel_ended(spare)
            }
            state => state,
        }
    }

    /// The state once a call's channel has ended: its spare offers to race, or no path at all.
    pub fn after_channel_ended(spare: Offers<UdpChannel<R>>) -> Self {
        if spare.is_empty() {
            Self::Unavailable
        } else {
            Self::Pending(spare)
        }
    }

    /// How many offers are outstanding. Test seam.
    #[cfg(test)]
    pub fn pending_offers(&self) -> usize {
        match self {
            Self::Pending(offers)
            | Self::Lent { spare: offers, .. }
            | Self::Idle { spare: offers, .. } => offers.len(),
            Self::Opening { arrived, .. } => arrived.len(),
            _ => 0,
        }
    }
}

#[cfg(test)]
#[path = "udp_state_tests.rs"]
mod tests;
