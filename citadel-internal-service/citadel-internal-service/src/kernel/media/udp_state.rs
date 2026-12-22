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
//! `Pending` therefore holds EVERY outstanding offer and the open races them.
//! It used to hold one and each new offer overwrote the last, so when the
//! surviving connection was not the one whose offer was kept, the receiver
//! never fired and the open failed with "no UDP channel within 5s" — every
//! time, for that topology.

use citadel_sdk::prelude::{OutboundUdpSender, PeerChannelRecvHalf, Ratchet, UdpChannel};
use tokio::sync::oneshot::{self, Receiver as OneshotReceiver};

/// Where a peer connection's UDP transport currently lives.
///
/// This is a lifecycle, not a cache: states only move under the server
/// connection map's write lock, and the open handler's generation check decides
/// races between an awaited open and a close.
pub enum UdpState<R: Ratchet> {
    /// Offers the SDK has not yet delivered on; the first open races all of
    /// them. More than one exists whenever a simultaneous connect produced more
    /// than one peer connection — see the module header.
    Pending(Vec<OneshotReceiver<UdpChannel<R>>>),
    /// A first open is mid-await on the oneshot. Kept distinct from `Lent` so a
    /// concurrent open reports "in progress" instead of the misleading
    /// "UdpMode disabled", and so a raced close knows an open may still land.
    /// `late` takes a channel the SDK restores meanwhile into that open's race.
    Opening { late: LateOffer<UdpChannel<R>> },
    /// Split halves parked between calls, ready for the next open with no wait.
    Idle {
        tx: OutboundUdpSender,
        rx: PeerChannelRecvHalf<R>,
    },
    /// The receive half is inside a live session's pump. The send half is
    /// retained here (it is Clone) so the pair can be re-parked on close.
    /// `spare` holds the offers the call did not take, and any made while it runs (a link
    /// dialled again under the call): if the call's channel ends, the next open races them
    /// instead of finding nothing (live_offer.rs).
    Lent {
        tx: OutboundUdpSender,
        spare: Vec<OneshotReceiver<UdpChannel<R>>>,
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
        }
    }

    pub fn from_optional_channel(udp_rx: Option<OneshotReceiver<UdpChannel<R>>>) -> Self {
        match udp_rx {
            Some(rx) => Self::Pending(vec![rx]),
            None => Self::Unavailable,
        }
    }

    /// Record one more offer of a UDP channel for this peer.
    ///
    /// Accumulates rather than replaces. The SDK offers a channel once per peer
    /// CONNECTION, and a simultaneous connect makes two of them, so the second
    /// offer used to overwrite the first and drop it — and when the surviving
    /// connection was not the one whose offer was kept, the receiver never fired
    /// and every call to that peer failed with "no UDP channel within 5s".
    ///
    /// A state that already has a usable path (`Idle`, `Lent`) or an open
    /// in flight (`Opening`) is left alone: the caller checks those, and this
    /// keeps the rule in one place rather than two.
    pub fn offer(&mut self, rx: OneshotReceiver<UdpChannel<R>>) {
        match self {
            Self::Pending(offers) => offers.push(rx),
            _ => *self = Self::Pending(vec![rx]),
        }
    }

    /// An offer made while a call holds the transport: kept beside it, not dropped. `false`
    /// when no call holds it, and the offer is given back.
    pub fn offer_beside_call(
        &mut self,
        rx: OneshotReceiver<UdpChannel<R>>,
    ) -> Result<(), OneshotReceiver<UdpChannel<R>>> {
        match self {
            Self::Lent { spare, .. } => {
                spare.push(rx);
                Ok(())
            }
            _ => Err(rx),
        }
    }

    /// The state once a call's channel has ended: its spare offers to race, or no path at all.
    pub fn after_channel_ended(spare: Vec<OneshotReceiver<UdpChannel<R>>>) -> Self {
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
            Self::Pending(offers) => offers.len(),
            Self::Lent { spare, .. } => spare.len(),
            _ => 0,
        }
    }
}

