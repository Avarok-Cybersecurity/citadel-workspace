use super::*;

const MIN: u64 = 60_000;
const CHECKS: WorkspaceChecks = WorkspaceChecks {
    restate_every: Duration::from_secs(5 * 60),
};

fn each(pairs: &[(u64, bool)]) -> Verdicts {
    Verdicts::Each(pairs.iter().copied().collect())
}

#[test]
fn a_first_ask_waits_a_few_seconds_then_could_not_be_checked() {
    let mut held = Held::new(CHECKS);
    assert!(held.ask(1, 0));
    assert!(!held.ask(1, 10), "named once");
    assert_eq!(held.standing(1, ms(FIRST_ASK_WAITS) - 1), None);
    assert_eq!(
        held.standing(1, ms(FIRST_ASK_WAITS)),
        Some(Standing::CouldNotCheck)
    );
    assert_eq!(
        held.standing(2, 0),
        Some(Standing::CouldNotCheck),
        "never named"
    );
}

#[test]
fn a_yes_holds_for_two_namings_without_the_server_and_a_no_ends_at_once() {
    let mut held = Held::new(CHECKS);
    held.ask(1, 0);
    held.ask(2, 0);
    held.heard(&each(&[(1, true), (2, false)]), MIN);
    assert_eq!(held.standing(1, MIN), Some(Standing::Served));
    assert_eq!(held.standing(2, MIN), Some(Standing::NotForYou));
    assert_eq!(held.standing(1, 11 * MIN), Some(Standing::Served));
    assert_eq!(
        held.standing(1, 11 * MIN + 1),
        Some(Standing::CouldNotCheck)
    );
    held.heard(&each(&[(1, true)]), 11 * MIN);
    assert_eq!(
        held.standing(1, 11 * MIN + 1),
        Some(Standing::Served),
        "a fresh answer renews it"
    );
    assert_eq!(held.users(11 * MIN + 1), BTreeSet::from([1]));
}

#[test]
fn a_node_not_advertised_or_over_the_cap_serves_nobody() {
    for refusal in [Verdicts::NotAdvertised, Verdicts::TooMany { asked: 300 }] {
        let mut held = Held::new(CHECKS);
        held.ask(1, 0);
        held.heard(&each(&[(1, true)]), 0);
        held.heard(&refusal, MIN);
        assert_eq!(
            held.standing(1, MIN),
            Some(Standing::NotForYou),
            "{refusal:?}"
        );
    }
}

#[test]
fn a_verdict_on_an_account_never_named_is_not_kept() {
    let mut held = Held::new(CHECKS);
    held.heard(&each(&[(9, true)]), 0);
    assert_eq!(held.standing(9, 0), Some(Standing::CouldNotCheck));
    assert!(held.users(0).is_empty());
}

#[test]
fn an_account_that_went_is_no_longer_named() {
    let mut held = Held::new(CHECKS);
    held.ask(5, 0);
    held.heard(&each(&[(5, true)]), 0);
    held.forget(5);
    assert_eq!(held.standing(5, 0), Some(Standing::CouldNotCheck));
    assert!(held.asks().is_empty());
}
