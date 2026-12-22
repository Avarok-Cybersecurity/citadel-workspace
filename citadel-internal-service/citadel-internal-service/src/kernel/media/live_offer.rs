//! A call opens on a UDP channel whose connection is still there.
//!
//! The SDK offers one UDP channel per peer connection, and a peer can have had several: a link
//! ended and dialled again, a crossed dial, a route that fell back and came back. Every
//! outstanding offer is kept and the open takes the first that delivers
//! ([`first_delivered`](super::udp_state::first_delivered)). An offer whose connection ended
//! before it delivered is withdrawn and skipped. One that delivered FIRST and whose connection
//! ended afterwards is not withdrawn: its channel sits in the offer, ready, and it won every race
//! against the offer of the connection that replaced it. The open succeeded on it, the call
//! began, and each agent sent its sound into a channel the other was not on: both ends sending,
//! neither receiving, and messaging between them fine.
//!
//! So a delivered channel is asked whether it has ended before it is taken, and one that has is
//! discarded and the race goes on. The offers not taken stay with the caller: the one that will
//! deliver the live channel may be among them, and dropping an offer tears its path down when it
//! does deliver.

use super::udp_state::first_delivered;
use citadel_sdk::prelude::{OutboundUdpSender, PeerChannelRecvHalf, Ratchet, UdpChannel};
use tokio::sync::oneshot::Receiver as OneshotReceiver;

/// The two halves of a UDP channel, in hand.
pub type Halves<R> = (OutboundUdpSender, PeerChannelRecvHalf<R>);

/// The first of `offers` to deliver something `usable` makes use of, as what it made; `None`
/// once every offer is withdrawn or delivered something that was not. What `usable` turns down
/// is dropped, and every offer that has not delivered stays in `offers`.
pub async fn first_live<T, U>(
    offers: &mut Vec<OneshotReceiver<T>>,
    mut usable: impl FnMut(T) -> Option<U>,
) -> Option<U> {
    loop {
        let delivered = first_delivered(offers).await?;
        if let Some(taken) = usable(delivered) {
            return Some(taken);
        }
    }
}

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

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::oneshot;

    /// A channel as these tests need one: which connection offered it, and whether that one ended.
    #[derive(Debug, PartialEq, Eq, Clone, Copy)]
    struct Channel {
        connection: u8,
        ended: bool,
    }

    fn live(channel: Channel) -> Option<Channel> {
        (!channel.ended).then_some(channel)
    }

    /// An offer that has already delivered `channel`, as one does soon after its connection is up.
    fn delivered(channel: Channel) -> OneshotReceiver<Channel> {
        let (tx, rx) = oneshot::channel();
        tx.send(channel).expect("the receiver is held");
        rx
    }

    #[tokio::test]
    async fn a_delivered_offer_of_an_ended_connection_loses_to_the_live_one() {
        // The field's shape: the first connection delivered its channel and then ended; the peer
        // was dialled again, and the new connection's offer delivers a moment later.
        let stale = delivered(Channel {
            connection: 1,
            ended: true,
        });
        let (new_tx, new_rx) = oneshot::channel();
        let mut offers = vec![stale, new_rx];
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            let _ = new_tx.send(Channel {
                connection: 2,
                ended: false,
            });
        });
        assert_eq!(
            first_live(&mut offers, live).await,
            Some(Channel {
                connection: 2,
                ended: false
            }),
            "the call opened on the channel of a connection that had ended"
        );
    }

    #[tokio::test]
    async fn taking_whatever_delivers_first_takes_the_ended_one() {
        // What the open did: the same offers, with nothing asked of the channel.
        let stale = delivered(Channel {
            connection: 1,
            ended: true,
        });
        let (_new_tx, new_rx) = oneshot::channel::<Channel>();
        let mut offers = vec![stale, new_rx];
        assert_eq!(
            first_live(&mut offers, Some).await,
            Some(Channel {
                connection: 1,
                ended: true
            }),
        );
    }

    #[tokio::test]
    async fn the_offers_not_taken_stay_for_the_caller() {
        let (_later_tx, later_rx) = oneshot::channel::<Channel>();
        let taken = delivered(Channel {
            connection: 2,
            ended: false,
        });
        let mut offers = vec![later_rx, taken];
        assert!(first_live(&mut offers, live).await.is_some());
        assert_eq!(
            offers.len(),
            1,
            "the offer that had not delivered was dropped"
        );
    }

    #[tokio::test]
    async fn only_ended_channels_is_no_channel() {
        let mut offers = vec![
            delivered(Channel {
                connection: 1,
                ended: true,
            }),
            delivered(Channel {
                connection: 2,
                ended: true,
            }),
        ];
        assert_eq!(first_live(&mut offers, live).await, None);
        assert!(offers.is_empty());
    }

    #[tokio::test]
    async fn a_live_channel_is_waited_for_past_an_ended_one() {
        let (_new_tx, new_rx) = oneshot::channel::<Channel>();
        let mut offers = vec![
            delivered(Channel {
                connection: 1,
                ended: true,
            }),
            new_rx,
        ];
        let waited = tokio::time::timeout(
            std::time::Duration::from_millis(20),
            first_live(&mut offers, live),
        )
        .await;
        assert!(
            waited.is_err(),
            "the race ended with no live channel delivered"
        );
        assert_eq!(
            offers.len(),
            1,
            "the live connection's offer was not kept for the next open"
        );
    }
}
