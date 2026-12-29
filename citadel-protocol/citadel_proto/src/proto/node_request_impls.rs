//! What a [`NodeRequest`] says of itself: the session it is for, and how it prints.

use super::*;
use std::fmt::{Debug, Formatter};

impl NodeRequest {
    pub fn session_cid(&self) -> Option<u64> {
        match self {
            NodeRequest::RegisterToHypernode(_)
            | NodeRequest::RecoverAccount(_)
            | NodeRequest::EnrolDevice(_) => None,
            NodeRequest::PeerCommand(PeerCommand { session_cid, .. }) => Some(*session_cid),
            NodeRequest::DeregisterFromHypernode(DeregisterFromHypernode {
                session_cid, ..
            }) => Some(*session_cid),
            NodeRequest::ConnectToHypernode(connect) => connect.auth_request.session_cid(),
            NodeRequest::ReKey(rk) => Some(rk.v_conn_type.get_session_cid()),
            NodeRequest::SendObject(SendObject { session_cid, .. }) => Some(*session_cid),
            NodeRequest::PullObject(pull) => Some(pull.v_conn.get_session_cid()),
            NodeRequest::DeleteObject(del) => Some(del.v_conn.get_session_cid()),
            NodeRequest::GroupBroadcastCommand(GroupBroadcastCommand { session_cid, .. }) => {
                Some(*session_cid)
            }
            NodeRequest::DisconnectFromHypernode(DisconnectFromHypernode { session_cid }) => {
                Some(*session_cid)
            }
            NodeRequest::SetPeerTurnConfig(SetPeerTurnConfig { session_cid, .. }) => {
                Some(*session_cid)
            }
            NodeRequest::SetVolunteerRelay(SetVolunteerRelay { session_cid, .. }) => {
                Some(*session_cid)
            }
            NodeRequest::SetPeerConnectIntent(SetPeerConnectIntent { session_cid, .. }) => {
                Some(*session_cid)
            }
            NodeRequest::ProbeServer(ProbeServer { session_cid, .. }) => Some(*session_cid),
            NodeRequest::AbandonSession(AbandonSession { session_cid }) => Some(*session_cid),
            NodeRequest::RepathSession(RepathSession { session_cid }) => Some(*session_cid),
            NodeRequest::WakeHeal(WakeHeal { session_cid }) => Some(*session_cid),
            NodeRequest::MigrateSession(MigrateSession { session_cid, .. }) => Some(*session_cid),
            NodeRequest::AbortLink(_) => None,
            #[cfg(not(target_family = "wasm"))]
            NodeRequest::AttachDatagramPair(request) => Some(request.session_cid),
            NodeRequest::GetActiveSessions => None,
            NodeRequest::Shutdown => None,
        }
    }
}

impl Debug for NodeRequest {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        write!(f, "NodeRequest")
    }
}
