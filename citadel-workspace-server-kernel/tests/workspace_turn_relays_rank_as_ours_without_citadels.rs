//! A member's agent is handed the workspace's own TURN servers ranked against Citadel's relays: a
//! server "after" them ranks behind a third party's only where Citadel's relays are offered; with
//! none, every server the admin added reaches the agent ranked as the workspace's own, below
//! `THIRD_PARTY_RELAY_PRIORITY`, which is what the agent's route-ownership gate reads as ours.
//!
//! Control: make `grant::grant` ignore `citadel_relays` → the first test goes red.

use citadel_sdk::prelude::RankedPath;
use citadel_workspace_types::workspace_turn::{
    WorkspaceRelayGrant, WorkspaceTurnPriority as P, WorkspaceTurnRequest as Req,
    WorkspaceTurnResponse,
};
use common::citadel_relays_source::turn_kernel_with_citadel_relays;
use common::member_test_utils::GateKernel;
use common::roles_fixture::{MEMBER_ROLE_ID, OWNER_ROLE_ID};
use common::workspace_turn_test_utils::{ask, enrol, static_draft, turn_kernel};

fn grant_of(answer: WorkspaceTurnResponse) -> WorkspaceRelayGrant {
    match answer {
        WorkspaceTurnResponse::Relays {
            grant: Some(grant), ..
        } => grant,
        other => panic!("no grant: {other:?}"),
    }
}

/// Two servers, one each side of Citadel's relays, added by `olive`.
async fn before_and_after(kernel: &GateKernel) {
    for priority in [P::BeforeCitadel, P::AfterCitadel] {
        let server = static_draft(priority);
        ask(kernel, "olive", Req::Add { server }).await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn without_citadels_relays_every_admins_server_reaches_the_agent_as_ours() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    enrol(&kernel, "mia", MEMBER_ROLE_ID).await;
    before_and_after(&kernel).await;
    let grant = grant_of(ask(&kernel, "mia", Req::MemberRelays { tag: 9 }).await);
    assert_eq!(grant.ice_servers.len(), 2);
    for server in &grant.ice_servers {
        let rank = server.priority.expect("ranked");
        assert!(rank < RankedPath::THIRD_PARTY_RELAY_PRIORITY, "{server:?}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn with_citadels_relays_after_ranks_behind_a_third_party() {
    let kernel = turn_kernel_with_citadel_relays().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    enrol(&kernel, "mia", MEMBER_ROLE_ID).await;
    before_and_after(&kernel).await;
    let grant = grant_of(ask(&kernel, "mia", Req::MemberRelays { tag: 9 }).await);
    let ranks: Vec<_> = grant.ice_servers.iter().map(|s| s.priority).collect();
    assert_eq!(ranks[0], Some(0));
    assert!(ranks[1].unwrap() > RankedPath::THIRD_PARTY_RELAY_PRIORITY);
}
