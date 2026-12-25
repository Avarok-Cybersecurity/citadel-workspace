use super::*;
use crate::proto::peer::peer_crypt::KeyExchangeProcess;
use citadel_types::proto::UdpMode;

const SESSION: u64 = 10;
const NAMED: u64 = 77;
const PEER: u64 = 20;

fn naming(sender: u64) -> PeerConnectionType {
    PeerConnectionType::LocalGroupPeer {
        session_cid: sender,
        peer_cid: PEER,
    }
}

const RECORDED: &str = "recorded";

fn session(username: Option<&str>) -> Sender {
    Sender {
        cid: SESSION,
        username: username.map(str::to_string),
    }
}

fn bound(signal: PeerSignal) -> PeerSignal {
    as_sent_by(signal, &session(Some(RECORDED))).unwrap()
}

fn registration(response: Option<PeerResponse>) -> PeerSignal {
    PeerSignal::PostRegister {
        peer_conn_type: naming(NAMED),
        inviter_username: "written by the sender".to_string(),
        invitee_username: None,
        ticket_opt: None,
        invitee_response: response,
    }
}

fn bound_conn(signal: PeerSignal) -> PeerConnectionType {
    match bound(signal) {
        PeerSignal::Deregister { peer_conn_type }
        | PeerSignal::PostConnect { peer_conn_type, .. }
        | PeerSignal::Disconnect { peer_conn_type, .. }
        | PeerSignal::Kex { peer_conn_type, .. } => peer_conn_type,
        other => panic!("unexpected {other:?}"),
    }
}

#[test]
fn every_server_handled_peer_signal_names_the_authenticated_sender() {
    let signals = [
        PeerSignal::Deregister {
            peer_conn_type: naming(NAMED),
        },
        PeerSignal::PostConnect {
            peer_conn_type: naming(NAMED),
            ticket_opt: None,
            invitee_response: None,
            session_security_settings: crate::prelude::SessionSecuritySettingsBuilder::default()
                .build()
                .unwrap(),
            udp_mode: UdpMode::Disabled,
            session_password: None,
        },
        PeerSignal::Disconnect {
            peer_conn_type: naming(NAMED),
            disconnect_response: None,
            disconnect_token: None,
            reason: None,
        },
        PeerSignal::Kex {
            peer_conn_type: naming(NAMED),
            kex_payload: KeyExchangeProcess::HolePunchFailed,
            sender_protocol_version: *crate::constants::PROTOCOL_VERSION,
            path: None,
            auth: None,
        },
    ];
    for signal in signals {
        assert_eq!(bound_conn(signal), naming(SESSION));
    }
}

#[test]
fn the_peer_a_signal_is_for_is_kept() {
    let conn = bound_conn(PeerSignal::Deregister {
        peer_conn_type: naming(NAMED),
    });
    assert_eq!(conn.get_original_target_cid(), PEER);
}

#[test]
fn a_list_request_reads_the_authenticated_senders_list() {
    let signal = bound(PeerSignal::GetMutuals {
        v_conn_type: ClientConnectionType::Server { session_cid: NAMED },
        response: None,
    });
    let PeerSignal::GetMutuals { v_conn_type, .. } = signal else {
        panic!("unexpected {signal:?}");
    };
    assert_eq!(v_conn_type.session_cid(), SESSION);
}

#[test]
fn an_honest_signal_is_unchanged() {
    assert_eq!(
        bound_conn(PeerSignal::Deregister {
            peer_conn_type: naming(SESSION),
        }),
        naming(SESSION)
    );
}

#[test]
fn a_registration_and_its_acceptance_carry_the_recorded_username() {
    let written = Some(PeerResponse::Accept(Some("written too".to_string())));
    for response in [None, written, Some(PeerResponse::Decline)] {
        let accepts = matches!(response, Some(PeerResponse::Accept(_)));
        let PeerSignal::PostRegister {
            peer_conn_type,
            inviter_username,
            invitee_response,
            ..
        } = bound(registration(response.clone()))
        else {
            panic!("not a registration");
        };
        assert_eq!(peer_conn_type, naming(SESSION));
        assert_eq!(inviter_username, RECORDED);
        if accepts {
            let accepted_as = match invitee_response {
                Some(PeerResponse::Accept(name)) => name,
                other => panic!("no longer an acceptance: {other:?}"),
            };
            assert_eq!(accepted_as.as_deref(), Some(RECORDED));
        }
    }
}

#[test]
fn a_session_with_no_recorded_username_sends_no_registration() {
    let refused = as_sent_by(registration(None), &session(None));
    assert_eq!(refused.err(), Some(SenderUnnamed { peer_cid: PEER }));
    // Nothing else carries a name.
    let other = PeerSignal::Deregister {
        peer_conn_type: naming(NAMED),
    };
    assert!(as_sent_by(other, &session(None)).is_ok());
}
