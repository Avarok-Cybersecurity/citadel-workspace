use proptest::prelude::*;
use std::net::IpAddr;

use crate::net::IpNet;
use crate::plan::*;
use crate::{PlanError, VPN_MTU};

fn ip(s: &str) -> IpAddr {
    s.parse().unwrap()
}

pub(crate) fn client_plan() -> Plan {
    let resolvers = vec![ip("9.9.9.9")];
    Plan {
        version: PLAN_VERSION,
        role: PlanRole::Client,
        on_agent_gone: OnAgentGone::Hold,
        steps: vec![
            Step::OpenDevice { mtu: VPN_MTU },
            Step::AddAddress {
                addr: ip("10.77.0.9"),
                prefix: 16,
            },
            Step::AddRoute {
                net: IpNet::new(ip("0.0.0.0"), 1).unwrap(),
                via: Via::Tunnel,
            },
            Step::SetDns {
                resolvers: resolvers.clone(),
            },
            Step::Firewall(FirewallRule::DnsOnlyTo { resolvers }),
            Step::Firewall(FirewallRule::TunnelOnly {
                local_network: true,
            }),
        ],
    }
}

#[test]
fn a_good_plan_round_trips_through_the_strict_reader() {
    let plan = client_plan();
    assert_eq!(Plan::decode(&plan.encode()), Ok(plan.clone()));
    let mut trailing = plan.encode();
    trailing.push(0);
    assert!(matches!(Plan::decode(&trailing), Err(PlanError::Decode(_))));
}

#[test]
fn each_rule_refuses_the_whole_plan() {
    let refused = |change: fn(&mut Plan)| {
        let mut plan = client_plan();
        change(&mut plan);
        plan.check().unwrap_err()
    };
    assert_eq!(refused(|p| p.version = 2), PlanError::Version(2));
    assert_eq!(
        refused(|p| p.steps[0] = Step::OpenDevice { mtu: 1500 }),
        PlanError::Mtu(1500)
    );
    assert_eq!(
        refused(|p| {
            p.steps.remove(0);
        }),
        PlanError::DeviceStep
    );
    assert_eq!(
        refused(|p| p.steps.push(Step::OpenDevice { mtu: VPN_MTU })),
        PlanError::DeviceStep
    );
    assert_eq!(
        refused(|p| p.steps[1] = Step::AddAddress {
            addr: "8.8.8.8".parse().unwrap(),
            prefix: 32
        }),
        PlanError::PublicAddress("8.8.8.8".parse().unwrap())
    );
    assert_eq!(
        refused(|p| p.steps[4] = Step::Firewall(FirewallRule::DnsOnlyTo {
            resolvers: vec!["1.1.1.1".parse().unwrap()]
        })),
        PlanError::DnsRuleMismatch
    );
    assert_eq!(
        refused(|p| p.steps.push(Step::SetDns {
            resolvers: vec!["9.9.9.9".parse().unwrap()]
        })),
        PlanError::DnsTwice
    );
    assert_eq!(
        refused(|p| p.steps[3] = Step::SetDns { resolvers: vec![] }),
        PlanError::Resolvers(0)
    );
    assert_eq!(refused(|p| p.role = PlanRole::Exit), PlanError::WrongRole);
}

#[test]
fn restoring_undoes_exactly_the_steps_taken_newest_first() {
    let plan = client_plan();
    assert_eq!(plan.restore(0), vec![]);
    assert_eq!(
        plan.restore(2),
        vec![
            Undo::RemoveAddress {
                addr: ip("10.77.0.9"),
                prefix: 16
            },
            Undo::CloseDevice,
        ]
    );
    assert_eq!(plan.restore(99).len(), plan.steps.len());
    assert_eq!(plan.restore(99).last(), Some(&Undo::CloseDevice));
}

proptest! {
    #[test]
    fn restore_is_the_reverse_of_the_steps(taken in 0usize..10) {
        let plan = client_plan();
        let undo = plan.restore(taken);
        let n = taken.min(plan.steps.len());
        prop_assert_eq!(undo.len(), n);
        for (i, u) in undo.iter().enumerate() {
            prop_assert_eq!(u, &plan.steps[n - 1 - i].undo());
        }
    }

    #[test]
    fn the_helper_reader_never_panics(bytes in proptest::collection::vec(any::<u8>(), 0..256)) {
        let _ = Plan::decode(&bytes);
    }
}
