use super::*;
use citadel_sdk::prelude::{StackedRatchet, Ticket};

const FIRST: OfConnection = Some(Ticket(1));
const SECOND: OfConnection = Some(Ticket(2));

fn offer_rx() -> OneshotReceiver<UdpChannel<StackedRatchet>> {
    // The sender is dropped, which is fine: these tests are about which offers are RETAINED,
    // not about what any of them delivers.
    tokio::sync::oneshot::channel().1
}

#[test]
fn a_second_offer_of_one_connection_is_kept_alongside_the_first() {
    // A simultaneous connect hands the agent one connection twice: the dialler's own channel
    // and the one its PeerChannelCreated carried. Keeping only the last made every call fail.
    let mut state: UdpState<StackedRatchet> =
        UdpState::from_optional_channel(FIRST, Some(offer_rx()));
    assert_eq!(state.offer(FIRST, offer_rx()), 0);
    assert_eq!(
        state.pending_offers(),
        2,
        "the second offer replaced the first instead of joining it"
    );
}

#[test]
fn an_offer_of_a_new_connection_discards_the_replaced_connections() {
    // The peer was dialled again: the first connection's offer cannot carry a call to a peer
    // now reached by the second, however soon it delivers.
    let mut state: UdpState<StackedRatchet> =
        UdpState::from_optional_channel(FIRST, Some(offer_rx()));
    assert_eq!(state.offer(SECOND, offer_rx()), 1);
    let UdpState::Pending(offers) = &state else {
        panic!("an offer between calls is pending");
    };
    assert_eq!((offers.of(SECOND), offers.of(FIRST)), (1, 0));
}

#[test]
fn an_offer_after_unavailable_starts_a_fresh_set() {
    let mut state: UdpState<StackedRatchet> = UdpState::Unavailable;
    state.offer(FIRST, offer_rx());
    assert_eq!(state.pending_offers(), 1);
}

#[test]
fn no_offer_means_unavailable_rather_than_an_empty_wait() {
    // An empty Pending would make the open race nothing and wait out the full timeout for a
    // peer that never offered UDP, instead of failing at once with the true reason.
    let state: UdpState<StackedRatchet> = UdpState::from_optional_channel(FIRST, None);
    assert!(matches!(state, UdpState::Unavailable));
}

#[test]
fn an_offer_made_under_an_open_waits_for_its_commit() {
    // It used to be dropped: the open then resolved on the replaced connection's channel and
    // the new connection had no offer left.
    let mut state: UdpState<StackedRatchet> = UdpState::opening();
    state.offer(SECOND, offer_rx());
    assert!(matches!(state, UdpState::Opening { .. }));
    assert_eq!(state.pending_offers(), 1);
}

#[test]
fn a_call_whose_channel_ended_races_the_offers_it_kept() {
    let mut spare = Offers::one(SECOND, offer_rx());
    spare.push(SECOND, offer_rx());
    let ended: UdpState<StackedRatchet> = UdpState::after_channel_ended(spare);
    assert_eq!(ended.pending_offers(), 2);
    let none: UdpState<StackedRatchet> = UdpState::after_channel_ended(Offers::default());
    assert!(matches!(none, UdpState::Unavailable));
}

#[tokio::test]
async fn a_channel_restored_mid_open_wins_that_opens_race() {
    // The open waits on an offer from the route that ended; the restored channel arrives.
    let (_stale_tx, stale_rx) = tokio::sync::oneshot::channel::<u32>();
    let (mut late, late_rx) = LateOffer::armed();
    let mut offers = Offers::one(FIRST, stale_rx);
    offers.push(FIRST, late_rx);
    assert_eq!(late.deliver(9), Ok(()), "the restored channel was refused");
    assert_eq!(offers.first_usable_of(FIRST, Some).await, Some(9));
    assert_eq!(
        late.deliver(10),
        Err(10),
        "a second channel must be given back, not lost"
    );
    assert_eq!(LateOffer::none().deliver(11), Err(11));
}
