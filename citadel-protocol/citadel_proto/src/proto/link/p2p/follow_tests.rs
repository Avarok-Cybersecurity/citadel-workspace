use super::*;
use crate::proto::peer::p2p_path::{CampaignEndGuard, P2pRoute};
use crate::proto::peer::p2p_path_quality::RouteQuality;
use citadel_io::tokio;
use std::cell::Cell;

const RTT: Duration = Duration::from_millis(40);

/// A route that sends `asks` packets between two readings, and by the n-th has had `answers(n)`
/// of them acknowledged: each acknowledgement measures the round trip a little differently.
fn route(asks: u64, answers: impl Fn(u64) -> u64) -> impl Fn() -> Answers {
    let reading = Cell::new(0);
    move || {
        let n = reading.get();
        reading.set(n + 1);
        Answers {
            asked: n * asks,
            rtt: RTT + Duration::from_micros(answers(n)),
        }
    }
}

#[tokio::test(start_paused = true)]
async fn a_route_whose_packets_go_unanswered_is_dead_within_a_few_round_trips() {
    let started = tokio::time::Instant::now();
    assert!(is_dead(route(1, |_| 0), RTT).await);
    assert!(started.elapsed() < Duration::from_millis(400));
}

#[tokio::test(start_paused = true)]
async fn an_answered_packet_shows_the_route_lives() {
    assert!(!is_dead(route(1, |n| n / 5), RTT).await);
}

#[tokio::test(start_paused = true)]
async fn an_answer_to_what_was_sent_before_the_change_proves_nothing() {
    // The peer held it back: it arrives after a round trip and more.
    assert!(is_dead(route(1, |n| (n >= 4).into()), RTT).await);
}

#[tokio::test(start_paused = true)]
async fn a_route_that_sends_nothing_is_not_judged() {
    let quiet = tokio::time::timeout(Duration::from_secs(5), is_dead(route(0, |_| 0), RTT));
    assert!(quiet.await.is_err());
}

/// How long until a call fails on a route that answers as `answers` says of each reading.
async fn call_fails(answers: impl Fn(u64) -> u64) -> Option<Duration> {
    let started = tokio::time::Instant::now();
    let failing = fails_a_call(route(2, answers), || true);
    let failed = tokio::time::timeout(Duration::from_secs(60), failing).await;
    failed.is_ok().then(|| started.elapsed())
}

#[tokio::test(start_paused = true)]
async fn a_call_leaves_a_route_that_stops_answering_while_the_address_stays() {
    let took = call_fails(|n| n.min(20)).await.expect("left");
    let answered_for = READ_CALL_EVERY * 20;
    assert!(took < answered_for + Duration::from_millis(900), "{took:?}");
}

#[tokio::test(start_paused = true)]
async fn a_call_rides_out_a_route_that_pauses_for_half_a_second() {
    assert_eq!(call_fails(|n| n - n % 10).await, None);
}

#[tokio::test(start_paused = true)]
async fn a_route_without_a_call_is_left_to_its_idle_limit() {
    let quiet = fails_a_call(route(2, |_| 0), || false);
    assert!(tokio::time::timeout(Duration::from_secs(60), quiet)
        .await
        .is_err());
}

#[tokio::test(start_paused = true)]
async fn an_end_that_stood_still_is_told_the_round_trip_from_before() {
    let slept = Duration::from_secs(30);
    let rtt = Cell::new(RTT);
    let read = || Answers {
        asked: 0,
        rtt: rtt.get(),
    };
    let sleeping = async {
        tokio::time::sleep(CALL_LOOKED_FOR_EVERY / 2).await;
        // The answer that lay waiting is counted before anyone looks.
        rtt.set(slept / 8);
        tokio::time::advance(slept).await;
    };
    let (before, ()) = tokio::join!(stood_still(read), sleeping);
    assert_eq!(before, RTT);
}

#[tokio::test(start_paused = true)]
async fn a_route_is_judged_by_the_round_trip_from_before_the_sleep() {
    let sent = Cell::new(0);
    let inflated = || Answers {
        asked: sent.replace(sent.get() + 1),
        rtt: Duration::from_secs(4),
    };
    let started = tokio::time::Instant::now();
    assert!(is_dead(inflated, RTT).await);
    assert!(started.elapsed() < Duration::from_millis(400));
}

#[tokio::test(start_paused = true)]
async fn a_busy_end_did_not_stand_still() {
    let busy = async {
        loop {
            tokio::time::sleep(CALL_LOOKED_FOR_EVERY / 2).await;
            tokio::time::advance(STOOD_STILL * 9 / 10).await;
        }
    };
    let read = || Answers { asked: 0, rtt: RTT };
    let watched = async {
        tokio::select! { rtt = stood_still(read) => rtt, () = busy => unreachable!() }
    };
    let noticed = tokio::time::timeout(Duration::from_secs(60), watched).await;
    assert!(noticed.is_err(), "{noticed:?}");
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
async fn a_dead_turn_route_is_kept_until_another_stands_where_both_ends_can() {
    let cell = on(P2pRoute::Turn {
        relayed_both: false,
    });
    cell.move_slot().enable_moves();
    cell.move_slot().dead.both_ends_renew();
    leave(&cell).await;
    assert_eq!(cell.get(), P2pPath::Turn, "nothing is let go yet");
    assert_eq!(cell.move_slot().take_ask(), Some(P2pPath::Turn));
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
    assert_eq!(cell.move_slot().take_ask(), Some(P2pPath::Turn));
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
