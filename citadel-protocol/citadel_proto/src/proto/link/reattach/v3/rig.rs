//! An in-crate two-node rig (TESTS.md B2, B8; WIRE.md §6): a managed server and a managed client
//! on loopback, the client reaching the server through a proxy the test can cut, and both nodes'
//! session managers in the test's hand. With them a test can act as a second holder of a
//! session's keys, which the SDK's public API rightly cannot give, and watch what the server does.
//! Nothing here is compiled outside this crate's tests.

use super::rig_gate::{GateProxy, HoldAt};
use super::rig_proxy::Proxy;
use crate::auth::AuthenticationRequest;
use crate::prelude::*;
use crate::proto::link::{LinkManagerMode, ManagedLinks, RuntimeClock, ServerId};
use crate::proto::misc::native_config::NativeOrderedReliableConfig;
use crate::proto::misc::native_io::NativeIO;
use crate::proto::node::CitadelNode;
use crate::proto::outbound_sender::{unbounded, UnboundedReceiver};
use crate::proto::session::{CitadelSession, ServerOnlySessionInitSettings};
use crate::proto::session_manager::CitadelSessionManager;
use crate::proto::session_map::SessionKey;
use citadel_crypt::ratchets::stacked::StackedRatchet;
use citadel_io::tokio;
use citadel_io::ProtocolIO;
use citadel_types::crypto::{MaxSecurityLevel, PreSharedKey};
use citadel_user::account_manager::AccountManager;
use citadel_user::auth::proposed_credentials::ProposedCredentials;
use citadel_user::backend::BackendType;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

pub(super) type R = StackedRatchet;

/// Bounds every wait: on a loaded runner a step is slow, never absent.
pub(super) const PATIENCE: Duration = Duration::from_secs(60);
/// Unanswered: a node starts without a NAT observation, as the SDK's localhost tests do.
const STUN: [&str; 3] = ["127.0.0.1:3478", "127.0.0.1:3479", "127.0.0.1:3480"];
const SERVER_ID: ServerId = ServerId::new([0x7E; 32]);

pub(super) struct Node {
    pub(super) remote: NodeRemote<R>,
    pub(super) manager: CitadelSessionManager<R, NativeIO>,
    pub(super) events: UnboundedReceiver<NodeResult<R>>,
    pub(super) accounts: AccountManager<R, R>,
}

/// A running node of `node_type`, serving on `listener` when it is a server.
async fn node(node_type: NodeType, listener: Option<tokio::net::TcpListener>) -> Node {
    let accounts = AccountManager::new(BackendType::InMemory, None, None, None)
        .await
        .unwrap();
    let (to_kernel, events) = unbounded();
    let (shutdown, _) = tokio::sync::oneshot::channel();
    let underlying = match listener {
        Some(listener) => ServerMode::OrderedReliable(
            NativeOrderedReliableConfig::from_tokio_listener(listener).unwrap(),
        ),
        None => NativeIO::default_server_config().await.unwrap(),
    };
    let server_settings = node_type
        .is_server()
        .then(|| ServerOnlySessionInitSettings {
            server_id: Some(SERVER_ID),
            ..Default::default()
        });
    let links = ManagedLinks::new(
        Arc::new(RuntimeClock::new()),
        crate::proto::link::test_policy::policy(),
    )
    .unwrap();
    let (built, localset) = CitadelNode::<R, NativeIO>::assemble(
        node_type,
        to_kernel,
        accounts.clone(),
        underlying,
        None,
        StunServers::new(STUN).unwrap(),
        None,
        DirectPathPolicy::CONSERVATIVE,
        MaxSecurityLevel::new(SecurityLevel::Custom(10)).unwrap(),
        None,
        None,
        server_settings,
        None,
        citadel_io::WebTransportSetup::NONE,
        None,
        LinkManagerMode::Managed(links),
        crate::proto::peer::webrtc_path::transports::DirectTransports::PLATFORM,
        PathSwitchConfig::OWNER_DEFAULT,
        TurnPreference::OWNER_DEFAULT,
        PathRanking::OWNER_DEFAULT,
    )
    .await
    .unwrap();
    let manager = inner!(built).session_manager.clone();
    let (remote, future, _, _) = CitadelNode::load(built, accounts.clone(), shutdown, localset);
    drop(tokio::spawn(future));
    Node {
        remote,
        manager,
        events,
        accounts,
    }
}

