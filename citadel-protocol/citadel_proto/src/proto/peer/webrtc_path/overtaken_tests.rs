//! A network that changes while a pair's next route is opening: over a real coordination endpoint,
//! with openings that hang as those on a network that is gone do.

use std::cell::Cell;
use std::future::{pending, ready};
use std::time::Duration;

use citadel_io::time::Instant;
use citadel_io::tokio;
use citadel_types::proto::UdpMode;
use netbeam::sync::network_endpoint::NetworkEndpoint;
use netbeam::sync::test_utils::create_streams_with_addrs;

use super::super::proof::PeerProof;
use super::*;
use crate::proto::peer::p2p_plan::plan_p2p;
use crate::proto::peer::p2p_retry::{Retry, RetryEnd, Schedule};

/// Well under the browser's own patience with an opening, 15 s, and the retry's wait, 2 s.
const AT_ONCE: Duration = Duration::from_millis(1_500);
const WEBRTC: PathTransport = PathTransport::WebRtc {
    proof: PeerProof::Certificates,
    files_on_relay: false,
};

/// One end whose first opening hangs and whose next succeeds. With `moves`, its network changes
/// under the first. How many it began, and the UDP mode of the last.
async fn retries(app: NetworkEndpoint, offers: bool, moves: bool) -> (u32, UdpMode) {
    let cell = P2pPathCell::server_relayed();
    let (tried, mode) = (Cell::new(0), Cell::new(UdpMode::Disabled));
    let attempt = |_: Instant, udp_mode: UdpMode, _: Instant| {
        let first = tried.replace(tried.get() + 1) == 0;
        mode.set(udp_mode);
        let cell = &cell;
        async move {
            let changed = async {
                match moves && first {
                    true => tokio::time::sleep(Duration::from_millis(100)).await,
                    false => pending().await,
                }
            };
            let opening = async {
                match first {
                    true => pending().await,
                    false => ready(()).await,
                }
            };
            let ask = cell.move_slot().restart();
            ask.until_overtaken(opening, changed).await.is_some()
        }
    };
    let retry = Retry {
        cell: &cell,
        app: &app,
        slot: cell.rearm(),
        udp_mode: UdpMode::Enabled,
        peer_cid: 7,
    };
    cell.rearm().request(true);
    let own = Some(*PROTOCOL_VERSION);
    let restarts = Restarts {
        app: &app,
        cell: &cell,
        peer_cid: 7,
        offers,
        plan: || plan_p2p(false, None),
        links: Vec::new,
        look_at_server: || {},
    };
    let mut schedule = Schedule::fresh(false);
    tokio::select! {
        end = retry.run(&mut schedule, &attempt) => assert!(matches!(end, RetryEnd::Attached)),
        never = restarts.carry(&WEBRTC, own) => match never {},
    }
    (tried.get(), mode.get())
}

#[tokio::test]
async fn an_opening_the_network_changed_under_is_begun_anew_at_once_on_both_ends() {
    for initiator_moves in [true, false] {
        let (receiver, initiator) = create_streams_with_addrs().await;
        let both = async {
            tokio::join!(
                retries(initiator, true, initiator_moves),
                retries(receiver, false, !initiator_moves),
            )
        };
        let (a, b) = tokio::time::timeout(AT_ONCE, both)
            .await
            .expect("the opening on the network that is gone was waited for");
        assert_eq!((a, b), ((2, UdpMode::Enabled), (2, UdpMode::Enabled)));
    }
}

#[tokio::test(start_paused = true)]
async fn an_opening_is_left_to_itself_while_the_network_stays() {
    let ask = P2pPathCell::server_relayed();
    let ask = ask.move_slot().restart();
    ask.under_way();
    ask.opens();
    let takes_long = tokio::time::sleep(Duration::from_secs(10));
    assert!(ask.until_overtaken(takes_long, pending()).await.is_some());
    assert!(!ask.is_overtaken(), "it failed or not by itself");
}
