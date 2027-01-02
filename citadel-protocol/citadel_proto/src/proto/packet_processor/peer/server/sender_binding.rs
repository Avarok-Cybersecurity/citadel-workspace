//! A server acts only on the CID it authenticated.
//!
//! A signal names its sender in its body: the `session_cid` of its connection type, or a
//! `session_cid` field. A client always names itself there (a response reverses the request's
//! connection type, so its sender comes first too). The server reads the sender from the session
//! the signal arrived on and writes it into every one of those fields before it acts, so each
//! registration, deregistration, connection, key exchange and group lookup it performs, and every
//! signal it relays, is the authenticated session's own.
//!
//! A registration request and its answer also carry a username, which the receiving node keeps
//! as its peer's name. That is the name this server records for the session's account, written
//! here like the CID. A session whose account has no recorded name sends no registration. A
//! registration held for a peer that was away is named the same way when it is delivered
//! (`peer::mailbox`).

use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::peer_layer::{PeerResponse, PeerSignal};
use crate::proto::session::CitadelSession;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::proto::{ClientConnectionType, PeerConnectionType};

/// The account a server's session authenticated as. Made only from the session.
pub(crate) struct Sender {
    cid: u64,
    username: Option<String>,
}

impl Sender {
    /// `None` until the session has signed in.
    pub(crate) fn of<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) -> Option<Self> {
        let cid = session.session_cid.get()?;
        let username = inner_state!(session.state_container)
            .cnac
            .as_ref()
            .map(|account| account.get_username())
            .filter(|name| !name.is_empty());
        Some(Self { cid, username })
    }

    pub(crate) fn cid(&self) -> u64 {
        self.cid
    }
}

/// A registration from a session whose account has no recorded username, for `peer_cid`.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct SenderUnnamed {
    pub(crate) peer_cid: u64,
}

/// `signal`, with every sender field set to the authenticated `sender`.
pub(crate) fn as_sent_by(
    mut signal: PeerSignal,
    sender: &Sender,
) -> Result<PeerSignal, SenderUnnamed> {
    let Sender { cid, username } = sender;
    let sender = *cid;
    match &mut signal {
        PeerSignal::PostRegister {
            peer_conn_type,
            inviter_username,
            invitee_response,
            ..
        } => {
            set_peer_sender(peer_conn_type, sender);
            let name = username.clone().ok_or(SenderUnnamed {
                peer_cid: peer_conn_type.get_original_target_cid(),
            })?;
            name_registration(inviter_username, invitee_response, name);
        }
        PeerSignal::Deregister { peer_conn_type }
        | PeerSignal::PostConnect { peer_conn_type, .. }
        | PeerSignal::Disconnect { peer_conn_type, .. }
        | PeerSignal::DisconnectUDP { peer_conn_type, .. }
        | PeerSignal::PostFileUploadRequest { peer_conn_type, .. }
        | PeerSignal::AcceptFileUploadRequest { peer_conn_type, .. }
        | PeerSignal::DeregistrationSuccess { peer_conn_type }
        | PeerSignal::Kex { peer_conn_type, .. }
        | PeerSignal::WebRtcSignaling { peer_conn_type, .. }
        | PeerSignal::P2pResume { peer_conn_type, .. }
        | PeerSignal::SignalError {
            peer_connection_type: peer_conn_type,
            ..
        } => set_peer_sender(peer_conn_type, sender),
        PeerSignal::GetRegisteredPeers { peer_conn_type, .. }
        | PeerSignal::GetMutuals {
            v_conn_type: peer_conn_type,
            ..
        } => set_client_sender(peer_conn_type, sender),
        PeerSignal::BroadcastConnected { session_cid, .. }
        | PeerSignal::SignInManagement { session_cid, .. }
        | PeerSignal::GetEndedPairs { session_cid, .. }
        | PeerSignal::AddressWish { session_cid, .. } => *session_cid = sender,
        PeerSignal::SignalReceived { .. } => {}
    }
    Ok(signal)
}

/// Writes `name`, the username recorded for a registration's sender, where the signal carries
/// its sender's name: beside the request or answer, and inside an acceptance.
pub(crate) fn name_registration(
    inviter_username: &mut String,
    invitee_response: &mut Option<PeerResponse>,
    name: String,
) {
    if let Some(PeerResponse::Accept(Some(accepted_as))) = invitee_response {
        accepted_as.clone_from(&name);
    }
    *inviter_username = name;
}

fn set_peer_sender(conn: &mut PeerConnectionType, sender: u64) {
    match conn {
        PeerConnectionType::LocalGroupPeer { session_cid, .. }
        | PeerConnectionType::ExternalGroupPeer { session_cid, .. } => *session_cid = sender,
    }
}

fn set_client_sender(conn: &mut ClientConnectionType, sender: u64) {
    match conn {
        ClientConnectionType::Server { session_cid }
        | ClientConnectionType::Extended { session_cid, .. } => *session_cid = sender,
    }
}

#[cfg(test)]
#[path = "sender_binding_tests.rs"]
mod tests;
