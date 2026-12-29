//! Workspace settings → Network → VPN servers: only `ManageNetwork` reads or changes which nodes
//! are advertised to members, and only a node that says it is a VPN server can be advertised.
//!
//! Driven through `process_command_with_user`, the dispatch every client request takes, with
//! the in-memory backend the kernel uses without a node: no double.
//!
//! A server built without VPN answers everyone `NotBuilt`, a member without `ManageNetwork` too,
//! so the page can say VPN is not available on this workspace's server.
//!
//! The answer says whether the workspace has an enabled TURN server of its own, the one relay the
//! admin's switch can open on a self-hosted server with no Citadel relays.
//!
//! Control: drop the `ManageNetwork` check in `kernel::workspace_vpn::answer` → the member and
//! guest rows go red. Drop the `BUILT` check → the build without VPN's rows go red; ask for the permission
//! before it → its member and guest do. Answer
//! `own_turn: true` always → the TURN row goes red.

use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_types::workspace_vpn::{
    VpnAdvertisePolicy, WorkspaceVpnRefusal, WorkspaceVpnRequest as Req, WorkspaceVpnResponse,
};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::member_test_utils::GateKernel;
use common::roles_fixture::{ADMIN_ROLE_ID, GUEST_ROLE_ID, MEMBER_ROLE_ID, OWNER_ROLE_ID};
use common::workspace_turn_test_utils::{enrol, turn_kernel};

async fn ask(kernel: &GateKernel, user: &str, request: Req) -> WorkspaceVpnResponse {
    let request = WorkspaceProtocolRequest::WorkspaceVpn(request);
    match process_command_with_user(kernel, &request, user)
        .await
        .expect("answered")
    {
        WorkspaceProtocolResponse::WorkspaceVpn(answer) => answer,
        other => panic!("not a WorkspaceVpn answer: {other:?}"),
    }
}

#[cfg(feature = "vpn")]
fn policy_of(answer: WorkspaceVpnResponse) -> VpnAdvertisePolicy {
    match answer {
        WorkspaceVpnResponse::Policy { policy, hosted, .. } => {
            assert!(!hosted, "a native server is not hosted");
            policy
        }
        other => panic!("refused: {other:?}"),
    }
}

#[cfg(feature = "vpn")]
fn own_turn_of(answer: WorkspaceVpnResponse) -> bool {
    match answer {
        WorkspaceVpnResponse::Policy { own_turn, .. } => own_turn,
        other => panic!("refused: {other:?}"),
    }
}

#[cfg(feature = "vpn")]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_answer_says_whether_the_workspace_has_a_turn_server_of_its_own() {
    use citadel_workspace_types::workspace_turn::{WorkspaceTurnPriority, WorkspaceTurnRequest};
    use common::workspace_turn_test_utils::secret_draft;
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    assert!(!own_turn_of(ask(&kernel, "olive", Req::GetPolicy).await));

    let add = WorkspaceTurnRequest::Add {
        server: secret_draft(WorkspaceTurnPriority::AfterCitadel),
    };
    let _ = common::workspace_turn_test_utils::ask(&kernel, "olive", add).await;

    assert!(own_turn_of(ask(&kernel, "olive", Req::GetPolicy).await));
}

fn refusal_of(answer: WorkspaceVpnResponse) -> WorkspaceVpnRefusal {
    match answer {
        WorkspaceVpnResponse::Refused { refusal, .. } => refusal,
        other => panic!("answered: {other:?}"),
    }
}

#[cfg(feature = "vpn")]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_owner_or_admin_reads_and_saves_the_policy() {
    let kernel = turn_kernel().await;
    for (id, role) in [("olive", OWNER_ROLE_ID), ("adam", ADMIN_ROLE_ID)] {
        enrol(&kernel, id, role).await;
    }

    assert_eq!(
        policy_of(ask(&kernel, "olive", Req::GetPolicy).await),
        VpnAdvertisePolicy::unchosen()
    );
    let relays_open = VpnAdvertisePolicy {
        allow_citadel_relays: true,
        ..VpnAdvertisePolicy::unchosen()
    };
    let set = Req::SetPolicy {
        policy: relays_open.clone(),
    };
    assert_eq!(policy_of(ask(&kernel, "adam", set).await), relays_open);
    assert_eq!(
        policy_of(ask(&kernel, "olive", Req::GetPolicy).await),
        relays_open
    );
}

fn any_set() -> Req {
    Req::SetPolicy {
        policy: VpnAdvertisePolicy {
            allow_citadel_relays: true,
            ..VpnAdvertisePolicy::unchosen()
        },
    }
}

#[cfg(feature = "vpn")]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn no_one_without_manage_network_reads_or_saves_it() {
    let kernel = turn_kernel().await;
    for (id, role) in [("mia", MEMBER_ROLE_ID), ("gus", GUEST_ROLE_ID)] {
        enrol(&kernel, id, role).await;
    }
    for user in ["mia", "gus"] {
        for request in [Req::GetPolicy, any_set()] {
            assert_eq!(
                refusal_of(ask(&kernel, user, request).await),
                WorkspaceVpnRefusal::Permission,
                "{user}"
            );
        }
    }
}

#[cfg(not(feature = "vpn"))]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_server_built_without_vpn_tells_everyone_so() {
    let kernel = turn_kernel().await;
    let roles = [
        ("olive", OWNER_ROLE_ID),
        ("adam", ADMIN_ROLE_ID),
        ("mia", MEMBER_ROLE_ID),
        ("gus", GUEST_ROLE_ID),
    ];
    for (id, role) in roles {
        enrol(&kernel, id, role).await;
    }
    for (user, _) in roles {
        for request in [Req::GetPolicy, any_set()] {
            assert_eq!(
                refusal_of(ask(&kernel, user, request).await),
                WorkspaceVpnRefusal::NotBuilt,
                "{user}"
            );
        }
    }
}

#[cfg(feature = "vpn")]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_node_that_is_not_a_vpn_server_is_never_advertised() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    let stranger = Req::SetPolicy {
        policy: VpnAdvertisePolicy {
            advertised: vec![42],
            ..VpnAdvertisePolicy::unchosen()
        },
    };
    assert_eq!(
        refusal_of(ask(&kernel, "olive", stranger).await),
        WorkspaceVpnRefusal::Invalid
    );
    assert_eq!(
        policy_of(ask(&kernel, "olive", Req::GetPolicy).await),
        VpnAdvertisePolicy::unchosen()
    );
}
