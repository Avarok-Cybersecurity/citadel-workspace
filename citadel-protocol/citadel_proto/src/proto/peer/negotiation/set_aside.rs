//! A dial that reached this side while an exchange with the same peer was in progress.
//!
//! Such a dial is not put to the kernel: the exchange in progress connects the pair and answers
//! it. When that exchange ends with no link (the peer refused it, or it got no answer within
//! its limit), nothing answers the dial any more and it would wait out its connect timeout. So
//! the newest such dial is kept with the exchange, and declined when the exchange ends that
//! way: the dialler hears at once and dials again. Once the exchange has its answer the dial is
//! kept no longer.

use crate::error::NetworkError;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::negotiation::ended_exchange;
use crate::proto::peer::peer_layer::{PeerConnectionType, PeerResponse, PeerSignal};
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::proto::{SessionSecuritySettings, UdpMode};

/// The dial as it arrived.
#[derive(Debug, Clone, Copy)]
pub(crate) struct SetAsideDial {
    pub dial: PeerConnectionType,
    pub ticket: Ticket,
    pub session_security_settings: SessionSecuritySettings,
    pub udp_mode: UdpMode,
}

/// The decline of `dial`, as an application sends it: on the dial's own ticket, toward the
/// dialler.
pub(crate) fn decline_of(
    dial: PeerConnectionType,
    ticket: Ticket,
    session_security_settings: SessionSecuritySettings,
    udp_mode: UdpMode,
) -> PeerSignal {
    PeerSignal::PostConnect {
        peer_conn_type: dial.reverse(),
        ticket_opt: Some(ticket),
        invitee_response: Some(PeerResponse::Decline),
        session_security_settings,
        udp_mode,
        session_password: None,
    }
}

/// Declines `set_aside` through the server. Call it with the session's state not held.
pub(crate) fn decline<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    set_aside: SetAsideDial,
) -> Result<(), NetworkError> {
    let SetAsideDial {
        dial,
        ticket,
        session_security_settings,
        udp_mode,
    } = set_aside;
    log::info!(target: "citadel", "Declining the dial on {ticket}: the exchange it waited behind ended with no link");
    let signal = decline_of(dial, ticket, session_security_settings, udp_mode);
    ended_exchange::send_through_server(session, signal, ticket)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proto::misc::session_security_settings::SessionSecuritySettingsBuilder;

    #[test]
    fn the_decline_goes_to_the_dialler_on_the_dials_ticket() {
        let dial = PeerConnectionType::LocalGroupPeer {
            session_cid: 10,
            peer_cid: 20,
        };
        let settings = SessionSecuritySettingsBuilder::default().build().unwrap();
        let PeerSignal::PostConnect {
            peer_conn_type,
            ticket_opt,
            invitee_response,
            session_password,
            ..
        } = decline_of(dial, Ticket(7), settings, UdpMode::Disabled)
        else {
            panic!("a decline is a connect answer");
        };
        assert_eq!(peer_conn_type.get_original_session_cid(), 20);
        assert_eq!(peer_conn_type.get_original_target_cid(), 10);
        assert_eq!(ticket_opt, Some(Ticket(7)));
        assert!(matches!(invitee_response, Some(PeerResponse::Decline)));
        assert!(session_password.is_none());
    }
}
