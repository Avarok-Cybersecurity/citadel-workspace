//! Connections on TURN routes of a given owner, under a stamped plan with the admin's switch on or
//! off: what the VPN path tests build (`vpn_path_gate`, `vpn_want`).

use crate::proto::peer::class_gates::ClassGates;
use crate::proto::peer::p2p_path::{P2pPathCell, P2pRoute};
use crate::proto::peer::p2p_path_quality::RouteQuality;
use crate::proto::peer::p2p_volunteer_vpn::VolunteerVpn;
use crate::proto::peer::vpn_want::VpnWant;
use citadel_types::proto::{
    EffectivePlan, PathClass, PathClasses, PathKind, PlannedPath, RelayClass,
};
use citadel_wire::udp_traversal::turn_relay::{RelayChoice, TurnRelayIdentity};
use std::sync::Arc;
use std::time::Duration;

/// The gates a stamped plan gives when the admin's switch is `on`: VPN on Direct always, and on
/// Turn and PeerRelay only with the switch (what the server's policy function stamps, 08 §8.3).
pub(crate) fn gates(switch_on: bool) -> ClassGates {
    gates_on(switch_on, switch_on)
}

/// The gates of a plan letting VPN take TURN when `turn` and a volunteer's route when
/// `peer_relay`.
pub(crate) fn gates_on(turn: bool, peer_relay: bool) -> ClassGates {
    let classes = |vpn: bool| match vpn {
        true => PathClasses::of(&PathClass::EVERY),
        false => PathClasses::ALL,
    };
    let path = |kind, classes| PlannedPath {
        kind,
        attempt_timeout: Duration::from_secs(5),
        classes,
    };
    ClassGates::from_plan(&EffectivePlan {
        paths: vec![
            path(PathKind::Direct, classes(true)),
            path(PathKind::Turn, classes(turn)),
            path(PathKind::PeerRelay, classes(peer_relay)),
            path(PathKind::ServerRelay, classes(false)),
        ],
        forwarder: None,
    })
}

/// A connection on a TURN route whose relays are `owner`'s, under `gates`.
pub(crate) fn on_turn(owner: Option<RelayClass>, gates: ClassGates) -> P2pPathCell {
    let cell = P2pPathCell::server_relayed();
    cell.set_gates(gates);
    attach_turn(&cell, owner);
    cell
}

/// Moves `cell` onto a new TURN route whose relays are `owner`'s, as an attach does.
pub(crate) fn attach_turn(cell: &P2pPathCell, owner: Option<RelayClass>) {
    let quality = RouteQuality {
        relay: RelayChoice {
            owner,
            ..RelayChoice::default()
        },
        rtt: None,
    };
    let route = P2pRoute::Turn {
        relayed_both: false,
    };
    cell.set_attached(route, quality);
}

/// Moves `cell` onto a TURN route this end allocated on a relay of ours, which it knows by name.
pub(crate) fn named_turn(cell: &P2pPathCell) {
    let quality = RouteQuality {
        relay: RelayChoice {
            relay: TurnRelayIdentity::new("a relay", None),
            owner: Some(RelayClass::Ours),
            ..RelayChoice::default()
        },
        rtt: None,
    };
    let route = P2pRoute::Turn {
        relayed_both: false,
    };
    cell.set_attached(route, quality);
}

/// Moves `cell` onto the route held through `forwarder`, as the PeerRelay stage and its attach
/// do, the volunteer's word being `vpn`.
pub(crate) fn attach_volunteer(cell: &P2pPathCell, forwarder: u64, vpn: VolunteerVpn) {
    let slot = cell.volunteer_slot();
    if slot.forwarder() != Some(forwarder) {
        slot.held(forwarder, PathClasses::of(&PathClass::EVERY));
    }
    slot.taken();
    cell.set_attached(P2pRoute::PeerRelay, RouteQuality::default());
    cell.set_volunteer_vpn(vpn);
}

/// A want reading `cell`'s own refusal, as a peer channel's sender does.
pub(crate) fn want_on(cell: &P2pPathCell) -> VpnWant {
    let read = cell.clone();
    VpnWant::new(Some(cell.clone()), Arc::new(move || read.vpn_refusal()))
}
