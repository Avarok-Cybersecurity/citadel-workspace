use super::*;
use citadel_sdk::prelude::Ticket;
use std::time::Duration;
use tokio::sync::oneshot;

const OLD: OfConnection = Some(Ticket(1));
const NEW: OfConnection = Some(Ticket(2));

/// A channel as these tests need one: which connection made it, and whether it has ended.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
struct Channel {
    connection: OfConnection,
    ended: bool,
}

fn live(channel: Channel) -> Option<Channel> {
    (!channel.ended).then_some(channel)
}

/// An offer that has already delivered, as one does soon after its connection is up.
fn delivered(connection: OfConnection, ended: bool) -> OneshotReceiver<Channel> {
    let (tx, rx) = oneshot::channel();
    tx.send(Channel { connection, ended })
        .expect("the receiver is held");
    rx
}

#[tokio::test]
async fn a_live_channel_of_a_replaced_connection_is_not_taken() {
    // The case a liveness test cannot see: the replaced connection's channel delivered first
    // and has NOT ended (a crossed dial's loser, or an end not yet reported). The peer is
    // reached by NEW, whose offer delivers a moment later.
    let (new_tx, new_rx) = oneshot::channel();
    let mut offers = Offers::one(OLD, delivered(OLD, false));
    offers.push(NEW, new_rx);
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(20)).await;
        let _ = new_tx.send(Channel {
            connection: NEW,
            ended: false,
        });
    });
    let taken = offers.first_usable_of(NEW, live).await;
    assert_eq!(
        taken.map(|channel| channel.connection),
        Some(NEW),
        "the call opened on a channel of a connection the peer is no longer reached by"
    );
    assert_eq!(offers.superseded(), 1);
}

#[tokio::test]
async fn asking_for_the_replaced_connection_takes_its_channel() {
    // The control for the test above: the same offers, asked for by the wrong connection, give
    // the wrong channel. The connection named is what decides, not arrival order.
    let (_new_tx, new_rx) = oneshot::channel::<Channel>();
    let mut offers = Offers::one(OLD, delivered(OLD, false));
    offers.push(NEW, new_rx);
    let taken = offers.first_usable_of(OLD, live).await;
    assert_eq!(taken.map(|channel| channel.connection), Some(OLD));
}

#[tokio::test]
async fn an_ended_channel_of_the_current_connection_is_passed_over() {
    // Identity first, liveness second: both offers are NEW's (the dialler's own and the one
    // its PeerChannelCreated carried), and the first to deliver has ended.
    let (later_tx, later_rx) = oneshot::channel();
    let mut offers = Offers::one(NEW, delivered(NEW, true));
    offers.push(NEW, later_rx);
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(20)).await;
        let _ = later_tx.send(Channel {
            connection: NEW,
            ended: false,
        });
    });
    assert_eq!(
        offers.first_usable_of(NEW, live).await,
        Some(Channel {
            connection: NEW,
            ended: false
        })
    );
}

#[tokio::test]
async fn a_withdrawn_offer_does_not_end_the_race_for_a_live_one() {
    let (dead_tx, dead_rx) = oneshot::channel::<Channel>();
    drop(dead_tx);
    let (live_tx, live_rx) = oneshot::channel();
    let mut offers = Offers::one(NEW, dead_rx);
    offers.push(NEW, live_rx);
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(20)).await;
        let _ = live_tx.send(Channel {
            connection: NEW,
            ended: false,
        });
    });
    assert!(
        offers.first_usable_of(NEW, live).await.is_some(),
        "the withdrawn offer ended the race before the live one delivered"
    );
}

#[tokio::test]
async fn only_offers_of_other_connections_is_no_channel() {
    let mut offers = Offers::one(OLD, delivered(OLD, false));
    assert_eq!(offers.first_usable_of(NEW, live).await, None);
    assert!(offers.is_empty());
}

#[tokio::test]
async fn a_timed_out_race_keeps_the_current_connections_offers() {
    let (_live_tx, live_rx) = oneshot::channel::<Channel>();
    let (dead_tx, dead_rx) = oneshot::channel::<Channel>();
    drop(dead_tx);
    let mut offers = Offers::one(NEW, live_rx);
    offers.push(NEW, dead_rx);
    offers.push(OLD, delivered(OLD, false));
    let waited =
        tokio::time::timeout(Duration::from_millis(20), offers.first_usable_of(NEW, live)).await;
    assert!(
        waited.is_err(),
        "nothing of NEW delivered, yet the race ended"
    );
    assert_eq!(offers.len(), 1, "NEW's undelivered offer was not kept");
    assert_eq!(offers.of(NEW), 1);
}

#[test]
fn a_named_connection_and_an_unnamed_one_are_never_the_same() {
    assert!(belongs(NEW, NEW));
    assert!(belongs(None, None));
    assert!(!belongs(OLD, NEW));
    assert!(!belongs(None, NEW));
    assert!(!belongs(NEW, None));
}

#[test]
fn keeping_one_connection_counts_what_it_discarded() {
    let mut offers = Offers::one(OLD, delivered(OLD, false));
    offers.push(OLD, delivered(OLD, true));
    offers.push(NEW, delivered(NEW, false));
    assert_eq!(offers.keep_only(NEW), 2);
    assert_eq!(offers.len(), 1);
    assert_eq!(offers.keep_only(NEW), 0);
    assert_eq!(offers.superseded(), 2);
}
