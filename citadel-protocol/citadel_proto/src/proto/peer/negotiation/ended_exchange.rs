//! Telling the peer, through the server, that a key exchange ended on this side.
//!
//! An exchange can end on one side alone: its limit passed (`unanswered`), or a stage arrived
//! for an exchange this side no longer holds. Refusing it on its ticket ends the peer's half at
//! once, and the server ends the routes it forged for that exchange.
//!
//! By then the pair may have begun another exchange over the same routes. A server from
//! `LATER_EXCHANGE_ROUTES_KEPT_SINCE` on leaves those routes when a refusal names an earlier
//! exchange; an earlier server would end them under the new one. So the refusal goes only
//! through a server known to be at that release. Through any other, nothing is sent: the peer's
//! half ends at its own limit.

use crate::constants::{protocol_version_at_least, LATER_EXCHANGE_ROUTES_KEPT_SINCE};
use crate::error::NetworkError;
use crate::proto::endpoint_crypto_accessor::EndpointCryptoAccessor;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet_crafter::peer_cmd::craft_peer_signal;
use crate::proto::peer::peer_layer::{PeerConnectionType, PeerSignal};
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::crypto::SecurityLevel;

/// Whether an exchange that ended on this side is refused to the peer through a server whose
/// version this node read as `server_version`. Not through one whose version is unknown.
pub(crate) fn is_refused_through(server_version: Option<u32>) -> bool {
    protocol_version_at_least(server_version, LATER_EXCHANGE_ROUTES_KEPT_SINCE)
}

/// What the peer is told when this side's limit passed.
pub(crate) fn ended_at_the_limit(session_cid: u64, limit_secs: u64) -> String {
    format!("Peer {session_cid} ended the key exchange: no answer within {limit_secs}s")
}

/// The refusal of the exchange on `ticket`, from `session_cid` to `peer_cid`.
pub(crate) fn refusal(
    session_cid: u64,
    peer_cid: u64,
    ticket: Ticket,
    error: String,
) -> PeerSignal {
    PeerSignal::SignalError {
        ticket,
        error,
        peer_connection_type: PeerConnectionType::LocalGroupPeer {
            session_cid,
            peer_cid,
        },
    }
}

/// Sends `signal` to the server on `ticket`. Call it with the session's state not held.
pub(crate) fn send_through_server<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    signal: PeerSignal,
    ticket: Ticket,
) -> Result<(), NetworkError> {
    let timestamp = session.time_tracker.get_global_time_ns();
    let packet = EndpointCryptoAccessor::C2S(session.state_container.clone())
        .borrow_hr(None, |ratchet, _| {
            craft_peer_signal(ratchet, signal, ticket, timestamp, SecurityLevel::Standard)
        })
        .map_err(|err| NetworkError::generic(err.into_string()))??;
    session.send_to_primary_stream(Some(ticket), packet)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::constants::PQ_TRANSPORT_SINCE;
    use embedded_semver::prelude::*;

    fn version(of: (u8, u8, u8)) -> Option<u32> {
        Semver::new(of.0 as _, of.1 as _, of.2 as _).to_u32().ok()
    }

    #[test]
    fn a_server_at_the_release_is_sent_the_refusal() {
        assert!(is_refused_through(version(
            LATER_EXCHANGE_ROUTES_KEPT_SINCE
        )));
    }

    #[test]
    fn an_earlier_server_is_sent_nothing() {
        assert!(!is_refused_through(version(PQ_TRANSPORT_SINCE)));
    }

    #[test]
    fn a_server_whose_version_is_not_known_is_sent_nothing() {
        assert!(!is_refused_through(None));
    }

    #[test]
    fn the_refusal_names_its_sender_and_its_exchange() {
        let PeerSignal::SignalError {
            ticket,
            peer_connection_type,
            ..
        } = refusal(10, 20, Ticket(7), ended_at_the_limit(10, 30))
        else {
            panic!("a refusal");
        };
        assert_eq!(ticket, Ticket(7));
        assert_eq!(peer_connection_type.get_original_session_cid(), 10);
        assert_eq!(peer_connection_type.get_original_target_cid(), 20);
    }
}
