//! The member as a person has it: the agent an installed one, with no start-up file, and one
//! window that signed the account in.

use super::outage::{Ground, Names};
use super::*;
use citadel_internal_service::{AGENT_SUPERVISOR, SERVER_RECONNECT};
use citadel_internal_service_test_common::open_localhost_connection;
use citadel_internal_service_test_common::stored_agent::stored_agent_reconnecting;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prelude::{default_session_security_settings, ConnectMode, UdpMode};
use tokio::sync::mpsc;
use tokio::time::timeout;

/// A signed-in person's agent, and the window that stays open.
pub struct Person {
    pub agent: TestService,
    pub cid: u64,
    _window: (
        mpsc::UnboundedSender<InternalServiceRequest>,
        mpsc::UnboundedReceiver<InternalServiceResponse>,
    ),
}

/// The member's agent on its own store, its helper `ground`'s, signed in by a window.
pub async fn signed_in(ground: &Ground, names: &Names) -> Person {
    signed_in_over(ground, names, ground.helper.socket.clone()).await
}

/// As [`signed_in`], its helper the one on `socket`.
pub async fn signed_in_over(ground: &Ground, names: &Names, socket: std::path::PathBuf) -> Person {
    let configure = |agent: TestService| {
        agent
            .with_supervisor(AGENT_SUPERVISOR)
            .with_vpn_helper(socket)
            .with_lists_from_uncertified_servers()
    };
    let store = ground.stores.1.path();
    let (addr, agent, _running) = stored_agent_reconnecting(store, SERVER_RECONNECT, configure)
        .await
        .unwrap();
    let (tx, mut rx) = open_localhost_connection(addr).await.unwrap();
    let connect = InternalServiceRequest::Connect {
        request_id: uuid::Uuid::new_v4(),
        username: names.member.into(),
        server_address: ground.server.addr.to_string(),
        password: Some(password(names.member)),
        security_key: false,
        recovery_phrase: None,
        admission_token: None,
        resume_lifetime_s: None,
        connect_mode: ConnectMode::Standard { force_login: false },
        udp_mode: UdpMode::Disabled,
        keep_alive_timeout: None,
        session_security_settings: default_session_security_settings(),
        server_password: None,
    };
    tx.send(connect).unwrap();
    let cid = timeout(crate::vpn_members::WITHIN, async {
        loop {
            match rx.recv().await.expect("the window stays open") {
                InternalServiceResponse::ConnectSuccess(success) => return success.cid,
                InternalServiceResponse::ConnectFailure(why) => panic!("not signed in: {why:?}"),
                _ => {}
            }
        }
    })
    .await
    .expect("signed in");
    let _window = (tx, rx);
    Person {
        agent,
        cid,
        _window,
    }
}
