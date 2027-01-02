use std::cell::Cell;
use std::time::Duration;

use super::*;
use crate::proto::peer::p2p_move_ipv6::MoveAsk;
use crate::proto::peer::p2p_path::{CampaignEndGuard, P2pRoute};
use crate::proto::peer::p2p_path_quality::RouteQuality;
use citadel_io::tokio;

/// A connection on `route`.
fn on(route: P2pRoute) -> P2pPathCell {
    let cell = P2pPathCell::server_relayed();
    let quality = RouteQuality {
        relay: Default::default(),
        rtt: None,
    };
    cell.set_attached(route, quality);
    cell
}

#[tokio::test]
async fn a_dead_direct_route_asks_both_ends_to_move_to_turn() {
    let cell = on(P2pRoute::Direct);
    leave(&cell).await;
    assert_eq!(
        cell.move_slot().take_ask(),
        None,
        "the pair carries no moves"
    );
    cell.move_slot().enable_moves();
    leave(&cell).await;
    assert_eq!(
        cell.move_slot().take_ask(),
        Some(MoveAsk::To(P2pPath::Turn))
    );
}

#[tokio::test]
async fn a_dead_turn_route_is_kept_until_another_stands_where_both_ends_can() {
    let cell = on(P2pRoute::Turn {
        relayed_both: false,
    });
    cell.move_slot().enable_moves();
    cell.move_slot().dead.both_ends_renew();
    leave(&cell).await;
    assert_eq!(cell.get(), P2pPath::Turn, "nothing is let go yet");
    assert_eq!(
        cell.move_slot().take_ask(),
        Some(MoveAsk::To(P2pPath::Turn))
    );
    let epoch = cell.route_epoch();
    assert!(!cell.move_slot().dead.take(epoch + 1), "another route");
    leave(&cell).await;
    assert!(cell.move_slot().dead.take(epoch));
    assert!(!cell.move_slot().dead.take(epoch), "told once");
}

#[tokio::test]
async fn a_dead_turn_route_is_released_and_the_next_one_asked_for() {
    let cell = on(P2pRoute::Turn {
        relayed_both: false,
    });
    let _campaign = CampaignEndGuard::start(cell.clone());
    let _call = PathControl::new(cell.clone()).hold();
    let left = async {
        crate::proto::peer::p2p_release::release_due(&cell).await;
        assert_eq!(
            cell.rearm().take_udp(),
            (false, false),
            "the route goes first"
        );
        cell.fall_back_to_server_relay();
    };
    let both = async { tokio::join!(leave(&cell), left) };
    // A hang guard, not a latency assertion.
    let ended = tokio::time::timeout(Duration::from_secs(5), both).await;
    assert!(ended.is_ok(), "the route was never released");
    assert_eq!(cell.rearm().take_udp(), (true, true));
    assert!(cell.move_slot().take_media_attempt());
}

/// Under a call on a direct route with a spare, `cell`'s end finds the route dead.
fn spared() -> P2pPathCell {
    let cell = on(P2pRoute::Direct);
    cell.move_slot().enable_moves();
    let spare = P2pRoute::Turn {
        relayed_both: false,
    };
    cell.standby_slot().kept(spare, None);
    cell
}

#[tokio::test(start_paused = true)]
async fn a_dead_route_with_a_spare_is_ended_unless_this_end_s_network_changed() {
    let (cell, ended) = (spared(), Cell::new(false));
    give_up(&cell, false, || ended.set(true)).await;
    assert!(ended.get(), "its spare takes over");
    assert_eq!(cell.move_slot().take_ask(), None);
    give_up(&cell, true, || unreachable!("the spare is gone too")).await;
    assert_eq!(
        cell.move_slot().take_ask(),
        Some(MoveAsk::To(P2pPath::Turn))
    );
}

#[tokio::test(start_paused = true)]
async fn a_dead_route_the_pair_is_replacing_already_is_left_to_that() {
    let (cell, ended) = (spared(), Cell::new(false));
    let opening = cell.move_slot().dead.replacing();
    let given_up = give_up(&cell, false, || ended.set(true));
    tokio::pin!(given_up);
    let soon = Duration::from_secs(1);
    assert!(tokio::time::timeout(soon, &mut given_up).await.is_err());
    assert!(!ended.get(), "the peer is opening the next route with it");
    drop(opening);
    given_up.await;
    assert!(ended.get(), "none came of it");

    let cell = spared();
    let opening = cell.move_slot().dead.replacing();
    let replaced = async {
        cell.set_attached(P2pRoute::Direct, RouteQuality::default());
        drop(opening);
    };
    tokio::join!(
        give_up(&cell, false, || unreachable!("another route is in place")),
        replaced
    );
    assert_eq!(cell.move_slot().take_ask(), None);
}

#[tokio::test]
async fn a_call_leaves_a_silent_turn_route_only_where_the_peer_replaces_it_too() {
    let relayed = P2pRoute::Turn {
        relayed_both: false,
    };
    let (direct, turn) = (on(P2pRoute::Direct), on(relayed));
    assert!(!for_a_call(&direct), "there is no call");
    let _calls = [&direct, &turn].map(|cell| PathControl::new(cell.clone()).hold());
    assert!(for_a_call(&direct));
    assert!(!for_a_call(&turn), "the peer would hold on to it");
    turn.move_slot().dead.both_ends_renew();
    assert!(for_a_call(&turn));
}

/// VPN keeps a route that works. One that no longer answers carries none of it, and waiting for
/// it to end would leave the pair without a route.
#[tokio::test(start_paused = true)]
async fn a_dead_turn_route_is_released_though_vpn_is_wanted_on_it() {
    let cell = on(P2pRoute::Turn {
        relayed_both: false,
    });
    let _want = crate::proto::peer::vpn_route_fixtures::want_on(&cell);
    assert!(!PathControl::new(cell.clone()).release(), "it works");
    let released = crate::proto::peer::p2p_release::release_due(&cell);
    citadel_io::tokio::select! {
        () = leave(&cell) => panic!("left before the route was let go"),
        released = citadel_io::time::timeout(Duration::from_secs(1), released) => {
            released.expect("the dead route is still kept");
        }
    }
}
