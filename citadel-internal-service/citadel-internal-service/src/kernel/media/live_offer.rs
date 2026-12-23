//! Whether a UDP channel in hand can still carry a call.
//!
//! The second of two questions an open asks of a channel. The first is whose it is: only an
//! offer of the connection the peer is reached by is a candidate at all (tagged_offer.rs). An
//! offer of that connection can still deliver a channel that is over: it delivered, and its
//! route was left before a call took it. Such a channel sits in the offer, ready, and a call
//! opened on it sends into nothing. So a delivered channel is asked whether it has ended before
//! it is taken, and one that has is discarded and the race goes on.

use citadel_sdk::prelude::{OutboundUdpSender, PeerChannelRecvHalf, Ratchet, UdpChannel};

/// The two halves of a UDP channel, in hand.
pub type Halves<R> = (OutboundUdpSender, PeerChannelRecvHalf<R>);

/// Whether the channel `tx` sends on is over: nothing will send what is queued on it. Asked
/// without waiting; a channel that is merely full is not over.
pub fn ended(tx: &OutboundUdpSender) -> bool {
    matches!(futures::FutureExt::now_or_never(tx.room()), Some(Err(_)))
}

/// `channel`'s halves, or `None` for a channel that is over. Dropping the halves of one that is
/// over tears down a path that is already gone.
pub fn live_halves<R: Ratchet>(channel: UdpChannel<R>) -> Option<Halves<R>> {
    let (tx, rx) = channel.split();
    (!ended(&tx)).then_some((tx, rx))
}
