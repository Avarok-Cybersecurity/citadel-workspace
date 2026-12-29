//! `WorkspaceTurn::WebTransportRoute` answers a member's agent with the relay its host chose,
//! and answers a non-member with none, without asking the host. Driven through
//! `process_command_with_user`, the dispatch every client request takes; the host's choice is an
//! in-memory source because choosing is the host's I/O (the Durable Object), the kernel's boundary.

use async_trait::async_trait;
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::kernel::ice_servers::{
    IceServerGrant, IceServerMember, IceServerSource, IceServersUnavailable,
};
use citadel_workspace_types::web_transport_route::{WebTransportRoute, WebTransportTrust};
use citadel_workspace_types::workspace_turn::{WorkspaceTurnRequest, WorkspaceTurnResponse};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::member_test_utils::{insert_user_with_role, join_root, GateKernel};
use common::roles_fixture::{GUEST_ROLE_ID, MEMBER_ROLE_ID};
use common::workspace_test_utils::{create_test_kernel, create_test_kernel_with_ice_servers};
use std::sync::{Arc, Mutex};

struct ChoosingSource {
    asked: Mutex<Vec<String>>,
    route: Option<WebTransportRoute>,
}

fn route() -> WebTransportRoute {
    WebTransportRoute {
        relay_id: "turn1".into(),
        relay_host: "turn1.avarok.net".into(),
        url: "https://turn1.wt.avarok.net/t/acme".into(),
        probe_url: "https://turn1.wt.avarok.net/probe".into(),
        trust: WebTransportTrust::WebPki,
        label: "Avarok relay 1".into(),
        region: "US East".into(),
        country: "US".into(),
    }
}

#[async_trait]
impl IceServerSource for ChoosingSource {
    async fn mint(&self, _: &IceServerMember) -> Result<IceServerGrant, IceServersUnavailable> {
        Err(IceServersUnavailable("not under test".into()))
    }

    async fn web_transport_route(&self, member: &IceServerMember) -> Option<WebTransportRoute> {
        self.asked.lock().unwrap().push(member.user_id.clone());
        self.route.clone()
    }

    async fn datagram_pair(
        &self,
        _: &citadel_workspace_server_kernel::kernel::ice_servers::DatagramPairAsk,
    ) -> Result<citadel_workspace_types::datagram_pair::DatagramPairGrant, IceServersUnavailable>
    {
        Err(IceServersUnavailable("not under test".into()))
    }
}

async fn kernel_choosing(
    route: Option<WebTransportRoute>,
) -> (Arc<GateKernel>, Arc<ChoosingSource>) {
    let source = Arc::new(ChoosingSource {
        asked: Mutex::new(Vec::new()),
        route,
    });
    let kernel =
        create_test_kernel_with_ice_servers(Some(source.clone() as Arc<dyn IceServerSource>)).await;
    (kernel, source)
}

async fn enrol(kernel: &GateKernel, id: &str, role: &str) {
    insert_user_with_role(kernel, id, role).await;
    join_root(kernel, id).await;
}

/// `(route, reason)` of the answer to `user`, whose tag must be the question's.
async fn ask(kernel: &GateKernel, user: &str) -> (Option<WebTransportRoute>, Option<String>) {
    let request =
        WorkspaceProtocolRequest::WorkspaceTurn(WorkspaceTurnRequest::WebTransportRoute {
            tag: 42,
        });
    match process_command_with_user(kernel, &request, user).await {
        Ok(WorkspaceProtocolResponse::WorkspaceTurn(
            WorkspaceTurnResponse::WebTransportRoute {
                tag: 42,
                route,
                reason,
            },
        )) => (route, reason),
        other => panic!("not answered in kind: {other:?}"),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_member_and_a_guest_get_the_relay_the_host_chose() {
    let (kernel, source) = kernel_choosing(Some(route())).await;
    enrol(&kernel, "alice", MEMBER_ROLE_ID).await;
    enrol(&kernel, "visitor", GUEST_ROLE_ID).await;
    assert_eq!(ask(&kernel, "alice").await, (Some(route()), None));
    // A guest connects like anyone else, so it may move its connection too.
    assert_eq!(ask(&kernel, "visitor").await, (Some(route()), None));
    assert_eq!(*source.asked.lock().unwrap(), vec!["alice", "visitor"]);
}

/// Negative control of the membership check: an unenrolled account is told no, and the host
/// is never asked to choose for it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_non_member_gets_none_and_the_host_is_not_asked() {
    let (kernel, source) = kernel_choosing(Some(route())).await;
    let (route, reason) = ask(&kernel, "stranger").await;
    assert_eq!(route, None);
    assert!(reason.unwrap().contains("members"));
    assert!(source.asked.lock().unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn no_relay_now_and_no_source_are_both_none_with_a_reason() {
    let (kernel, _) = kernel_choosing(None).await;
    enrol(&kernel, "alice", MEMBER_ROLE_ID).await;
    let (route, reason) = ask(&kernel, "alice").await;
    assert_eq!(route, None);
    assert!(reason.unwrap().contains("no relay"));

    let bare = create_test_kernel().await;
    enrol(&bare, "alice", MEMBER_ROLE_ID).await;
    let (route, reason) = ask(&bare, "alice").await;
    assert_eq!(route, None);
    assert!(reason.unwrap().contains("no relays to offer"));
}
