use super::{FamilyUpgrade, Move};
use crate::family::{DuringCall, FamilyPolicy};
use crate::preference::{Measure, PreferenceBars, Sample};
use crate::Millis;
use std::net::SocketAddr;
use std::time::Duration;

const HOLD: Duration = Duration::from_secs(600);

/// The policy the upgrade tests run under (`peer_family_tests` too).
pub(crate) fn policy(during_call: DuringCall) -> FamilyPolicy {
    FamilyPolicy {
        ipv6_head_start: Duration::from_millis(250),
        bars: PreferenceBars {
            upgrade_rtt_margin: Duration::from_millis(20),
            upgrade_max_loss_permille: 10,
            upgrade_after: 2,
            fallback_rtt_margin: Duration::from_millis(60),
            fallback_max_loss_permille: 50,
            fallback_after: 3,
            hold_down: HOLD,
        },
        sample_every: Duration::from_secs(30),
        probe_timeout: Duration::from_secs(5),
        during_call,
        max_hold_down: HOLD * 8,
        hold_reset_after: Duration::from_secs(3600),
    }
}

fn v4() -> SocketAddr {
    "203.0.113.5:12349".parse().unwrap()
}

fn v6() -> SocketAddr {
    "[2001:db8::5]:12349".parse().unwrap()
}

fn advertised() -> Vec<SocketAddr> {
    vec![v4(), v6()]
}

fn sample(current_ms: u64, candidate_ms: Option<u64>) -> Sample {
    Sample {
        current_rtt: Some(Duration::from_millis(current_ms)),
        candidate: candidate_ms.map(|ms| Measure {
            rtt: Duration::from_millis(ms),
            loss_permille: Some(0),
        }),
    }
}

const GOOD: (u64, Option<u64>) = (40, Some(35));
const BAD: (u64, Option<u64>) = (200, None);

fn at(secs: u64) -> Millis {
    Millis(secs * 1000)
}

/// Feeds `samples` of whatever `to_measure` names, `t` seconds on each; the first move made.
fn run(
    link: &mut FamilyUpgrade,
    current: SocketAddr,
    samples: &[(u64, Option<u64>)],
    t: &mut u64,
) -> Move {
    for (current_ms, candidate_ms) in samples {
        *t += 30;
        let measured = link
            .to_measure(current, &advertised(), false)
            .expect("something to measure");
        let made = link.decide(measured, &sample(*current_ms, *candidate_ms), at(*t));
        if made != Move::Stay {
            return made;
        }
    }
    Move::Stay
}

#[test]
fn a_link_on_ipv4_moves_to_ipv6_once_it_measures_good_twice() {
    let mut link = FamilyUpgrade::new(policy(DuringCall::Wait));
    assert_eq!(link.to_measure(v4(), &advertised(), false), Some(v6()));
    let mut t = 0;
    assert_eq!(run(&mut link, v4(), &[GOOD], &mut t), Move::Stay);
    assert_eq!(run(&mut link, v4(), &[GOOD], &mut t), Move::Up(v6()));
    link.moved(v4(), Move::Up(v6()), true, at(t));
    assert!(link.is_upgraded());
    assert_eq!(link.to_measure(v6(), &advertised(), false), Some(v6()));
}

#[test]
fn nothing_is_tried_on_ipv6_already_or_without_an_ipv6_address() {
    let link = FamilyUpgrade::new(policy(DuringCall::Wait));
    assert_eq!(link.to_measure(v6(), &advertised(), false), None);
    assert_eq!(link.to_measure(v4(), &[v4()], false), None);
}

/// Control: drop the hold in `moved` for a failed move and the retry comes at once.
#[test]
fn a_failed_upgrade_stays_on_ipv4_and_waits_out_the_hold_down() {
    let mut link = FamilyUpgrade::new(policy(DuringCall::Wait));
    let mut t = 0;
    assert_eq!(run(&mut link, v4(), &[GOOD, GOOD], &mut t), Move::Up(v6()));
    link.moved(v4(), Move::Up(v6()), false, at(t));
    assert!(!link.is_upgraded());
    assert!(link.is_held(at(t)));
    let held_for = HOLD.as_secs() / 30 - 1;
    let good = vec![GOOD; held_for as usize];
    assert_eq!(run(&mut link, v4(), &good, &mut t), Move::Stay);
    assert_eq!(run(&mut link, v4(), &[GOOD, GOOD], &mut t), Move::Up(v6()));
}

/// Control: drop the hold in `moved` for arriving home and a flapping path goes straight back.
#[test]
fn a_degraded_ipv6_path_goes_back_to_where_it_came_from_and_holds() {
    let mut link = FamilyUpgrade::new(policy(DuringCall::Wait));
    let mut t = 0;
    assert_eq!(run(&mut link, v4(), &[GOOD, GOOD], &mut t), Move::Up(v6()));
    link.moved(v4(), Move::Up(v6()), true, at(t));
    assert_eq!(run(&mut link, v6(), &[BAD, BAD], &mut t), Move::Stay);
    assert_eq!(run(&mut link, v6(), &[BAD], &mut t), Move::Back(v4()));
    link.moved(v6(), Move::Back(v4()), true, at(t));
    assert!(!link.is_upgraded());
    assert_eq!(
        run(&mut link, v4(), &[GOOD, GOOD, GOOD], &mut t),
        Move::Stay
    );
}

/// Control: clear the hold in `Standing::healed` and the healed link moves inside its hold.
#[test]
fn a_heal_keeps_the_hold_down() {
    let mut link = FamilyUpgrade::new(policy(DuringCall::Wait));
    let mut t = 0;
    assert_eq!(run(&mut link, v4(), &[GOOD, GOOD], &mut t), Move::Up(v6()));
    link.moved(v4(), Move::Up(v6()), false, at(t));
    link.healed();
    assert!(link.is_held(at(t + 30)));
    assert_eq!(run(&mut link, v4(), &[GOOD, GOOD], &mut t), Move::Stay);
}

/// Control: keep the counts across `healed` and one good sample after the heal moves the link.
#[test]
fn a_heal_forgets_the_counts_and_tries_again_from_home() {
    let mut link = FamilyUpgrade::new(policy(DuringCall::Wait));
    let mut t = 0;
    assert_eq!(run(&mut link, v4(), &[GOOD], &mut t), Move::Stay);
    link.healed();
    assert_eq!(run(&mut link, v4(), &[GOOD], &mut t), Move::Stay);
    assert_eq!(run(&mut link, v4(), &[GOOD], &mut t), Move::Up(v6()));

    // Upgraded, then healed onto IPv4: at home again, and the upgrade starts over.
    link.moved(v4(), Move::Up(v6()), true, at(t));
    link.healed();
    assert!(!link.is_upgraded());
    assert_eq!(link.to_measure(v4(), &advertised(), false), Some(v6()));
}

/// Control: ignore `call_holds_route` in `to_measure` and the waiting link measures mid-call.
#[test]
fn a_call_holding_the_route_makes_the_upgrade_wait_when_the_policy_says_so() {
    let waiting = FamilyUpgrade::new(policy(DuringCall::Wait));
    assert_eq!(waiting.to_measure(v4(), &advertised(), true), None);
    assert_eq!(waiting.to_measure(v4(), &advertised(), false), Some(v6()));
    let moving = FamilyUpgrade::new(policy(DuringCall::Move));
    assert_eq!(moving.to_measure(v4(), &advertised(), true), Some(v6()));
}
