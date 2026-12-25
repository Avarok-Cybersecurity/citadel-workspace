//! The remake from a volunteer's route that may not carry VPN, on paused time and a real cell:
//! only the move an ask starts is played (the PeerRelay stage taking the route both ends hold).

use super::tests::{after, local, BACKOFF, HOUR, MOMENT};
use super::{run_remake, CellPorts};
use crate::proto::link::RuntimeClock;
use crate::proto::peer::class_gates::ClassGates;
use crate::proto::peer::p2p_move_ipv6::MoveAsk;
use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell};
use crate::proto::peer::p2p_volunteer_slot::RouteWant;
use crate::proto::peer::p2p_volunteer_vpn::VolunteerVpn::{Declined, Relays};
use crate::proto::peer::vpn_route_fixtures::{
    attach_turn, attach_volunteer, gates, gates_on, want_on,
};
use citadel_io::tokio;
use citadel_types::proto::vpn::VpnPathRefusal;
use citadel_types::proto::RelayClass::ThirdParty;
use citadel_types::proto::{PathClass, PathClasses, PathKind, RankedPath, TrafficClass};
use std::sync::{Arc, Mutex};
use tokio::time::Instant;

const FIRST: u64 = 1;
const SECOND: u64 = 2;

struct Pair {
    cell: P2pPathCell,
    asks: Arc<Mutex<Vec<(Instant, MoveAsk)>>>,
}

impl Pair {
    fn asks(&self) -> Vec<MoveAsk> {
        self.asks.lock().unwrap().iter().map(|(_, a)| *a).collect()
    }

    /// The keeper holds a route through `forwarder`, which both ends hold and whose volunteer
    /// relays VPN.
    fn holds_relaying(&self, forwarder: u64) {
        self.holds(forwarder, true);
    }

    /// The keeper holds a route through `forwarder`, which both ends hold and which `carries` VPN
    /// or not.
    fn holds(&self, forwarder: u64, carries: bool) {
        self.cell.set_held_carries_vpn(carries);
        let slot = self.cell.volunteer_slot();
        slot.held(forwarder, PathClasses::of(&PathClass::EVERY));
        slot.peer_told(RouteWant {
            forwarder,
            wanted: false,
        });
    }

    fn route(&self) -> (P2pPath, Option<u64>) {
        (self.cell.get(), self.cell.volunteer_via())
    }
}

/// Starts the loop and the played moves on a route through `FIRST`, whose word is off, under
/// `gates`.
fn started(gates: ClassGates) -> Pair {
    started_on(gates, |cell| attach_volunteer(cell, FIRST, Declined))
}

/// As [`started`], on the route `attach` puts the connection on.
fn started_on(gates: ClassGates, attach: impl FnOnce(&P2pPathCell)) -> Pair {
    let cell = P2pPathCell::server_relayed();
    cell.set_gates(gates);
    attach(&cell);
    cell.move_slot().enable_moves();
    cell.move_slot().vpn_wants().set_remake_read(true);
    let pair = Pair {
        cell: cell.clone(),
        asks: Arc::default(),
    };
    let (asks, mover) = (pair.asks.clone(), cell.clone());
    tokio::task::spawn_local(async move {
        loop {
            mover.move_slot().asked().await;
            let ask = mover.move_slot().take_ask().expect("an ask");
            asks.lock().unwrap().push((Instant::now(), ask));
            if let (MoveAsk::To(P2pPath::PeerRelay), Some(held)) = (ask, mover.both_hold()) {
                attach_volunteer(&mover, held, Relays);
            }
        }
    });
    let ports = CellPorts::of(&cell);
    let clock = Arc::new(RuntimeClock::new());
    tokio::task::spawn_local(run_remake(ports, BACKOFF, clock));
    pair
}

/// TURN may not carry VPN here, so the second volunteer is the route that would. Control: leave
/// `Toward::Volunteer` out of `CellPorts::toward` and nothing is asked.
#[tokio::test(start_paused = true)]
async fn a_volunteer_turning_vpn_off_with_another_who_relays_moves_there_and_vpn_flows() {
    local(async {
        let pair = started(gates_on(false, true));
        let mut want = want_on(&pair.cell);
        let refused = VpnPathRefusal::VolunteerNotRelaying {
            path: PathKind::PeerRelay,
        };
        assert_eq!(want.refusal(), Some(refused));
        pair.holds_relaying(SECOND);
        after(BACKOFF.wait(0) + MOMENT).await;
        assert_eq!(pair.asks(), [MoveAsk::To(P2pPath::PeerRelay)]);
        assert_eq!(pair.route(), (P2pPath::PeerRelay, Some(SECOND)));
        tokio::time::timeout(MOMENT, want.carried())
            .await
            .expect("VPN flows on the second volunteer's route");
        after(HOUR).await;
        assert_eq!(
            pair.asks().len(),
            1,
            "asked again from a route that carries VPN"
        );
    })
    .await;
}