/// The next event `pick` takes, skipping the rest.
pub(super) async fn event<T>(
    node: &mut Node,
    mut pick: impl FnMut(NodeResult<R>) -> Option<T>,
) -> T {
    let wait = async {
        loop {
            let event = node.events.recv().await.expect("the node ended");
            if let Some(taken) = pick(event) {
                return taken;
            }
        }
    };
    tokio::time::timeout(PATIENCE, wait)
        .await
        .expect("the awaited event never came")
}

/// A client connected through a proxy to a server, the client's session established.
pub(super) struct Rig {
    pub(super) server: Node,
    pub(super) client: Node,
    pub(super) proxy: Proxy,
    pub(super) gate: Option<GateProxy>, // between the proxy and the server
    pub(super) server_addr: SocketAddr,
    pub(super) cid: u64,
    pub(super) device: citadel_user::device_cert::DeviceId,
    pub(super) channel: Option<Box<PeerChannel<R>>>, // dropping it ends the session
}

impl Rig {
    pub(super) async fn start() -> Self {
        Self::started(None).await
    }

    /// With `gated`, every path runs through a gate held there, up and down.
    pub(super) async fn started(gated: Option<(HoldAt, HoldAt)>) -> Self {
        let (listener, _udp) =
            crate::re_imports::server_socket_pair(SocketAddr::from(([127, 0, 0, 1], 0))).unwrap();
        let server_addr = listener.local_addr().unwrap();
        let server = node(NodeType::Server(server_addr), Some(listener)).await;
        let mut client = node(NodeType::Peer, None).await;
        let (mut gate, mut upstream) = (None, server_addr);
        if let Some((up, down)) = gated {
            upstream = gate
                .insert(GateProxy::start(server_addr, up, down).await)
                .addr;
        }
        let proxy = Proxy::start(upstream).await;
        let username = format!("rig_{}", uuid::Uuid::new_v4().simple());
        let password = SecBuffer::from("password123");
        let credentials =
            ProposedCredentials::new_register("rig", username.as_str(), password.clone())
                .await
                .unwrap();
        let _ = client
            .remote
            .send(NodeRequest::RegisterToHypernode(RegisterToHypernode {
                remote_addr: proxy.addr,
                proposed_credentials: credentials,
                static_security_settings: default_session_security_settings(),
                session_password: PreSharedKey::default(),
                endpoint: None,
                password: Some(ProposedCredentials::registration_password(&password)),
                cert_verification: citadel_io::CertVerification::SelfSignedAccepted,
                admission: None,
                recovery_domain: None,
            }))
            .await
            .unwrap();
        event(&mut client, |e| {
            matches!(e, NodeResult::RegisterOkay(_)).then_some(())
        })
        .await;
        let _ = client
            .remote
            .send(NodeRequest::ConnectToHypernode(ConnectToHypernode {
                auth_request: AuthenticationRequest::credentialed(username.as_str(), password),
                connect_mode: ConnectMode::Standard { force_login: false },
                udp_mode: UdpMode::Disabled,
                keep_alive_timeout: None,
                session_password: PreSharedKey::default(),
                session_security_settings: default_session_security_settings(),
                cert_verification: citadel_io::CertVerification::SelfSignedAccepted,
            }))
            .await
            .unwrap();
        let (cid, device, channel) = event(&mut client, |e| match e {
            NodeResult::ConnectSuccess(ok) => Some((ok.session_cid, ok.device, ok.channel)),
            _ => None,
        })
        .await;
        Rig {
            server,
            client,
            proxy,
            gate,
            server_addr,
            cid,
            device,
            channel: Some(channel),
        }
    }

    pub(super) fn key(&self) -> SessionKey {
        SessionKey::new(self.cid, self.device)
    }

    /// The client's session.
    pub(super) fn client_session(&self) -> CitadelSession<R, NativeIO> {
        let sessions = &inner!(self.client.manager).sessions;
        sessions
            .get(&self.key())
            .expect("no client session")
            .1
            .clone()
    }

    /// Whether the server still holds the session.
    pub(super) fn server_holds(&self) -> bool {
        inner!(self.server.manager)
            .sessions
            .get(&self.key())
            .is_some()
    }

    /// Waits until `holds` is true of the client's session.
    pub(super) async fn until(&self, what: &str, holds: impl Fn(&Self) -> bool) {
        let wait = async {
            while !holds(self) {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        };
        tokio::time::timeout(PATIENCE, wait)
            .await
            .unwrap_or_else(|_| panic!("never: {what}"));
    }

    /// The index of the client's current resume link.
    pub(super) fn client_link_index(&self) -> Option<u64> {
        self.client_session()
            .link
            .resume()
            .as_ref()
            .map(|held| held.n)
    }
}
