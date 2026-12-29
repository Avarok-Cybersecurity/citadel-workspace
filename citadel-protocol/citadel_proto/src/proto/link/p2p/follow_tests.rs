use super::*;
use crate::proto::peer::p2p_path::{CampaignEndGuard, P2pRoute};
use crate::proto::peer::p2p_path_quality::RouteQuality;
use citadel_io::tokio;
use std::cell::Cell;

const RTT: Duration = Duration::from_millis(40);

/// A route that sends one packet and hears `heard` acknowledgements at each reading.
fn route(asks: u64, hears: impl Fn(u64) -> u64) -> impl Fn() -> Answers {
    let reading = Cell::new(0);
    move || {
        let n = reading.get();
        reading.set(n + 1);
        Answers {
            asked: n * asks,
            heard: hears(n),
            rtt: RTT,
        }
    }
}

#[tokio::test(start_paused = true)]
async fn a_route_whose_packets_go_unanswered_is_dead_within_a_few_round_trips() {
    let started = tokio::time::Instant::now();
    assert!(is_dead(route(1, |_| 7)).await);
    assert!(started.elapsed() < Duration::from_millis(400));
}

#[tokio::test(start_paused = true)]
async fn an_acknowledgement_shows_the_route_lives() {
    assert!(!is_dead(route(1, |n| 7 + n / 5)).await);
}

#[tokio::test(start_paused = true)]
async fn an_acknowledgement_of_what_was_sent_before_the_change_proves_nothing() {
    // It arrives before the first round trip is over: the second reading already counts it.
    assert!(is_dead(route(1, |n| n.min(1))).await);
}

#[tokio::test(start_paused = true)]
async fn a_route_that_sends_nothing_is_not_judged() {
    let quiet = tokio::time::timeout(Duration::from_secs(5), is_dead(route(0, |_| 7)));
    assert!(quiet.await.is_err());
}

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
    assert_eq!(cell.move_slot().take_ask(), Some(P2pPath::Turn));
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
