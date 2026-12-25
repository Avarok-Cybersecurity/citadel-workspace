//! Exploring for a volunteer who relays the VPN a pair wants.

use super::{explores_for_vpn, relaying_forwarder};
use crate::proto::peer::p2p_path::P2pPath::{self, Direct, PeerRelay, ServerRelay, Turn};
use citadel_types::proto::vpn::VpnPathRefusal::{self, RelayNotAllowed, RelayNotOurs};
use citadel_types::proto::PathKind;

fn refused(path: P2pPath) -> Option<VpnPathRefusal> {
    Some(RelayNotAllowed { path: path.kind() })
}

/// Control: drop `wanted &&` and the third assertion fails; drop `moves &&` and the fifth does.
#[test]
fn wanted_and_refused_vpn_on_a_route_that_moves_explores_for_any_reason() {
    assert!(explores_for_vpn(Turn, true, refused(Turn)));
    let not_ours = Some(RelayNotOurs {
        path: PathKind::Turn,
    });
    assert!(explores_for_vpn(Turn, true, not_ours));
    assert!(!explores_for_vpn(Turn, false, refused(Turn)));
    assert!(explores_for_vpn(PeerRelay, true, refused(PeerRelay)));
    assert!(!explores_for_vpn(Direct, true, refused(Direct)));
    assert!(!explores_for_vpn(ServerRelay, true, refused(ServerRelay)));
    assert!(!explores_for_vpn(Turn, true, None));
}

/// Control: drop `Some(f) != on` and the volunteer the route is on is asked again.
#[test]
fn the_best_volunteer_who_relays_is_asked_never_the_one_the_route_is_on() {
    let relays = |f: u64| f != 3;
    assert_eq!(relaying_forwarder(&[1, 3, 4], Some(1), relays), Some(4));
    assert_eq!(relaying_forwarder(&[3, 2], None, relays), Some(2));
    assert_eq!(relaying_forwarder(&[1, 3], Some(1), relays), None);
}
