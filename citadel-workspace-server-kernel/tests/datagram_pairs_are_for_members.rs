//! `WorkspaceTurn::DatagramPair`: a seat of a datagram pair, gated as relay credentials are for
//! BOTH members, ordered and seated by the kernel, minted by the host. Driven through
//! `process_command_with_user`, the dispatch every client request takes; the host is an in-memory
//! source because minting is the host's I/O (the Durable Object), the kernel's boundary.

use async_trait::async_trait;
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::kernel::ice_servers::{
    DatagramPairAsk, IceServerGrant, IceServerMember, IceServerSource, IceServersUnavailable,
};
use citadel_workspace_types::datagram_pair::DatagramPairGrant;
use citadel_workspace_types::web_transport_route::WebTransportRoute;
use citadel_workspace_types::workspace_turn::{
    WorkspaceTurnRefusal as Refusal, WorkspaceTurnRequest, WorkspaceTurnResponse,
};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::member_test_utils::{insert_user_with_role, join_root, GateKernel};
use common::roles_fixture::{GUEST_ROLE_ID, MEMBER_ROLE_ID};
use common::workspace_test_utils::{create_test_kernel, create_test_kernel_with_ice_servers};
use std::sync::{Arc, Mutex};

const NONCE: &str = "0123456789abcdef0123456789abcdef";

struct PairSource {
    asked: Mutex<Vec<DatagramPairAsk>>,
    answer: Result<DatagramPairGrant, String>,
}

fn grant() -> DatagramPairGrant {
    DatagramPairGrant {
        relay_id: "turn1".into(),
        url: "https://turn1.wt.avarok.net/p/00".into(),
        expires_at: 1_800_000_600,
        renew_by: 1_800_000_480,
    }
}

#[async_trait]
impl IceServerSource for PairSource {
    async fn mint(&self, _: &IceServerMember) -> Result<IceServerGrant, IceServersUnavailable> {
        Err(IceServersUnavailable("not under test".into()))
    }
    async fn web_transport_route(&self, _: &IceServerMember) -> Option<WebTransportRoute> {
        None
    }
    async fn datagram_pair(
        &self,
        ask: &DatagramPairAsk,
    ) -> Result<DatagramPairGrant, IceServersUnavailable> {
        self.asked.lock().unwrap().push(ask.clone());
        self.answer.clone().map_err(IceServersUnavailable)
    }
}

async fn kernel_with(
    answer: Result<DatagramPairGrant, String>,
) -> (Arc<GateKernel>, Arc<PairSource>) {
    let source = Arc::new(PairSource {
        asked: Mutex::new(Vec::new()),
        answer,
    });
    let kernel =
        create_test_kernel_with_ice_servers(Some(source.clone() as Arc<dyn IceServerSource>)).await;
    for (id, role) in [
        ("alice", MEMBER_ROLE_ID),
        ("bob", MEMBER_ROLE_ID),
        ("visitor", GUEST_ROLE_ID),
        ("\u{1F600}m", MEMBER_ROLE_ID),
        ("\u{FF61}m", MEMBER_ROLE_ID),
    ] {
        insert_user_with_role(&kernel, id, role).await;
        join_root(&kernel, id).await;
    }
    (kernel, source)
}

type Answer = (Option<DatagramPairGrant>, Option<String>, Option<Refusal>);

