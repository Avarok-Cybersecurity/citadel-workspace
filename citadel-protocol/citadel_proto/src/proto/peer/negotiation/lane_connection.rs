//! Which connections run a negotiation lane, and the id each lane names its frames with. A P2P
//! connection always does, under its connection id. A client-server connection does once the
//! other end is at `C2S_NEGOTIATION_SINCE` (docs/plans/vpn/03-roles-and-capabilities.md), so a
//! Hello with this node's VPN roles reaches the server too; both ends read the other's version
//! from the connect exchange, so both decide alike and an older end is never sent a lane frame.

use crate::proto::disconnect_tracker::DisconnectToken;
use crate::proto::state_container::VirtualConnectionType;
use citadel_negotiation::ConnectionId;

/// Whether the lane runs on a client-server connection whose other end is at `peer_version`.
pub fn c2s_lane_runs(peer_version: Option<u32>) -> bool {
    crate::constants::protocol_version_at_least(
        peer_version,
        crate::constants::C2S_NEGOTIATION_SINCE,
    )
}

/// The lane's connection id, or `None` for a connection that runs no lane. A client-server
/// connection is named by the client's CID, which both ends know and no other C2S lane of either
/// end shares.
pub(crate) fn lane_connection(
    vconn_type: VirtualConnectionType,
    disconnect_token: Option<DisconnectToken>,
    peer_version: Option<u32>,
) -> Option<ConnectionId> {
    match (vconn_type, disconnect_token) {
        (VirtualConnectionType::LocalGroupPeer { .. }, Some(token)) => {
            Some(ConnectionId(token.connection_id.0))
        }
        (VirtualConnectionType::LocalGroupServer { session_cid }, _)
            if c2s_lane_runs(peer_version) =>
        {
            Some(ConnectionId(u128::from(session_cid)))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proto::remote::Ticket;
    use embedded_semver::Semver;

    fn at(patch: u8) -> Option<u32> {
        let (major, minor, _) = crate::constants::C2S_NEGOTIATION_SINCE;
        Semver::new(major as usize, minor as usize, patch as usize)
            .to_u32()
            .ok()
    }

    const GATE: u8 = crate::constants::C2S_NEGOTIATION_SINCE.2;
    const C2S: VirtualConnectionType = VirtualConnectionType::LocalGroupServer { session_cid: 42 };

    #[test]
    fn a_client_server_lane_runs_only_at_the_gate() {
        assert_eq!(lane_connection(C2S, None, at(GATE)), Some(ConnectionId(42)));
        assert_eq!(
            lane_connection(C2S, None, at(GATE + 1)),
            Some(ConnectionId(42))
        );
        assert_eq!(lane_connection(C2S, None, at(GATE - 1)), None);
        assert_eq!(lane_connection(C2S, None, None), None);
    }

    #[test]
    fn a_p2p_lane_runs_under_its_connection_id_whatever_the_version() {
        let p2p = VirtualConnectionType::LocalGroupPeer {
            session_cid: 1,
            peer_cid: 2,
        };
        let token = DisconnectToken {
            cid: 1,
            connection_id: Ticket(77),
        };
        assert_eq!(
            lane_connection(p2p, Some(token), None),
            Some(ConnectionId(77))
        );
        assert_eq!(lane_connection(p2p, None, at(GATE)), None);
    }
}
