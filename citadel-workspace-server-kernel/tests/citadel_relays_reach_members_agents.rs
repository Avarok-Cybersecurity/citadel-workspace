//! `WorkspaceTurn::CitadelRelays` hands a member's agent Citadel's relays (what `GetIceServers`
//! mints) as a tagged `Relays` answer, so the agent holds them itself and its own dials carry them
//! with no window involved. A guest, and a host with no relay source, get none, with the reason.
//!
//! Driven through `process_command_with_user`, the dispatch every client request takes; the host's
//! minting is an in-memory source because minting is the host's I/O (the Durable Object).

use async_trait::async_trait;
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::kernel::ice_servers::{
    IceServerGrant, IceServerMember, IceServerSource, IceServersUnavailable,
};
use citadel_workspace_types::ice::IceServer;
use citadel_workspace_types::web_transport_route::WebTransportRoute;
use citadel_workspace_types::workspace_turn::{
    WorkspaceRelayGrant, WorkspaceTurnRefusal, WorkspaceTurnRequest, WorkspaceTurnResponse,
};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::member_test_utils::{insert_user_with_role, join_root, GateKernel};
use common::roles_fixture::{GUEST_ROLE_ID, MEMBER_ROLE_ID};
use common::workspace_test_utils::{create_test_kernel, create_test_kernel_with_ice_servers};
use std::sync::{Arc, Mutex};

const EXPIRES_AT: u64 = 1_900_000_000;
const TAG: u64 = 4242;

struct MintingSource {
    asked: Mutex<Vec<String>>,
}

fn server() -> IceServer {
    IceServer {
        urls: vec!["turn:turn1.example:3478?transport=udp".to_string()],
        username: Some("minted-user".to_string()),
        credential: Some("minted-credential".to_string()),
        label: Some("Avarok relay 1".to_string()),
        region: Some("US East".to_string()),
        priority: Some(0),
        country: Some("US".to_string()),
    }
}

#[async_trait]
impl IceServerSource for MintingSource {
    async fn mint(
        &self,
        member: &IceServerMember,
    ) -> Result<IceServerGrant, IceServersUnavailable> {
        self.asked.lock().unwrap().push(member.user_id.clone());
        Ok(IceServerGrant {
            ice_servers: vec![server()],
            expires_at: EXPIRES_AT,
        })
    }

    /// Not what this file is about: web_transport_route_is_for_members.rs is.
    async fn web_transport_route(&self, _: &IceServerMember) -> Option<WebTransportRoute> {
        None
    }

    async fn datagram_pair(
        &self,
        _: &citadel_workspace_server_kernel::kernel::ice_servers::DatagramPairAsk,
    ) -> Result<citadel_workspace_types::datagram_pair::DatagramPairGrant, IceServersUnavailable>
    {
        Err(IceServersUnavailable("not under test".into()))
    }
}

async fn kernel_minting() -> (Arc<GateKernel>, Arc<MintingSource>) {
    let source = Arc::new(MintingSource {
        asked: Mutex::new(Vec::new()),
    });
    let kernel =
        create_test_kernel_with_ice_servers(Some(source.clone() as Arc<dyn IceServerSource>)).await;
    (kernel, source)
}

async fn enrol(kernel: &GateKernel, id: &str, role: &str) {
    insert_user_with_role(kernel, id, role).await;
    join_root(kernel, id).await;
}

/// `(grant, reason, refusal)` of the answer to `user`, whose tag must be the question's.
async fn ask(
    kernel: &GateKernel,
    user: &str,
) -> (
    Option<WorkspaceRelayGrant>,
    Option<String>,
    Option<WorkspaceTurnRefusal>,
) {
    let request =
        WorkspaceProtocolRequest::WorkspaceTurn(WorkspaceTurnRequest::CitadelRelays { tag: TAG });
    match process_command_with_user(kernel, &request, user).await {
        Ok(WorkspaceProtocolResponse::WorkspaceTurn(WorkspaceTurnResponse::Relays {
            tag: TAG,
            grant,
            reason,
            refusal,
        })) => (grant, reason, refusal),
        other => panic!("not answered in kind: {other:?}"),
    }
}

#[tokio::test]
async fn a_members_agent_is_given_citadels_relays_under_its_tag() {
    let (kernel, source) = kernel_minting().await;
    enrol(&kernel, "sam", MEMBER_ROLE_ID).await;
    let (grant, reason, refusal) = ask(&kernel, "sam").await;
    assert_eq!(
        grant,
        Some(WorkspaceRelayGrant {
            ice_servers: vec![server()],
            expires_at: EXPIRES_AT,
            only_ours: false,
        })
    );
    assert_eq!((reason, refusal), (None, None));
    assert_eq!(*source.asked.lock().unwrap(), vec!["sam".to_string()]);
}

#[tokio::test]
async fn a_guests_agent_is_told_why_it_gets_none_and_nothing_is_minted() {
    let (kernel, source) = kernel_minting().await;
    enrol(&kernel, "visitor", GUEST_ROLE_ID).await;
    let (grant, reason, refusal) = ask(&kernel, "visitor").await;
    assert_eq!(grant, None);
    assert!(reason.is_some_and(|r| r.contains("not available for your role")));
    assert_eq!(refusal, Some(WorkspaceTurnRefusal::NoneConfigured));
    assert!(source.asked.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_host_with_no_relay_source_answers_none_with_its_reason() {
    let kernel = create_test_kernel().await;
    enrol(&kernel, "sam", MEMBER_ROLE_ID).await;
    let (grant, reason, _) = ask(&kernel, "sam").await;
    assert_eq!(grant, None);
    assert!(reason.is_some(), "no reason given");
}
