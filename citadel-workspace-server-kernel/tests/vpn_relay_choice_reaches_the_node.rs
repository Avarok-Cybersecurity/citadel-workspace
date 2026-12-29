//! "Allow VPN through Citadel relays when nothing else connects" (decision 8) reaches the policy
//! the node's clients are sent: saved on, it puts the `Vpn` class on TURN, which is what their
//! datagram pairs read; saved off, it does not; the server's own relay never gets it. Driven
//! through the dispatch every client request takes, with the node's real switch.
//!
//! Control: drop the `allow_through_relays` call from `kernel::workspace_vpn::answer` → the
//! "on" row goes red.
#![cfg(feature = "vpn")]

use citadel_sdk::prelude::{
    PathClass, PathClasses, PathKind, PathPolicy, PathRule, ServerVpnPolicy,
};
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_types::workspace_vpn::{VpnAdvertisePolicy, WorkspaceVpnRequest as Req};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::roles_fixture::OWNER_ROLE_ID;
use common::workspace_turn_test_utils::{enrol, turn_kernel};
use std::time::Duration;

/// The operator's policy: every path, the four required classes, no VPN anywhere.
fn operators_policy() -> PathPolicy {
    let rules = PathKind::ALL
        .into_iter()
        .map(|kind| PathRule {
            kind,
            enabled: true,
            attempt_timeout: Duration::from_secs(10),
            cost_weight: 1,
            classes: PathClasses::ALL,
        })
        .collect();
    PathPolicy::new(rules, PathClasses::NONE).expect("valid")
}

fn sent_carries_vpn(switch: &ServerVpnPolicy, kind: PathKind) -> bool {
    switch
        .policy(Some(&operators_policy()))
        .expect("a policy")
        .rule(kind)
        .classes
        .contains(PathClass::Vpn)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_admins_relay_choice_turns_the_vpn_class_on_and_off() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    let switch = ServerVpnPolicy::default();
    kernel.set_vpn_policy(switch.clone());
    assert!(!switch.through_relays(), "off until the admin allows it");

    for allowed in [true, false] {
        let policy = VpnAdvertisePolicy {
            advertised: Vec::new(),
            allow_citadel_relays: allowed,
        };
        let request = WorkspaceProtocolRequest::WorkspaceVpn(Req::SetPolicy { policy });
        let answer = process_command_with_user(&kernel, &request, "olive")
            .await
            .expect("answered");
        assert!(
            matches!(answer, WorkspaceProtocolResponse::WorkspaceVpn(_)),
            "{answer:?}"
        );
        assert_eq!(switch.through_relays(), allowed);
        assert_eq!(sent_carries_vpn(&switch, PathKind::Turn), allowed);
        assert!(!sent_carries_vpn(&switch, PathKind::ServerRelay));
        assert!(
            sent_carries_vpn(&switch, PathKind::Direct),
            "direct paths carry VPN either way"
        );
    }
}
