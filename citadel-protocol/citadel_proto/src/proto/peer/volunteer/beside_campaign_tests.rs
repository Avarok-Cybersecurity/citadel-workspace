//! A campaign-run pair's volunteer part: both ends at the gate serve the pair and hold its link,
//! so its WebRTC routes are framed and can be legs; any other pair is left exactly as it was.

use citadel_io::tokio;
use citadel_types::proto::volunteer::{
    NodeSettings, PeerDirectory, PeerRelayUse, VolunteerRelayConfig,
};
use netbeam::sync::test_utils::create_streams_with_addrs;

use super::BesideCampaign;
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::peer::volunteer::hubs::VolunteerHubs;
use crate::proto::peer::volunteer::pair_fixtures::{direct_cell, gate, local, A, B, BOUND};

fn settings() -> NodeSettings {
    NodeSettings {
        volunteer: VolunteerRelayConfig::CONSERVATIVE,
        use_policy: PeerRelayUse::Never,
        relay_only: false,
    }
}

fn holds_link(cell: &P2pPathCell) -> bool {
    cell.volunteer_slot().link.lock().is_some()
}

#[tokio::test]
async fn a_pair_whose_peer_is_below_the_gate_gets_no_link() {
    local(async {
        let (endpoint, _other) = create_streams_with_addrs().await;
        let hubs = VolunteerHubs::default();
        let cell = direct_cell(1252);
        BesideCampaign::of(&hubs, Some(A), None, false).spawn(&endpoint, &cell, B);
        assert!(!holds_link(&cell), "no framing, no leg, no control topic");
    })
    .await
}

#[tokio::test]
async fn a_session_without_a_cid_takes_no_part() {
    local(async {
        let (endpoint, _other) = create_streams_with_addrs().await;
        let hubs = VolunteerHubs::default();
        let cell = direct_cell(1252);
        BesideCampaign::of(&hubs, None, gate(), true).spawn(&endpoint, &cell, B);
        assert!(!holds_link(&cell));
    })
    .await
}

#[tokio::test]
async fn both_ends_at_the_gate_hold_the_link_and_serve_the_pair() {
    local(async {
        let (at_a, at_b) = create_streams_with_addrs().await;
        let (hubs_a, hubs_b) = (VolunteerHubs::default(), VolunteerHubs::default());
        hubs_a.set(A, settings(), None, Box::new(drop));
        hubs_b.set(B, settings(), None, Box::new(drop));
        let (cell_a, cell_b) = (direct_cell(1252), direct_cell(1252));
        BesideCampaign::of(&hubs_a, Some(A), gate(), true).spawn(&at_a, &cell_a, B);
        BesideCampaign::of(&hubs_b, Some(B), gate(), true).spawn(&at_b, &cell_b, A);
        assert!(
            holds_link(&cell_a) && holds_link(&cell_b),
            "before any route"
        );
        let hub_a = hubs_a.subscribe(A).borrow().clone().unwrap();
        tokio::time::timeout(BOUND, async {
            while !hub_a.peers.live(B) {
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("A's directory took B from the pair it serves");
    })
    .await
}
