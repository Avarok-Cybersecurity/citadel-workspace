use super::*;
use crate::preference::PreferenceBars;

fn policy(during_call: DuringCall) -> FamilyPolicy {
    FamilyPolicy {
        ipv6_head_start: Duration::from_millis(250),
        bars: PreferenceBars {
            upgrade_rtt_margin: Duration::from_millis(20),
            upgrade_max_loss_permille: 10,
            upgrade_after: 2,
            fallback_rtt_margin: Duration::from_millis(60),
            fallback_max_loss_permille: 50,
            fallback_after: 3,
            hold_down: Duration::from_secs(600),
        },
        sample_every: Duration::from_secs(30),
        probe_timeout: Duration::from_secs(5),
        during_call,
    }
}

fn addr(text: &str) -> SocketAddr {
    text.parse().unwrap()
}

#[test]
fn a_mapped_address_is_ipv4() {
    assert_eq!(Family::of(&addr("1.2.3.4:5")), Family::V4);
    assert_eq!(Family::of(&addr("[::ffff:1.2.3.4]:5")), Family::V4);
    assert_eq!(Family::of(&addr("[2001:db8::1]:5")), Family::V6);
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
}
