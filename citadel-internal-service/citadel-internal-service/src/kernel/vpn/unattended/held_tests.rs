use super::*;

const MIN: u64 = 60_000;
const CHECKS: WorkspaceChecks = WorkspaceChecks {
    restate_every: Duration::from_secs(5 * 60),
    good_for: Duration::from_secs(60 * 60),
};

fn each(pairs: &[(u64, bool)]) -> Verdicts {
    Verdicts::Each(pairs.iter().copied().collect())
}

#[test]
fn a_first_ask_waits_a_few_seconds_then_could_not_be_checked() {
    let mut held = Held::new(CHECKS);
    assert!(held.ask(1, 0));
    assert!(!held.ask(1, 10), "named once");
    assert_eq!(held.standing(1, ms(FIRST_ASK_WAITS) - 1), Standing::Waiting);
    assert_eq!(
        held.standing(1, ms(FIRST_ASK_WAITS)),
        Standing::CouldNotCheck
    );
    assert_eq!(held.standing(2, 0), Standing::CouldNotCheck, "never named");
}

#[test]
fn a_yes_holds_for_an_hour_without_the_server_and_a_no_ends_at_once() {
    let mut held = Held::new(CHECKS);
    held.ask(1, 0);
    held.ask(2, 0);
    held.heard(&each(&[(1, true), (2, false)]), MIN);
    assert_eq!(held.standing(1, MIN), Standing::Yes);
    assert_eq!(held.standing(2, MIN), Standing::No);
    assert_eq!(held.standing(1, 61 * MIN), Standing::Yes);
    assert_eq!(held.standing(1, 61 * MIN + 1), Standing::CouldNotCheck);
    held.heard(&each(&[(1, true)]), 61 * MIN);
    assert_eq!(
        held.standing(1, 61 * MIN + 1),
        Standing::Yes,
        "a fresh answer renews it"
    );
    assert_eq!(held.users(61 * MIN + 1), BTreeSet::from([1]));
}

#[test]
fn a_node_not_advertised_or_over_the_cap_serves_nobody() {
    for refusal in [Verdicts::NotAdvertised, Verdicts::TooMany { asked: 300 }] {
        let mut held = Held::new(CHECKS);
        held.ask(1, 0);
        held.heard(&each(&[(1, true)]), 0);
        held.heard(&refusal, MIN);
        assert_eq!(held.standing(1, MIN), Standing::No, "{refusal:?}");
    }
}

#[test]
fn a_verdict_on_an_account_never_named_is_not_kept() {
    let mut held = Held::new(CHECKS);
    held.heard(&each(&[(9, true)]), 0);
    assert_eq!(held.standing(9, 0), Standing::CouldNotCheck);
    assert!(held.users(0).is_empty());
}

/// 07 §7.10: a no ends a served stream at once, a stale yes ends it as not checked, and a yes
/// joins a known peer again; a first ask still waiting is left alone.
#[test]
fn a_recheck_ends_the_refused_and_the_stale_and_joins_again_the_allowed() {
    let mut held = Held::new(CHECKS);
    for cid in 1..=5 {
        held.ask(cid, 0);
    }
    held.heard(&each(&[(1, true), (2, false), (3, true), (5, true)]), 0);
    held.heard(&each(&[(5, true)]), 30 * MIN);
    let now = 61 * MIN;
    held.ask(6, now);
    let recheck = held.recheck(&[1, 2, 6], &[3, 5], now);
    assert_eq!(
        recheck.end,
        vec![(1, CloseReason::CouldNotCheck), (2, CloseReason::NotForYou)]
    );
    assert_eq!(recheck.readmit, vec![5]);
    held.forget(5);
    assert_eq!(held.standing(5, now), Standing::CouldNotCheck);
    assert!(!held.asks().contains(&5));
}
