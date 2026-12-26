//! What the VPN end-to-end tests share: members connecting to the production server with a
//! `Hello` on their lane, and the admin's and a member's reads of what the server says back.
#![allow(dead_code)]

pub(crate) mod admin;
pub(crate) mod agents;

use citadel_internal_service_test_common::node_settings::TestNode;
use citadel_sdk::citadel_negotiation::{Hello, SettingId, VpnRoles};
use citadel_sdk::prefabs::client::single_connection::SingleClientServerConnectionKernel;
use citadel_sdk::prefabs::client::ServerConnectionSettingsBuilder;
use citadel_sdk::prelude::*;
use citadel_sdk::vpn::citadel_vpn::{
    AdvertisedList, Audience, IpNet, Records, ServerOffer, Serves, VpnHelloBody,
};
use citadel_types::proto::volunteer::{Bound, ResourceLimit};
use citadel_workspace_types::workspace_vpn::{
    VpnAdvertisePolicy, VpnServerCandidate, WorkspaceVpnRequest as Req, WorkspaceVpnResponse,
};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::production_client::ask;
use std::future::Future;
use std::net::SocketAddr;
use std::sync::Mutex;
use std::time::Duration;

pub(crate) const PASSWORD: &str = "password123";
pub(crate) const WITHIN: Duration = Duration::from_secs(90);
pub(crate) const EXIT: VpnRoles = VpnRoles {
    relay: false,
    server: true,
};
pub(crate) const RELAY: VpnRoles = VpnRoles {
    relay: true,
    server: false,
};

pub(crate) fn cid_of(user: &str) -> u64 {
    citadel_sdk::types::user::username_to_cid(user)
}

pub(crate) fn hello(roles: VpnRoles, label: Option<&str>) -> Hello {
    let hello = Hello::new(*citadel_proto::constants::PROTOCOL_VERSION, Vec::new());
    let Some(label) = label else {
        return hello.with_vpn_roles(roles);
    };
    let offer = ServerOffer {
        label: label.into(),
        region: None,
        serves: Serves::Internet,
        v4_pool: None,
        v6_prefix: Some(IpNet::new("fd77::".parse().expect("prefix"), 64).expect("prefix")),
        resolvers: vec!["9.9.9.9".parse().expect("resolver")],
        mtu: 1280,
        records: Records::Counts,
        limit: ResourceLimit {
            total: Bound::Unlimited,
            per_peer: Bound::Unlimited,
        },
        audience: Audience::Workspace,
    };
    let body = VpnHelloBody {
        offer: Some(offer),
        advertised: None,
        asks: None,
        verdicts: None,
        server_key: None,
    };
    hello
        .with_vpn_roles(roles)
        .with_body(SettingId::VPN, body.encode())
}

/// Registers and connects `user`, opens the lane with `hello`, and runs `then` on the session.
pub(crate) fn member<F, Fut>(addr: SocketAddr, user: &'static str, hello: Hello, then: F)
where
    F: FnOnce(
            CitadelClientServerConnection<StackedRatchet>,
            NegotiationLane<StackedRatchet>,
            PeerChannelSendHalf<StackedRatchet>,
            PeerChannelRecvHalf<StackedRatchet>,
        ) -> Fut
        + Send
        + 'static,
    Fut: Future<Output = Result<(), NetworkError>> + Send + 'static,
{
    let settings = ServerConnectionSettingsBuilder::credentialed_registration(
        addr,
        user,
        user,
        PASSWORD,
        common::sign_in_client::TEST_SERVER_CERTIFICATE,
    )
    .with_udp_mode(UdpMode::Disabled)
    .build()
    .expect("settings");
    let once = Mutex::new(Some((hello, then)));
    let kernel = SingleClientServerConnectionKernel::new(settings, move |mut conn| {
        let taken = once.lock().expect("once").take();
        async move {
            let Some((hello, then)) = taken else {
                return Ok(());
            };
            let mut channel = conn.take_channel().expect("channel");
            let lane = channel.open_negotiation(hello)?;
            let (tx, rx) = channel.split();
            then(conn, lane, tx, rx).await
        }
    });
    let node = DefaultNodeBuilder::default()
        .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
        .with_direct_path(DirectPathPolicy::CONSERVATIVE)
        .with_backend(BackendType::InMemory)
        .with_insecure_skip_cert_verification()
        .as_test_node()
        .build(kernel)
        .expect("client node");
    drop(tokio::spawn(node));
}

/// Never ends: keeps a member's link open for the test. The lane runs only while the session's
/// receive half is held, so each member's block holds its halves (`_open`).
pub(crate) async fn stay() -> Result<(), NetworkError> {
    std::future::pending().await
}

pub(crate) async fn policy_answer(
    tx: &mut PeerChannelSendHalf<StackedRatchet>,
    rx: &mut PeerChannelRecvHalf<StackedRatchet>,
    request: Req,
) -> Result<(VpnAdvertisePolicy, Vec<VpnServerCandidate>), NetworkError> {
    ask(
        tx,
        rx,
        WorkspaceProtocolRequest::WorkspaceVpn(request),
        |r| match r {
            WorkspaceProtocolResponse::WorkspaceVpn(WorkspaceVpnResponse::Policy {
                policy,
                candidates,
                ..
            }) => Some((policy, candidates)),
            _ => None,
        },
    )
    .await
}

/// The admin's candidates, asked until `done` holds.
pub(crate) async fn candidates_until(
    tx: &mut PeerChannelSendHalf<StackedRatchet>,
    rx: &mut PeerChannelRecvHalf<StackedRatchet>,
    done: impl Fn(&[VpnServerCandidate]) -> bool,
) -> Result<Vec<VpnServerCandidate>, NetworkError> {
    loop {
        let (_, rows) = policy_answer(tx, rx, Req::GetPolicy).await?;
        if done(&rows) {
            return Ok(rows);
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
}

/// The first list in the server's `Hello`s that `accept` verifies and that names `exit`.
pub(crate) async fn list_naming(
    lane: &NegotiationLane<StackedRatchet>,
    exit: u64,
    accept: impl Fn(&VpnHelloBody) -> Option<AdvertisedList>,
) -> Result<AdvertisedList, NetworkError> {
    let mut seen = 0;
    loop {
        let (count, hello) = lane.peer_hello_after(seen).await?;
        seen = count;
        let body = hello
            .body(SettingId::VPN)
            .and_then(|b| VpnHelloBody::decode(b).ok());
        if let Some(list) = body.as_ref().and_then(&accept) {
            if list.entries.iter().any(|e| e.cid == exit) {
                return Ok(list);
            }
        }
    }
}

/// The count of the first `Hello` after `seen` whose carrying a VPN list is `with_list`.
pub(crate) async fn until_list(
    lane: &NegotiationLane<StackedRatchet>,
    mut seen: u64,
    with_list: bool,
) -> Result<u64, NetworkError> {
    loop {
        let (count, hello) = lane.peer_hello_after(seen).await?;
        seen = count;
        if hello.body(SettingId::VPN).is_some() == with_list {
            return Ok(seen);
        }
    }
}

/// The admin gives `user` the workspace role `role`.
pub(crate) async fn set_role(
    tx: &mut PeerChannelSendHalf<StackedRatchet>,
    rx: &mut PeerChannelRecvHalf<StackedRatchet>,
    user: &str,
    role: &str,
) -> Result<(), NetworkError> {
    let request = WorkspaceProtocolRequest::UpdateMemberRole {
        user_id: user.to_string(),
        role: role.to_string(),
        metadata: None,
    };
    ask(tx, rx, request, |_| Some(())).await
}
