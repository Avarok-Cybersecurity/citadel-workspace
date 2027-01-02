//! The member as a person has it: the agent an installed one, with no start-up file, and one
//! window that signed the account in.

use super::outage::{Ground, Names};
use super::*;
use citadel_internal_service::kernel::notices::NoticeToken;
use citadel_internal_service::{AGENT_SUPERVISOR, SERVER_RECONNECT};
use citadel_internal_service_test_common::stored_agent::stored_agent_reconnecting;
use citadel_internal_service_test_common::{open_localhost_connection, TEST_NOTICE_TOKEN};
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, TrayVpn, VpnBlock, VpnView, SIGN_IN_UDP_MODE,
};
use citadel_sdk::prelude::{default_session_security_settings, ConnectMode};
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
    pub addr: SocketAddr,
    runs_on: OwnRuntime,
    window: Window,
    /// What the window was told and read.
    told: String,
}

pub type Window = (
    mpsc::UnboundedSender<InternalServiceRequest>,
    mpsc::UnboundedReceiver<InternalServiceResponse>,
);

/// What `window` was told and did not read yet, as text.
pub fn unread(window: &mut Window) -> String {
    std::iter::from_fn(|| window.1.try_recv().ok())
        .map(|response| format!("{response:?}\n"))
        .collect()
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

    /// The window asks `request`.
    pub fn asks(&self, request: InternalServiceRequest) {
        self.window.0.send(request).unwrap();
    }

    /// What `is` makes of the first response the window gets that it takes.
    pub async fn answer<A>(&mut self, is: impl Fn(InternalServiceResponse) -> Option<A>) -> A {
        let answered = async {
            loop {
                let response = self.window.1.recv().await.expect("the window stays open");
                self.told.push_str(&format!("{response:?}\n"));
                if let Some(answer) = is(response) {
                    return answer;
                }
            }
        };
        timeout(crate::vpn_members::WITHIN, answered)
            .await
            .expect("answered")
    }

    /// Everything the window was told, as text.
    pub fn heard(&mut self) -> String {
        let unread = unread(&mut self.window);
        self.told.push_str(&unread);
        self.told.clone()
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
    let with_helper = |agent: StoredAgent| {
        agent
            .with_vpn_helper(socket)
            .with_lists_from_uncertified_servers()
            .with_notice_token(NoticeToken::new(TEST_NOTICE_TOKEN.to_owned()).unwrap())
    };
    nobody_signed_in_to(store, with_helper).await
}

/// As [`nobody_signed_in`], on an agent `configured` so.
pub async fn nobody_signed_in_to(
    store: &std::path::Path,
    configured: impl FnOnce(StoredAgent) -> StoredAgent + Send + 'static,
) -> Person {
    let configure = |agent: StoredAgent| configured(agent.with_supervisor(AGENT_SUPERVISOR));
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
        addr,
        runs_on: OwnRuntime(Some(runtime)),
        window,
        told: String::new(),
    }
}

/// As [`signed_in`], its helper the one on `socket`.
pub async fn signed_in_over(ground: &Ground, names: &Names, socket: std::path::PathBuf) -> Person {
    let mut person = nobody_signed_in(ground.stores.1.path(), socket).await;
    signs_in(&mut person, ground.server.addr, names.member).await;
    person
}

/// `person`'s window signs `username` in at `server`.
pub async fn signs_in(person: &mut Person, server: SocketAddr, username: &str) {
    let connect = InternalServiceRequest::Connect {
        request_id: uuid::Uuid::new_v4(),
        username: username.into(),
        server_address: server.to_string(),
        password: Some(password(username)),
        security_key: false,
        recovery_phrase: None,
        admission_token: None,
        resume_lifetime_s: None,
        connect_mode: ConnectMode::Standard { force_login: false },
        udp_mode: SIGN_IN_UDP_MODE,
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
}

/// Each asks for the other: both are contacts without a click.
pub async fn are_contacts(one: &Person, other: &Person) {
    let met = async {
        tokio::join!(
            one.agent.connect_to_person(one.cid, other.cid),
            other.agent.connect_to_person(other.cid, one.cid),
        )
    };
    timeout(crate::vpn_members::WITHIN, met)
        .await
        .expect("contacts");
}
