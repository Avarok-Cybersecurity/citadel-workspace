//! The whole driver on paused time, on a relayed connection with a good direct route to be had:
//! what it asks for while a VPN runs over it.

use super::*;
use crate::proto::peer::p2p_move_ipv6::MoveAsk;
use crate::proto::peer::vpn_route_fixtures::{gates, named_turn, want_on};
use citadel_io::tokio;

const HOUR: Duration = Duration::from_secs(3600);

fn relayed() -> P2pPathCell {
    let cell = P2pPathCell::server_relayed();
    cell.set_gates(gates(true));
    named_turn(&cell);
    cell.move_slot().enable_moves();
    let facts = SelectFacts {
        direct: true,
        turn: Some(RankedPath::OwnedRelay),
    };
    tokio::task::spawn_local(drive(
        cell.clone(),
        PathRanking::default(),
        PathSwitchConfig::default(),
        facts,
        SharedRtt::default(),
    ));
    cell
}

/// What the driver asked for within `span`.
async fn asked(cell: &P2pPathCell, span: Duration) -> Option<MoveAsk> {
    tokio::time::sleep(span).await;
    cell.move_slot().take_ask()
}

async fn local(test: impl std::future::Future<Output = ()>) {
    tokio::task::LocalSet::new().run_until(test).await
}

const DIRECT: Option<MoveAsk> = Some(MoveAsk::To(P2pPath::Direct));

#[tokio::test(start_paused = true)]
async fn a_vpn_stays_on_its_relay_until_the_relay_takes_no_more() {
    local(async {
        let cell = relayed();
        let _want = want_on(&cell);
        assert_eq!(asked(&cell, HOUR).await, None);
        cell.move_slot().vpn_wants().say_relay_full(true);
        assert_eq!(asked(&cell, 2 * TICK).await, DIRECT);
    })
    .await
}

#[tokio::test(start_paused = true)]
async fn a_vpn_goes_direct_when_the_person_picks_it_and_stays_where_they_pin_it() {
    local(async {
        let cell = relayed();
        let _want = want_on(&cell);
        cell.pin_path(TrafficClass::Reliable, Some(RankedPath::OwnedRelay));
        cell.move_slot().vpn_wants().say_relay_full(true);
        assert_eq!(asked(&cell, HOUR).await, None, "the person chose the relay");
        cell.move_slot().vpn_wants().say_relay_full(false);
        cell.pin_path(TrafficClass::Reliable, Some(RankedPath::Direct));
        assert_eq!(asked(&cell, 2 * TICK).await, DIRECT);
    })
    .await
}
