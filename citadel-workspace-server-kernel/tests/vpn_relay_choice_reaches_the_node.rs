//! "Allow VPN through Citadel relays when nothing else connects" (decision 8) reaches the node's
//! relay: saved on, the relay carries VPN and the policy clients are sent puts the `Vpn` class on
//! the server relay and TURN, which is what their datagram pairs read; saved off, neither does.
//! Driven through the dispatch every client request takes, with the node's real relay handle.
//!
//! Control: drop the `allow_through_relays` call from `kernel::workspace_vpn::answer` → the
//! "on" row goes red.
#![cfg(feature = "vpn")]

use citadel_sdk::prelude::{
    PathClass, PathClasses, PathKind, PathPolicy, PathRule, ServerVpnRelay,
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

fn sent_carries_vpn(relay: &ServerVpnRelay, kind: PathKind) -> bool {
    relay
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
    let relay = ServerVpnRelay::default();
    kernel.set_vpn_relay(relay.clone());
    assert!(!relay.through_relays(), "off until the admin allows it");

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
        assert_eq!(relay.through_relays(), allowed);
        assert_eq!(sent_carries_vpn(&relay, PathKind::ServerRelay), allowed);
        assert_eq!(sent_carries_vpn(&relay, PathKind::Turn), allowed);
        assert!(
            sent_carries_vpn(&relay, PathKind::Direct),
            "direct paths carry VPN either way"
        );
    }
}