/// The first channel any of `offers` delivers, or `None` once every offer is withdrawn.
///
/// An offer whose sender was dropped resolves at once, with an error. Racing the offers with
/// `select_all` let that error end the race while a live offer was still on its way: a crossed
/// dial (two sessions in one browser, or two agents redialling each other after a network drop)
/// leaves the losing connection's offer withdrawn beside the winner's, and every such open
/// declared the peer to have no UDP path, for the lifetime of the connection. A withdrawn offer
/// is discarded and the race goes on. Awaited through `&mut`, so on a timeout the live offers stay
/// for the next open.
pub async fn first_delivered<T>(offers: &mut Vec<OneshotReceiver<T>>) -> Option<T> {
    while !offers.is_empty() {
        let (result, index, _) = futures::future::select_all(offers.iter_mut()).await;
        match result {
            Ok(delivered) => {
                offers.remove(index);
                return Some(delivered);
            }
            Err(_) => {
                offers.remove(index);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_sdk::prelude::StackedRatchet;

    fn offer_rx() -> OneshotReceiver<UdpChannel<StackedRatchet>> {
        let (_tx, rx) = tokio::sync::oneshot::channel();
        // The sender is dropped, which is fine: these tests are about how many
        // offers are RETAINED, not about what any of them delivers.
        rx
    }

    #[test]
    fn a_second_offer_is_kept_alongside_the_first() {
        // The defect: a simultaneous connect produces two peer connections, the
        // SDK offers a channel once per connection, and keeping only the last
        // meant that if the surviving connection was not that one, no channel
        // ever arrived.
        let mut state: UdpState<StackedRatchet> = UdpState::from_optional_channel(Some(offer_rx()));
        assert_eq!(state.pending_offers(), 1);

        state.offer(offer_rx());

        assert_eq!(
            state.pending_offers(),
            2,
            "the second offer replaced the first instead of joining it"
        );
    }

    #[test]
    fn an_offer_after_unavailable_starts_a_fresh_set() {
        // A fresh handshake is the only thing that recovers from Unavailable,
        // and it must not be swallowed.
        let mut state: UdpState<StackedRatchet> = UdpState::Unavailable;

        state.offer(offer_rx());

        assert_eq!(state.pending_offers(), 1);
    }

    #[test]
    fn no_offer_means_unavailable_rather_than_an_empty_wait() {
        // The opposite failure: an empty Pending would make the open race
        // nothing at all and wait out the full timeout for a peer that never
        // offered UDP, instead of failing immediately with the true reason.
        let state: UdpState<StackedRatchet> = UdpState::from_optional_channel(None);

        assert!(matches!(state, UdpState::Unavailable));
        assert_eq!(state.pending_offers(), 0);
    }

    #[test]
    fn a_call_whose_channel_ended_races_the_offers_it_kept() {
        let ended: UdpState<StackedRatchet> =
            UdpState::after_channel_ended(vec![offer_rx(), offer_rx()]);
        assert_eq!(
            ended.pending_offers(),
            2,
            "the kept offers were not handed to the next open"
        );
        let none: UdpState<StackedRatchet> = UdpState::after_channel_ended(Vec::new());
        assert!(matches!(none, UdpState::Unavailable));
    }

    #[test]
    fn an_offer_beside_a_call_is_given_back_when_no_call_holds_the_transport() {
        let mut idle: UdpState<StackedRatchet> = UdpState::Unavailable;
        assert!(idle.offer_beside_call(offer_rx()).is_err());
        let mut pending: UdpState<StackedRatchet> =
            UdpState::from_optional_channel(Some(offer_rx()));
        assert!(pending.offer_beside_call(offer_rx()).is_err());
        assert_eq!(pending.pending_offers(), 1);
    }

    #[tokio::test]
    async fn a_withdrawn_offer_does_not_end_the_race_for_a_live_one() {
        // The field's shape: a crossed dial left one offer withdrawn (its sender dropped) beside
        // the winner's, which delivers a moment later.
        let (dead_tx, dead_rx) = tokio::sync::oneshot::channel::<u32>();
        drop(dead_tx);
        let (live_tx, live_rx) = tokio::sync::oneshot::channel::<u32>();
        let mut offers = vec![dead_rx, live_rx];
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            let _ = live_tx.send(7);
        });
        assert_eq!(
            first_delivered(&mut offers).await,
            Some(7),
            "the withdrawn offer ended the race before the live one delivered"
        );
    }

    #[tokio::test]
    async fn a_channel_restored_mid_open_wins_that_opens_race() {
        // The open waits on an offer from the route that ended; the restored channel arrives.
        let (_stale_tx, stale_rx) = tokio::sync::oneshot::channel::<u32>();
        let (mut late, late_rx) = LateOffer::armed();
        let mut offers = vec![stale_rx, late_rx];
        assert_eq!(late.deliver(9), Ok(()), "the restored channel was refused");
        assert_eq!(first_delivered(&mut offers).await, Some(9));
        assert_eq!(
            late.deliver(10),
            Err(10),
            "a second channel must be given back, not lost"
        );
        assert_eq!(LateOffer::none().deliver(11), Err(11));
    }

    #[tokio::test]
    async fn every_offer_withdrawn_is_no_channel() {
        let offers_of = |n: usize| {
            (0..n)
                .map(|_| tokio::sync::oneshot::channel::<u32>().1)
                .collect::<Vec<_>>()
        };
        let mut offers = offers_of(2);
        assert_eq!(first_delivered(&mut offers).await, None);
        assert!(offers.is_empty());
    }

    #[tokio::test]
    async fn a_timed_out_race_keeps_its_live_offers() {
        let (_live_tx, live_rx) = tokio::sync::oneshot::channel::<u32>();
        let (dead_tx, dead_rx) = tokio::sync::oneshot::channel::<u32>();
        drop(dead_tx);
        let mut offers = vec![live_rx, dead_rx];
        let waited = tokio::time::timeout(
            std::time::Duration::from_millis(20),
            first_delivered(&mut offers),
        )
        .await;
        assert!(waited.is_err(), "nothing was delivered, yet the race ended");
        assert_eq!(
            offers.len(),
            1,
            "the live offer was not kept for the next open"
        );
    }
}
