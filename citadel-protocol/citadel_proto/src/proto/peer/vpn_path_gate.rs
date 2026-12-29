//! Whether VPN traffic may take a connection's current path (docs/plans/vpn/08-relay-and-paths.md
//! §8.3): the policy's class gate for the path, and on TURN the relays the route crosses. One TURN
//! rule covers relays of every owner, so a TURN route carries VPN only when every relay on it is
//! known to be ours ([`RelayClass::of_route`]); a third party's, an unspoken-for one and an older
//! end's all read as not ours. A volunteer's route carries VPN only on its own VPN channel, while
//! the volunteer says it relays it ([`VolunteerVpn`]).

use citadel_types::proto::vpn::VpnPathRefusal;
use citadel_types::proto::{PathClass, RelayClass};

use super::p2p_path::{P2pPath, P2pPathCell};
use super::p2p_volunteer_vpn::VolunteerVpn;

/// Why VPN traffic may not take `on`, if it may not: `permitted` is the policy's class gate for
/// it, `owner` whose relays the route crosses (read only on TURN), and `volunteer` what the
/// volunteer forwarding it says (read only on PeerRelay). A closed rule is told apart from a
/// relay that may not carry it, because only the second heals.
pub(crate) fn vpn_refusal(
    permitted: bool,
    on: P2pPath,
    owner: Option<RelayClass>,
    volunteer: VolunteerVpn,
) -> Option<VpnPathRefusal> {
    let path = on.kind();
    match on {
        _ if !permitted => Some(VpnPathRefusal::RelayNotAllowed { path }),
        P2pPath::Turn if owner != Some(RelayClass::Ours) => {
            Some(VpnPathRefusal::RelayNotOurs { path })
        }
        P2pPath::PeerRelay if volunteer != VolunteerVpn::Relays => {
            Some(VpnPathRefusal::VolunteerNotRelaying { path })
        }
        _ => None,
    }
}

impl P2pPathCell {
    /// Why VPN traffic may not take the path this connection carries it on now, if it may not:
    /// read for every VPN packet, and what a tunnel waiting on the connection shows.
    pub fn vpn_refusal(&self) -> Option<VpnPathRefusal> {
        let on = self.path_of(PathClass::Vpn);
        let permitted = self.class_gates().permits(on, PathClass::Vpn);
        vpn_refusal(permitted, on, self.relay_owner(), self.volunteer_vpn())
    }
}

#[cfg(test)]
#[path = "vpn_path_gate_tests.rs"]
mod tests;
