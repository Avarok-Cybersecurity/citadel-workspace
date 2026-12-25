use super::*;
use crate::family_upgrade::tests::policy;

fn addr(text: &str) -> SocketAddr {
    text.parse().unwrap()
}

#[test]
fn ipv6_is_tried_first_and_ipv4_keeps_its_order() {
    let given = [
        addr("1.1.1.1:1"),
        addr("[2001:db8::1]:1"),
        addr("2.2.2.2:1"),
    ];
    let order = policy(DuringCall::Wait).order(&given);
    assert_eq!(order, [given[1], given[0], given[2]]);
}

#[test]
fn ipv4_waits_the_head_start_only_beside_ipv6() {
    let policy = policy(DuringCall::Wait);
    assert_eq!(policy.start_after(Family::V6, true), Duration::ZERO);
    assert_eq!(policy.start_after(Family::V4, true), policy.ipv6_head_start);
    assert_eq!(policy.start_after(Family::V4, false), Duration::ZERO);
}

#[test]
fn only_a_link_on_ipv4_has_an_ipv6_candidate() {
    let policy = policy(DuringCall::Wait);
    let addrs = [addr("1.1.1.1:1"), addr("[2001:db8::1]:1")];
    assert_eq!(policy.upgrade_candidate(&addrs[0], &addrs), Some(addrs[1]));
    assert_eq!(policy.upgrade_candidate(&addrs[1], &addrs), None);
    assert_eq!(policy.upgrade_candidate(&addrs[0], &addrs[..1]), None);
}

#[test]
fn a_call_holds_the_move_only_when_the_policy_says_wait() {
    assert!(!policy(DuringCall::Wait).may_move(true));
    assert!(policy(DuringCall::Wait).may_move(false));
    assert!(policy(DuringCall::Move).may_move(true));
}

#[test]
fn a_policy_that_spins_or_stalls_a_dial_is_refused() {
    assert_eq!(policy(DuringCall::Wait).validate(), Ok(()));
    let spins = FamilyPolicy {
        sample_every: Duration::ZERO,
        ..policy(DuringCall::Wait)
    };
    assert_eq!(
        spins.validate(),
        Err(FamilyPolicyError::ZeroSpan("sample_every"))
    );
    let stalls = FamilyPolicy {
        ipv6_head_start: Duration::from_secs(5),
        ..policy(DuringCall::Wait)
    };
    assert_eq!(
        stalls.validate(),
        Err(FamilyPolicyError::HeadStartNotBelowProbe)
    );
    let never_doubles = FamilyPolicy {
        max_hold_down: Duration::from_secs(60),
        ..policy(DuringCall::Wait)
    };
    assert_eq!(
        never_doubles.validate(),
        Err(FamilyPolicyError::MaxHoldBelowHold)
    );
}

/// Control: return `bars.hold_down` from `hold_for` and the second assertion fails.
#[test]
fn a_hold_doubles_each_time_it_is_earned_and_stops_at_the_bound() {
    let policy = policy(DuringCall::Wait);
    let hold = policy.bars.hold_down;
    assert_eq!(policy.hold_for(1), hold);
    assert_eq!(policy.hold_for(2), hold * 2);
    assert_eq!(policy.hold_for(3), hold * 4);
    assert_eq!(policy.hold_for(40), policy.max_hold_down);
    assert_eq!(policy.hold_for(0), hold);
}