/// The due attempts with no route at hand count as attempts: once a relaying volunteer's route is
/// held, it is asked for at the next due time of the grown wait, not `wait(0)` later; a held route
/// that would not carry VPN is no route at hand. Control: leave `failures` alone when `toward` is
/// `None` and the ask comes `wait(0)` after the route; drop `held_carries_vpn()` from
/// `CellPorts::route` and the route that refuses VPN is asked for.
#[tokio::test(start_paused = true)]
async fn with_no_route_that_would_carry_it_the_route_is_kept_and_the_wait_grows() {
    local(async {
        let pair = started(gates_on(false, true));
        let began = Instant::now();
        let _want = want_on(&pair.cell);
        pair.holds(SECOND, false);
        after(2 * HOUR).await;
        assert!(
            pair.asks().is_empty(),
            "moved onto a route that refuses VPN"
        );
        assert_eq!(pair.route(), (P2pPath::PeerRelay, Some(FIRST)));
        assert_eq!(pair.cell.path_of(PathClass::Msg), P2pPath::PeerRelay);
        assert!(pair
            .cell
            .class_gates()
            .permits(P2pPath::PeerRelay, PathClass::Msg));
        let held_at = Instant::now();
        pair.holds_relaying(SECOND);
        let next_due = (0..)
            .scan(began, |at, n| {
                *at += BACKOFF.wait(n);
                Some(*at)
            })
            .find(|due| *due > held_at)
            .unwrap();
        assert!(
            next_due - held_at > BACKOFF.wait(0) + MOMENT,
            "{:?}",
            next_due - held_at
        );
        after(BACKOFF.wait(0) + MOMENT).await;
        assert!(pair.asks().is_empty(), "the wait did not grow");
        tokio::time::sleep_until(next_due + MOMENT).await;
        assert_eq!(pair.asks(), [MoveAsk::To(P2pPath::PeerRelay)]);
        assert_eq!(pair.route(), (P2pPath::PeerRelay, Some(SECOND)));
    })
    .await;
}

/// The remake is driven by the route it would reach: with the rule closing TURN to VPN, a pair on
/// TURN moves onto a relaying volunteer's route at hand. Control: count only `RelayNotOurs` and
/// `VolunteerNotRelaying` as refusals worth a move in `RemakeRoute::verdict` and nothing is asked.
#[tokio::test(start_paused = true)]
async fn a_rule_closing_turn_to_vpn_moves_onto_a_relaying_volunteer_at_hand() {
    local(async {
        let pair = started_on(gates_on(false, true), |cell| {
            attach_turn(cell, Some(ThirdParty))
        });
        let mut want = want_on(&pair.cell);
        let closed = VpnPathRefusal::RelayNotAllowed {
            path: PathKind::Turn,
        };
        assert_eq!(want.refusal(), Some(closed));
        pair.holds_relaying(SECOND);
        after(BACKOFF.wait(0) + MOMENT).await;
        assert_eq!(pair.asks(), [MoveAsk::To(P2pPath::PeerRelay)]);
        assert_eq!(pair.route(), (P2pPath::PeerRelay, Some(SECOND)));
        tokio::time::timeout(MOMENT, want.carried())
            .await
            .expect("VPN flows on the volunteer's route");
    })
    .await;
}

/// Where the rule lets VPN take TURN, our relays are asked for before a volunteer's route, and
/// the volunteer's once the try on ours left the route where it was; a pin holds the route:
/// nothing is asked while it does. Control: swap the order in `RemakeRoute::toward` and the first
/// assertion fails; drop `turn_failed` and the second does; drop `|| self.pinned` and the pinned
/// pair is asked.
#[tokio::test(start_paused = true)]
async fn our_relays_come_before_a_volunteer_and_a_pin_holds_the_route() {
    local(async {
        let pair = started(gates(true));
        let pinned = started(gates(true));
        pinned
            .cell
            .pin_path(TrafficClass::Reliable, Some(RankedPath::Volunteer));
        let _wants = (want_on(&pair.cell), want_on(&pinned.cell));
        pair.holds_relaying(SECOND);
        pinned.holds_relaying(SECOND);
        after(BACKOFF.wait(0) + MOMENT).await;
        assert_eq!(pair.asks(), [MoveAsk::OurRelay]);
        after(BACKOFF.wait(1)).await;
        assert_eq!(
            pair.asks(),
            [MoveAsk::OurRelay, MoveAsk::To(P2pPath::PeerRelay)]
        );
        assert_eq!(pair.route(), (P2pPath::PeerRelay, Some(SECOND)));
        after(2 * HOUR).await;
        assert!(pinned.asks().is_empty(), "asked under a pin");
        assert_eq!(pinned.route(), (P2pPath::PeerRelay, Some(FIRST)));
    })
    .await;
}
