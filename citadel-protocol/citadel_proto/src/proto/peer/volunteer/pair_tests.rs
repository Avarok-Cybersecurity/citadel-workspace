//! The hookup a managed pair runs, over real coordination endpoints: a tunnel comes up, and
//! comes down when a leg stops being usable or a pair ends.

use citadel_io::tokio;

use citadel_types::proto::volunteer::PeerDirectory;
use netbeam::sync::test_utils::create_streams_with_addrs;

use super::hubs::VolunteerHubs;
use super::pair::serve;
use super::pair_fixtures::*;
use crate::proto::peer::p2p_path::P2pRoute;
use crate::proto::peer::p2p_path_quality::RouteQuality;
use std::time::Duration;

#[tokio::test]
async fn a_tunnel_comes_up_over_three_sessions_pairs() {
    local(async {
        let w = tunnel_up(Settings::First).await;
        drop((w.a, w.c, w.b_to_c, w.b_to_a));
    })
    .await
}

#[tokio::test]
async fn a_leg_whose_datagram_shrinks_below_the_minimum_closes_its_tunnel() {
    local(async {
        let mut w = tunnel_up(Settings::First).await;
        w.b_to_c
            .observe_datagram(w.b_to_c.route_epoch(), Some(1204));
        assert_leg_lost(next(&mut w.b).await);
    })
    .await
}

#[tokio::test]
async fn a_leg_that_falls_back_to_the_server_relay_closes_its_tunnel() {
    local(async {
        let mut w = tunnel_up(Settings::First).await;
        w.b_to_a.fall_back_to_server_relay();
        assert_leg_lost(next(&mut w.b).await);
    })
    .await
}

#[tokio::test]
async fn pairs_that_started_before_the_settings_join_once_they_arrive() {
    local(async {
        let w = tunnel_up(Settings::Late).await;
        drop((w.a, w.c, w.b_to_c, w.b_to_a));
    })
    .await
}

#[tokio::test]
async fn a_pair_that_ends_closes_the_tunnels_over_its_leg() {
    local(async {
        let mut w = tunnel_up(Settings::First).await;
        w.b_to_a.close();
        assert_leg_lost(next(&mut w.b).await);
        let hub = w.b.hubs.subscribe(B).borrow().clone().unwrap();
        assert!(
            !hub.peers.live(A),
            "the peer left the directory with its pair"
        );
    })
    .await
}

#[tokio::test]
async fn a_pair_whose_link_closes_before_any_settings_stops_waiting() {
    local(async {
        let (endpoint, _other) = create_streams_with_addrs().await;
        let hubs = VolunteerHubs::default();
        let cell = direct_cell(1252);
        cell.close();
        let served = serve(&endpoint, hubs.subscribe(B), A, gate(), cell, no_routes());
        tokio::time::timeout(BOUND, served)
            .await
            .expect("serve ended");
    })
    .await
}

/// A route that moved to TURN still carries datagrams, and its sampler reads their size; the
/// leg is still not direct.
#[tokio::test]
async fn a_leg_that_moves_to_turn_closes_its_tunnel_though_it_carries_datagrams() {
    local(async {
        let mut w = tunnel_up(Settings::First).await;
        let quality = RouteQuality {
            relay: Default::default(),
            rtt: Some(Duration::from_millis(12)),
        };
        let turn = P2pRoute::Turn {
            relayed_both: false,
        };
        w.b_to_a.set_attached(turn, quality);
        w.b_to_a
            .observe_datagram(w.b_to_a.route_epoch(), Some(1252));
        assert_leg_lost(next(&mut w.b).await);
    })
    .await
}