async fn ask(
    kernel: &GateKernel,
    user: &str,
    peer: &str,
    nonce: &str,
    relay: Option<&str>,
) -> Answer {
    let request = WorkspaceProtocolRequest::WorkspaceTurn(WorkspaceTurnRequest::DatagramPair {
        tag: 7,
        peer: peer.into(),
        nonce: nonce.into(),
        relay_id: relay.map(str::to_string),
    });
    match process_command_with_user(kernel, &request, user).await {
        Ok(WorkspaceProtocolResponse::WorkspaceTurn(WorkspaceTurnResponse::DatagramPair {
            tag: 7,
            grant,
            reason,
            refusal,
        })) => (grant, reason, refusal),
        other => panic!("not answered in kind: {other:?}"),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn two_members_get_seats_the_kernel_orders_and_the_host_mints() {
    let (kernel, source) = kernel_with(Ok(grant())).await;
    assert_eq!(
        ask(&kernel, "bob", "alice", NONCE, None).await,
        (Some(grant()), None, None)
    );
    assert_eq!(
        ask(&kernel, "alice", "bob", NONCE, Some("turn1")).await.0,
        Some(grant())
    );
    let asked = source.asked.lock().unwrap().clone();
    let seat = |a: &DatagramPairAsk| {
        (
            a.member_id.clone(),
            a.first.clone(),
            a.second.clone(),
            a.seat,
            a.relay_id.clone(),
        )
    };
    assert_eq!(
        seat(&asked[0]),
        ("bob".into(), "alice".into(), "bob".into(), 1, None)
    );
    assert_eq!(
        seat(&asked[1]),
        (
            "alice".into(),
            "alice".into(),
            "bob".into(),
            0,
            Some("turn1".into())
        )
    );
    assert!(asked.iter().all(|a| a.nonce == NONCE));
}

/// By UTF-8 bytes, U+FF61 (EF BD A1) comes before U+1F600 (F0 9F 98 80); JavaScript's UTF-16
/// order is the reverse. The host never orders, so both ends get one pair whatever the host runs.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn members_are_ordered_by_their_bytes_in_one_place() {
    let (kernel, source) = kernel_with(Ok(grant())).await;
    ask(&kernel, "\u{1F600}m", "\u{FF61}m", NONCE, None).await;
    let asked = source.asked.lock().unwrap()[0].clone();
    assert_eq!(
        (asked.first.as_str(), asked.second.as_str(), asked.seat),
        ("\u{FF61}m", "\u{1F600}m", 1)
    );
}

/// Negative controls of the gate: a guest or a stranger on EITHER end is refused with one answer
/// that does not say which end failed, and the host is never asked.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_guest_or_a_stranger_at_either_end_is_refused_alike_and_the_host_not_asked() {
    let (kernel, source) = kernel_with(Ok(grant())).await;
    let mut reasons = Vec::new();
    for (user, peer) in [
        ("visitor", "alice"),
        ("alice", "visitor"),
        ("stranger", "alice"),
        ("alice", "stranger"),
    ] {
        let (grant, reason, refusal) = ask(&kernel, user, peer, NONCE, None).await;
        assert_eq!(
            (grant, refusal),
            (None, Some(Refusal::NotForYourRole)),
            "{user} with {peer}"
        );
        reasons.push(reason.unwrap());
    }
    assert!(reasons.windows(2).all(|w| w[0] == w[1]), "{reasons:?}");
    assert!(source.asked.lock().unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn itself_or_a_malformed_nonce_is_invalid_and_the_host_not_asked() {
    let (kernel, source) = kernel_with(Ok(grant())).await;
    for (peer, nonce) in [
        ("alice", NONCE),
        ("bob", "0123456789ABCDEF0123456789abcdef"),
        ("bob", "00"),
    ] {
        let (grant, _, refusal) = ask(&kernel, "alice", peer, nonce, None).await;
        assert_eq!(
            (grant, refusal),
            (None, Some(Refusal::Invalid)),
            "{peer} {nonce}"
        );
    }
    assert!(source.asked.lock().unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_host_that_declines_and_a_kernel_with_no_host_are_both_none_with_a_reason() {
    let (kernel, _) = kernel_with(Err(
        "this workspace's plan has used its included relay".into()
    ))
    .await;
    let (grant, reason, refusal) = ask(&kernel, "alice", "bob", NONCE, None).await;
    assert_eq!((grant, refusal), (None, Some(Refusal::NoneConfigured)));
    assert!(reason.unwrap().contains("included relay"));

    let bare = create_test_kernel().await;
    for id in ["alice", "bob"] {
        insert_user_with_role(&bare, id, MEMBER_ROLE_ID).await;
        join_root(&bare, id).await;
    }
    let (grant, reason, _) = ask(&bare, "alice", "bob", NONCE, None).await;
    assert_eq!(grant, None);
    assert!(reason.unwrap().contains("no relay servers to offer"));
}
