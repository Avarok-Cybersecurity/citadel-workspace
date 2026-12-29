//! What the unattended account says to a peer's request: the peers its file accepts are
//! registered and connected, with UDP for the VPN; every other is declined. Pure.

/// The peers the file accepts, by username, and the accounts learned to be them.
pub(super) struct Acceptance {
    usernames: BTreeSet<String>,
    cids: BTreeSet<u64>,
}

impl Acceptance {
    pub(super) fn new(usernames: &[String]) -> Self {
        Self {
            usernames: usernames.iter().cloned().collect(),
            cids: BTreeSet::new(),
        }
    }

    /// Account `cid` is `username`: kept if the file accepts that name.
    pub(super) fn learn(&mut self, cid: u64, username: &str) {
        if self.usernames.contains(username) {
            let _new = self.cids.insert(cid);
        }
    }

    pub(super) fn accepts(&self, cid: u64) -> bool {
        self.cids.contains(&cid)
    }

    /// The accounts accepted so far.
    pub(super) fn cids(&self) -> &BTreeSet<u64> {
        &self.cids
    }
}

use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, PeerConnectNotification,
    PeerRegisterNotification,
};
use citadel_sdk::prelude::{SessionSecuritySettings, UdpMode};
use std::collections::BTreeSet;
use uuid::Uuid;

/// What a peer asks of the unattended account.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Asked {
    Register,
    Connect,
}

/// The peer `note` asks session `me` about, what it asks, and its username when the note says.
pub(super) fn asked(note: &InternalServiceResponse, me: u64) -> Option<(u64, Asked, Option<&str>)> {
    match note {
        InternalServiceResponse::PeerRegisterNotification(PeerRegisterNotification {
            cid,
            peer_cid,
            peer_username,
            ..
        }) if *cid == me => Some((*peer_cid, Asked::Register, Some(peer_username.as_str()))),
        InternalServiceResponse::PeerConnectNotification(PeerConnectNotification {
            cid,
            peer_cid,
            answered_by_agent: false,
            ..
        }) if *cid == me => Some((*peer_cid, Asked::Connect, None)),
        _ => None,
    }
}

/// The request that answers `note` for session `me`, if it asks for one: by the file's names.
pub(super) fn answer(
    note: &InternalServiceResponse,
    me: u64,
    accepted: &mut Acceptance,
    settings: SessionSecuritySettings,
) -> Option<InternalServiceRequest> {
    let (peer, what, username) = asked(note, me)?;
    if let Some(username) = username {
        accepted.learn(peer, username);
    }
    Some(reply(what, me, peer, accepted.accepts(peer), settings))
}

/// Session `me`'s answer to `peer`, which asked `what`.
pub(super) fn reply(
    what: Asked,
    me: u64,
    peer: u64,
    accept: bool,
    settings: SessionSecuritySettings,
) -> InternalServiceRequest {
    let request_id = Uuid::new_v4();
    match (what, accept) {
        (Asked::Register, true) => InternalServiceRequest::PeerRegister {
            request_id,
            cid: me,
            peer_cid: peer,
            session_security_settings: settings,
            connect_after_register: false,
            peer_session_password: None,
        },
        (Asked::Register, false) => InternalServiceRequest::PeerRegisterRespond {
            request_id,
            cid: me,
            peer_cid: peer,
            accept: false,
        },
        (Asked::Connect, true) => connect(me, peer, settings),
        (Asked::Connect, false) => InternalServiceRequest::PeerConnectAccept {
            request_id,
            cid: me,
            peer_cid: peer,
            accept: false,
            udp_mode: UdpMode::Disabled,
            session_security_settings: settings,
            peer_session_password: None,
            turn: None,
        },
    }
}

/// A connection to `peer_cid` with UDP: the VPN's datagrams ride its channel.
pub(super) fn connect(
    me: u64,
    peer_cid: u64,
    settings: SessionSecuritySettings,
) -> InternalServiceRequest {
    InternalServiceRequest::PeerConnect {
        request_id: Uuid::new_v4(),
        cid: me,
        peer_cid,
        udp_mode: UdpMode::Enabled,
        session_security_settings: settings,
        peer_session_password: None,
        turn: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_sdk::prelude::default_session_security_settings;

    fn register_from(peer_cid: u64) -> InternalServiceResponse {
        InternalServiceResponse::PeerRegisterNotification(PeerRegisterNotification {
            cid: 1,
            peer_cid,
            peer_username: format!("user{peer_cid}"),
            request_id: None,
        })
    }

    fn connect_from(peer_cid: u64, answered_by_agent: bool) -> InternalServiceResponse {
        InternalServiceResponse::PeerConnectNotification(PeerConnectNotification {
            cid: 1,
            peer_cid,
            session_security_settings: default_session_security_settings(),
            udp_mode: UdpMode::Enabled,
            request_id: None,
            answered_by_agent,
        })
    }

    /// The file accepts `user7`, not yet seen.
    fn said(note: InternalServiceResponse) -> Option<InternalServiceRequest> {
        let mut accepted = Acceptance::new(&["user7".to_string()]);
        answer(&note, 1, &mut accepted, default_session_security_settings())
    }

    #[test]
    fn an_accepted_peer_is_registered_by_its_name_then_connected_with_udp() {
        let mut accepted = Acceptance::new(&["user7".to_string()]);
        let settings = default_session_security_settings();
        let mut say = |note| answer(&note, 1, &mut accepted, settings);
        assert!(matches!(
            say(register_from(7)),
            Some(InternalServiceRequest::PeerRegister {
                cid: 1,
                peer_cid: 7,
                ..
            })
        ));
        assert!(matches!(
            say(connect_from(7, false)),
            Some(InternalServiceRequest::PeerConnect {
                cid: 1,
                peer_cid: 7,
                udp_mode: UdpMode::Enabled,
                ..
            })
        ));
    }

    #[test]
    fn an_unregistered_name_is_not_accepted_on_connect() {
        assert!(matches!(
            said(connect_from(7, false)),
            Some(InternalServiceRequest::PeerConnectAccept { accept: false, .. })
        ));
    }

    #[test]
    fn any_other_peer_is_declined() {
        assert!(matches!(
            said(register_from(8)),
            Some(InternalServiceRequest::PeerRegisterRespond { accept: false, .. })
        ));
        assert!(matches!(
            said(connect_from(8, false)),
            Some(InternalServiceRequest::PeerConnectAccept { accept: false, .. })
        ));
    }

    #[test]
    fn what_the_agent_answers_itself_or_another_session_gets_is_left_alone() {
        assert!(said(connect_from(7, true)).is_none());
        let mut accepted = Acceptance::new(&["user7".to_string()]);
        let settings = default_session_security_settings();
        assert!(answer(&register_from(7), 2, &mut accepted, settings).is_none());
        assert!(
            !accepted.accepts(7),
            "another session's request teaches nothing"
        );
    }
}
