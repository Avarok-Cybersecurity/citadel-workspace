//! A retry with a reason: the same backoff as a lost tunnel, the reason said while it waits.

use super::*;
use citadel_internal_service_types::vpn::VpnRetryReason;

#[test]
fn a_relay_that_may_not_carry_vpn_is_waited_out_with_its_reason_said() {
    let mut t = connected(true);
    let ms = REOPEN_DELAYS_MS[0];
    let why = VpnRetryReason::RelayMayNotCarry;
    assert_eq!(
        t.on(Event::Ended(Ending::Retry(why))),
        vec![Command::RetryIn { ms }]
    );
    assert_eq!(
        t.state(),
        VpnState::Reconnecting {
            attempt: 1,
            next_try_ms: ms,
            because: Some(why),
        }
    );
    assert!(matches!(t.on(Event::RetryDue)[..], [Command::Open { .. }]));
    let ms = REOPEN_DELAYS_MS[1];
    assert_eq!(
        t.on(Event::Ended(Ending::Lost)),
        vec![Command::RetryIn { ms }]
    );
    assert_eq!(
        t.state(),
        VpnState::Reconnecting {
            attempt: 2,
            next_try_ms: ms,
            because: None,
        },
        "a plain loss says no reason"
    );
}

#[test]
fn a_reason_that_outlasts_the_waits_ends_as_a_loss_does() {
    let mut t = connected(true);
    let why = VpnRetryReason::RelayMayNotCarry;
    for _ in REOPEN_DELAYS_MS {
        let _retry = t.on(Event::Ended(Ending::Retry(why)));
        let _open = t.on(Event::RetryDue);
    }
    assert_eq!(t.on(Event::Ended(Ending::Retry(why))), vec![Command::Hold]);
    assert_eq!(t.state(), VpnState::Blocked);
}
