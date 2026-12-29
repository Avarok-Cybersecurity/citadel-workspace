use citadel_vpn::{ExitRules, OnAgentGone, Plan, PlanRole, Step, PLAN_VERSION, VPN_MTU};
use citadel_vpn_helper_client::wire::Refusal;

use crate::core::admit::admit;
use crate::test_plan::{apply, plan};

#[test]
fn a_planned_client_tunnel_is_admitted() {
    assert_eq!(admit(&apply(plan())), Ok(()));
}

#[test]
fn an_exits_plan_is_not_this_helpers_to_apply() {
    let exit = Plan {
        version: PLAN_VERSION,
        role: PlanRole::Exit,
        on_agent_gone: OnAgentGone::Restore,
        steps: vec![
            Step::OpenDevice { mtu: VPN_MTU },
            Step::ExitEgress(ExitRules {
                v4_pool: None,
                v6_prefix: None,
                resolvers: vec!["9.9.9.9".parse().unwrap()],
                block_private_destinations: true,
                block_outgoing_mail: true,
                blocked_ports: vec![],
                new_connections_per_second: 50,
                new_connections_per_second_total: 500,
                tracked_connections: 2000,
                tracked_connections_total: 8000,
                masquerade_ports: citadel_vpn::MasqueradePorts::Any,
            }),
        ],
    };
    assert_eq!(exit.check(), Ok(()));
    assert_eq!(admit(&apply(exit)), Err(Refusal::Role));
}

#[test]
fn the_plans_own_rules_are_checked_again() {
    // A Plan that arrives inside a request was decoded by serde, not by Plan::decode: the
    // helper must not trust that the agent checked it.
    let mut a = apply(plan());
    a.plan.steps[1] = Step::AddAddress {
        addr: "8.8.8.8".parse().unwrap(),
        prefix: 32,
    };
    assert_eq!(
        admit(&a),
        Err(Refusal::Plan("PublicAddress(8.8.8.8)".into()))
    );
}
