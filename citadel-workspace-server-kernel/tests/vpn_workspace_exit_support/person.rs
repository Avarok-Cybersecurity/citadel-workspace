//! The member as a person has it: the agent an installed one, with no start-up file, and one
//! window that signed the account in.

use super::outage::{Ground, Names};
use super::*;
use citadel_internal_service::kernel::notices::NoticeToken;
use citadel_internal_service::{AGENT_SUPERVISOR, SERVER_RECONNECT};
use citadel_internal_service_test_common::stored_agent::stored_agent_reconnecting;
use citadel_internal_service_test_common::{open_localhost_connection, TEST_NOTICE_TOKEN};
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, TrayVpn, VpnBlock, VpnView,
};
use citadel_sdk::prelude::{default_session_security_settings, ConnectMode, UdpMode};
use tokio::sync::mpsc;
use tokio::time::timeout;

/// What an agent runs on: a process that ends takes its background tasks with it, so none of one
/// agent's is still at work on the store when the next one opens it.
struct OwnRuntime(Option<tokio::runtime::Runtime>);

impl OwnRuntime {
    async fn ends(mut self) {
        let runtime = self.0.take().expect("it runs until it ends");
        let end = move || runtime.shutdown_timeout(crate::vpn_members::WITHIN);
        tokio::task::spawn_blocking(end).await.unwrap();
    }
}

impl Drop for OwnRuntime {
    fn drop(&mut self) {
        if let Some(runtime) = self.0.take() {
            runtime.shutdown_background();
        }
    }
}

/// A person's agent, and the window that stays open. `cid` is 0 until an account is signed in.
pub struct Person {
    pub agent: StoredAgent,
    pub cid: u64,
    runs_on: OwnRuntime,
    window: (
        mpsc::UnboundedSender<InternalServiceRequest>,
        mpsc::UnboundedReceiver<InternalServiceResponse>,
    ),
}

impl Person {
    /// What the window is answered to `ask` about the VPN.
    pub async fn vpn(&mut self, ask: impl FnOnce(uuid::Uuid) -> InternalServiceRequest) -> VpnView {
        let id = uuid::Uuid::new_v4();
        self.window.0.send(ask(id)).unwrap();
        self.answer(|response| match response {
            InternalServiceResponse::VpnSettings(view) if view.request_id == Some(id) => Some(view),
            InternalServiceResponse::VpnSettingsFailure(why) => panic!("refused: {why:?}"),
            _ => None,
        })
        .await
    }

    /// What the switch outside the page is answered: with `set`, once it was clicked.
    pub async fn tray(&mut self, set: Option<bool>) -> TrayVpn {
        let (request_id, token) = (uuid::Uuid::new_v4(), TEST_NOTICE_TOKEN.to_owned());
        let ask = match set {
            Some(enabled) => InternalServiceRequest::NoticeSetVpn {
                request_id,
                token,
                enabled,
            },
            None => InternalServiceRequest::NoticeVpn { request_id, token },
        };
        self.window.0.send(ask).unwrap();
        self.answer(|response| match response {
            InternalServiceResponse::NoticeVpn(shown) if shown.request_id == Some(request_id) => {
                Some(shown)
            }
            InternalServiceResponse::NoticeFailure(why) => panic!("refused: {why:?}"),
            _ => None,
        })
        .await
    }

    /// The window ends the kill switch's block.
    pub async fn ends_the_block(&mut self) -> VpnBlock {
        let request_id = uuid::Uuid::new_v4();
        let end = InternalServiceRequest::EndVpnBlock { request_id };
        self.window.0.send(end).unwrap();
        self.answer(|response| match response {
            InternalServiceResponse::VpnBlock(block) => Some(block),
            InternalServiceResponse::VpnBlockFailure(why) => panic!("refused: {why:?}"),
            _ => None,
        })
        .await
    }

    async fn answer<A>(&mut self, is: impl Fn(InternalServiceResponse) -> Option<A>) -> A {
        let answered = async {
            loop {
                let response = self.window.1.recv().await.expect("the window stays open");
                if let Some(answer) = is(response) {
                    return answer;
                }
            }
        };
        timeout(crate::vpn_members::WITHIN, answered)
            .await
            .expect("answered")
    }

    /// The agent ends.
    pub async fn leaves(self) {
        self.runs_on.ends().await;
    }
}

/// The member's agent on its own store, its helper `ground`'s, signed in by a window.
pub async fn signed_in(ground: &Ground, names: &Names) -> Person {
    signed_in_over(ground, names, ground.helper.socket.clone()).await
}

/// An agent on `store` with nobody signed in, its helper the one on `socket`, and its window.
pub async fn nobody_signed_in(store: &std::path::Path, socket: std::path::PathBuf) -> Person {
    let configure = |agent: StoredAgent| {
        agent
            .with_supervisor(AGENT_SUPERVISOR)
            .with_vpn_helper(socket)
            .with_lists_from_uncertified_servers()
            .with_notice_token(NoticeToken::new(TEST_NOTICE_TOKEN.to_owned()).unwrap())
    };
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let store = store.to_path_buf();
    let starts = async move {
        let started = stored_agent_reconnecting(&store, SERVER_RECONNECT, configure).await;
        started.map_err(|why| why.to_string())
    };
    let (addr, agent, _node) = runtime.spawn(starts).await.unwrap().unwrap();
    let window = open_localhost_connection(addr).await.unwrap();
    Person {
        agent,
        cid: 0,
        runs_on: OwnRuntime(Some(runtime)),
        window,
    }
}

/// As [`signed_in`], its helper the one on `socket`.
pub async fn signed_in_over(ground: &Ground, names: &Names, socket: std::path::PathBuf) -> Person {
    let mut person = nobody_signed_in(ground.stores.1.path(), socket).await;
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
    person.window.0.send(connect).unwrap();
    person.cid = person
        .answer(|response| match response {
            InternalServiceResponse::ConnectSuccess(success) => Some(success.cid),
            InternalServiceResponse::ConnectFailure(why) => panic!("not signed in: {why:?}"),
            _ => None,
        })
        .await;
    person
}
