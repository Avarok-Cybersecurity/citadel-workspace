//! T1 (docs/plans/wake-notifications-flow-and-tests.md §6): who may wake whom, and how often.

use super::prefs::{owner_default_w7, validate};
use super::rules::{
    decide, prefs_admit, PairBucket, SenderWindow, WakeDecision, WakeFacts, HOUR_MS,
    NOT_TO_YOURSELF, SEND_DENIED,
};
use super::test_support::TEST_POLICY;
use citadel_workspace_types::wake_notices::{WakeFrom, WakePrefs, MAX_WAKE_PREF_SENDERS};

const LIMITS: super::config::WakeLimits = TEST_POLICY.limits;

fn facts(prefs: &WakePrefs) -> WakeFacts<'_> {
    WakeFacts {
        sender: "alice",
        sender_may_send: true,
        recipient: "bob",
        recipient_may_be_woken: true,
        prefs,
        pair: None,
        window: None,
        now_ms: 1_000_000,
    }
}

fn sent(decision: &WakeDecision) -> bool {
    matches!(decision, WakeDecision::Send { .. })
}

#[test]
fn by_default_any_member_may_wake_any_other() {
    let prefs = owner_default_w7();
    assert!(sent(&decide(&facts(&prefs), &LIMITS)));
}

#[test]
fn a_sender_without_the_permission_or_to_themselves_is_refused() {
    let prefs = owner_default_w7();
    let denied = WakeFacts {
        sender_may_send: false,
        ..facts(&prefs)
    };
    assert_eq!(decide(&denied, &LIMITS), WakeDecision::Refused(SEND_DENIED));
    let own = WakeFacts {
        recipient: "alice",
        ..facts(&prefs)
    };
    assert_eq!(
        decide(&own, &LIMITS),
        WakeDecision::Refused(NOT_TO_YOURSELF)
    );
}

#[test]
fn the_recipients_rule_decides_and_muted_wins() {
    let rule = |wake_from: WakeFrom, muted: &[&str], allowed: &[&str]| WakePrefs {
        wake_from,
        muted: muted.iter().map(|s| s.to_string()).collect(),
        allowed: allowed.iter().map(|s| s.to_string()).collect(),
    };
    // (rule, whether alice gets through)
    for (prefs, admitted) in [
        (rule(WakeFrom::Workspace, &[], &[]), true),
        (rule(WakeFrom::Workspace, &["alice"], &[]), false),
        (rule(WakeFrom::Workspace, &["carol"], &[]), true),
        (rule(WakeFrom::AllowedOnly, &[], &["alice"]), true),
        (rule(WakeFrom::AllowedOnly, &[], &["carol"]), false),
        (rule(WakeFrom::AllowedOnly, &["alice"], &["alice"]), false),
        (rule(WakeFrom::Nobody, &[], &["alice"]), false),
    ] {
        assert_eq!(prefs_admit(&prefs, "alice"), admitted, "{prefs:?}");
        let decision = decide(&facts(&prefs), &LIMITS);
        assert_eq!(sent(&decision), admitted, "{prefs:?}: {decision:?}");
        if !admitted {
            assert!(
                matches!(decision, WakeDecision::NotDelivered { .. }),
                "{decision:?}"
            );
        }
    }
}

#[test]
fn a_recipient_who_cannot_be_woken_is_not_delivered_to_and_still_counts() {
    let prefs = owner_default_w7();
    let guest = WakeFacts {
        recipient_may_be_woken: false,
        ..facts(&prefs)
    };
    let WakeDecision::NotDelivered { pair, window } = decide(&guest, &LIMITS) else {
        panic!("not delivered");
    };
    assert_eq!((pair.tokens, window.sent), (LIMITS.per_pair_burst - 1, 1));
}

#[test]
fn the_pair_runs_out_at_its_burst_and_refills_one_per_interval() {
    let prefs = owner_default_w7();
    let mut f = facts(&prefs);
    for _ in 0..LIMITS.per_pair_burst {
        let WakeDecision::Send { pair, window } = decide(&f, &LIMITS) else {
            panic!("within the burst");
        };
        f.pair = Some(pair);
        f.window = Some(window);
    }
    assert_eq!(
        decide(&f, &LIMITS),
        WakeDecision::RateLimited {
            retry_after_ms: LIMITS.per_pair_refill_ms
        }
    );
    f.now_ms += LIMITS.per_pair_refill_ms - 1;
    assert!(matches!(
        decide(&f, &LIMITS),
        WakeDecision::RateLimited { retry_after_ms: 1 }
    ));
    f.now_ms += 1;
    assert!(sent(&decide(&f, &LIMITS)), "one refilled");
}

#[test]
fn a_sender_runs_out_for_the_hour_across_recipients() {
    let prefs = owner_default_w7();
    let started = 1_000_000;
    let full = SenderWindow {
        started_ms: started,
        sent: LIMITS.per_sender_per_hour,
    };
    let f = WakeFacts {
        window: Some(full),
        pair: Some(PairBucket {
            tokens: 2,
            refilled_at_ms: started,
        }),
        now_ms: started + 10,
        ..facts(&prefs)
    };
    assert_eq!(
        decide(&f, &LIMITS),
        WakeDecision::RateLimited {
            retry_after_ms: HOUR_MS - 10
        }
    );
    let next_hour = WakeFacts {
        now_ms: started + HOUR_MS,
        ..f
    };
    let WakeDecision::Send { window, .. } = decide(&next_hour, &LIMITS) else {
        panic!("a new hour");
    };
    assert_eq!(
        window,
        SenderWindow {
            started_ms: started + HOUR_MS,
            sent: 1
        }
    );
}

#[test]
fn only_bounded_well_formed_lists_are_stored() {
    let mut prefs = owner_default_w7();
    assert!(validate(&prefs).is_ok());
    prefs.muted = vec!["bo\nb".to_string()];
    assert!(validate(&prefs).is_err());
    prefs.muted = (0..=MAX_WAKE_PREF_SENDERS)
        .map(|n| format!("m{n}"))
        .collect();
    assert!(validate(&prefs).is_err());
    prefs.muted.pop();
    assert!(validate(&prefs).is_ok());
}
