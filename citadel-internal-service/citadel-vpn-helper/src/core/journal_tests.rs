//! An apply begun over a hold (06 §6.6): the journal carries the hold until the apply is up, so
//! the held table stays in force meanwhile and a failure or a crash goes back to it.

use std::time::Duration;

use citadel_vpn::{FirewallRule, OnAgentGone};

use citadel_vpn_helper_client::wire::Why;

use crate::core::journal::{Journal, State};
use crate::core::recovery::{recovery, Recovery};
use crate::core::route::Gateways;
use crate::test_plan::{apply, plan_with};

/// A kill-switch tunnel, held since `since` with nothing left of it but its rules.
fn held(since: u64) -> Journal {
    let a = apply(plan_with(OnAgentGone::Hold, false));
    let begun = a.plan.steps.len();
    Journal {
        state: State::Holding {
            since_unix: since,
            why: Why::AgentGone,
        },
        begun,
        ..Journal::new(a, Gateways::default())
    }
}

fn over(since: u64, gone: OnAgentGone) -> Journal {
    Journal::over_hold(
        apply(plan_with(gone, true)),
        Gateways::default(),
        held(since),
    )
}

#[test]
fn the_held_table_stays_until_every_own_step_is_taken() {
    let mut j = over(1000, OnAgentGone::Restore);
    j.device = Some("citvpn1".into());
    let all = j.apply.plan.steps.len();
    for steps in 0..all {
        let r = j.rules(steps);
        assert_eq!(
            r.device, None,
            "at {steps}: the held table allows no device"
        );
        assert!(
            r.has(|f| matches!(f, FirewallRule::TunnelOnly { .. })),
            "at {steps}: still blocking"
        );
    }
    let own = j.rules(all);
    assert_eq!(own.device.as_deref(), Some("citvpn1"), "then its own rules");
    j.over = None;
    assert_eq!(j.rules(1).device.as_deref(), Some("citvpn1"));
    assert!(
        j.rules(1).rules.is_empty(),
        "with nothing over it, its own from the start"
    );
}

#[test]
fn a_crash_during_an_apply_over_a_hold_goes_back_to_it_with_its_own_clock() {
    for gone in [OnAgentGone::Restore, OnAgentGone::Hold] {
        let j = over(1000, gone);
        assert_eq!(
            recovery(Ok(Some(j.clone())), 1100),
            Recovery::BackToHold(Duration::from_secs(200)),
            "{gone:?}: the hold's own start and limit, not the new Plan's"
        );
        assert_eq!(recovery(Ok(Some(j)), 1300), Recovery::Restore, "ran out");
    }
}

#[test]
fn only_one_hold_under_an_apply_decodes() {
    let j = over(1000, OnAgentGone::Hold);
    assert_eq!(Journal::decode(&j.encode()), Ok(j.clone()));
    let mut up = j.clone();
    up.state = State::Up;
    assert!(
        Journal::decode(&up.encode()).is_err(),
        "an up journal has nothing over it"
    );
    let mut not_held = j.clone();
    not_held.over.as_mut().unwrap().state = State::Up;
    assert!(Journal::decode(&not_held.encode()).is_err());
    let mut nested = j.clone();
    nested.over.as_mut().unwrap().over = Some(Box::new(held(900)));
    assert!(Journal::decode(&nested.encode()).is_err());
    assert_eq!(j.clock(), Some((1000, Why::AgentGone)));
    assert_eq!(held(5).clock(), Some((5, Why::AgentGone)));
}
