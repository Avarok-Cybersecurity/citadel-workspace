//! The workspace's setting for connection records, and what a member's sharing card starts from:
//! each is set by a request of its own, which only a holder of `ManageNetwork` may send, and an
//! admin's window saving an older policy changes neither.
//!
//! Driven through `process_command_with_user`, the dispatch every client request takes, with the
//! in-memory backend the kernel uses without a node: no double.
//!
//! Control: ask every request for `UseVpn` alone → the member sets both. Leave out the check of a
//! start → one of 0 days is saved.
#![cfg(feature = "vpn")]

use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_types::workspace_vpn::{
    VpnAdvertisePolicy, WorkspaceVpnRefusal as Refusal, WorkspaceVpnRequest as Req,
    WorkspaceVpnResponse as Answer,
};
use citadel_workspace_types::workspace_vpn_records::{VpnLendingStart, VpnLendingStartTo};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::member_test_utils::GateKernel;
use common::roles_fixture::{ADMIN_ROLE_ID, GUEST_ROLE_ID, MEMBER_ROLE_ID};
use common::workspace_turn_test_utils::{enrol, turn_kernel};

async fn ask(kernel: &GateKernel, user: &str, request: Req) -> Answer {
    let request = WorkspaceProtocolRequest::WorkspaceVpn(request);
    let answered = process_command_with_user(kernel, &request, user).await;
    match answered.expect("answered") {
        WorkspaceProtocolResponse::WorkspaceVpn(answer) => answer,
        other => panic!("not a WorkspaceVpn answer: {other:?}"),
    }
}

async fn by_default(kernel: &GateKernel, request: Req) -> bool {
    match ask(kernel, "adam", request).await {
        Answer::Policy {
            records_default,
            own_server: None,
            ..
        } => records_default,
        other => panic!("not the policy: {other:?}"),
    }
}

async fn started_from(kernel: &GateKernel, user: &str) -> Option<VpnLendingStart> {
    match ask(kernel, user, Req::GetLendingStart).await {
        Answer::LendingStart { start } => start,
        other => panic!("not a start: {other:?}"),
    }
}

fn start(records_days: u16) -> VpnLendingStart {
    VpnLendingStart {
        to: VpnLendingStartTo::Everybody,
        total_kbps: 9_000,
        per_person_kbps: 3_000,
        records_on: true,
        records_days,
        records_most_mb: 50,
    }
}

async fn workspace() -> std::sync::Arc<GateKernel> {
    let kernel = turn_kernel().await;
    let roles = [ADMIN_ROLE_ID, MEMBER_ROLE_ID, GUEST_ROLE_ID];
    for (id, role) in ["adam", "mia", "gus"].into_iter().zip(roles) {
        enrol(&kernel, id, role).await;
    }
    kernel
}

fn is_refused(answer: Answer, why: Refusal) {
    assert!(matches!(answer, Answer::Refused { refusal, .. } if refusal == why));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn records_are_off_until_an_admin_turns_them_on_and_an_older_policy_leaves_them() {
    let kernel = workspace().await;
    assert!(!by_default(&kernel, Req::GetPolicy).await);
    assert!(by_default(&kernel, Req::SetRecordsDefault { on: true }).await);
    let older = VpnAdvertisePolicy {
        allow_citadel_relays: true,
        ..VpnAdvertisePolicy::unchosen()
    };
    assert!(by_default(&kernel, Req::SetPolicy { policy: older }).await);
    assert!(!by_default(&kernel, Req::SetRecordsDefault { on: false }).await);
    for user in ["mia", "gus"] {
        let set = Req::SetRecordsDefault { on: true };
        is_refused(ask(&kernel, user, set).await, Refusal::Permission);
    }
    assert!(!by_default(&kernel, Req::GetPolicy).await);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_admin_says_what_a_members_sharing_card_starts_from() {
    let kernel = workspace().await;
    assert_eq!(started_from(&kernel, "mia").await, None);
    let set = |days| Req::SetLendingStart { start: start(days) };
    is_refused(ask(&kernel, "mia", set(7)).await, Refusal::Permission);
    is_refused(ask(&kernel, "adam", set(0)).await, Refusal::Invalid);
    assert_eq!(started_from(&kernel, "mia").await, None);
    ask(&kernel, "adam", set(7)).await;
    assert_eq!(started_from(&kernel, "mia").await, Some(start(7)));
    is_refused(
        ask(&kernel, "gus", Req::GetLendingStart).await,
        Refusal::Permission,
    );
}
