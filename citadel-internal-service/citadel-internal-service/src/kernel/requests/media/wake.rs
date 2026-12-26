//! When a call may wake a peer connection parked on the server relay. Pure: the caller supplies
//! the clock and the connection's attempt count.
//!
//! A parked connection is asked to look for a path again, and the call waits for it as for a
//! first attempt (`path_gate`). Asked on every open, it never settled: the window asks again each
//! second while it waits, every ask re-armed the campaign the moment its retries ran out, and the
//! answer stayed "still looking" (`PathPending`) for as long as the window kept asking. Behind a
//! VPN that blocks every path that was the whole call: dozens of refusals and no reason. So a
//! connection is woken once. A woken connection that is trying reads as upgrading, and the call
//! waits; one found parked again, after an attempt ended since the wake or [`WAKE_GRACE`] passed
//! without one (a plan with nothing to try attempts nothing), has answered: the call is told there
//! is no path, until [`WAKE_COOLDOWN`] has passed and a new call may try again.

use std::time::Duration;
use web_time::Instant;

/// How long after a wake whose attempts found no path a call is refused outright rather than
/// waking the connection again. Longer than a window's connect deadline, so one call never wakes
/// twice; short enough that a call placed after the network changed tries again.
pub(crate) const WAKE_COOLDOWN: Duration = Duration::from_secs(60);

/// How long a woken connection may still read parked before its campaign takes the wake up: the
/// two peers meet on their coordination endpoint first.
pub(crate) const WAKE_GRACE: Duration = Duration::from_secs(10);

/// A wake a call made: the connection's last attempt number then, and when.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct Wake {
    pub(crate) after_attempt: u32,
    pub(crate) at: Instant,
}

/// What a call does with a parked connection.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Parked {
    /// Ask it to look again, and record this wake.
    Wake(Wake),
    /// Its last wake was answered: an attempt ended since and found nothing, or none began.
    Spent,
}

/// The decision for a parked connection whose latest attempt is `last_attempt` (0 before any),
/// given the wake a call last made on it.
pub(crate) fn on_parked(prior: Option<Wake>, last_attempt: u32, now: Instant) -> Parked {
    let answered =
        |wake: Wake| last_attempt > wake.after_attempt || now.duration_since(wake.at) >= WAKE_GRACE;
    match prior {
        Some(wake) if !answered(wake) => Parked::Wake(wake),
        Some(wake) if now.duration_since(wake.at) < WAKE_COOLDOWN => Parked::Spent,
        _ => Parked::Wake(Wake {
            after_attempt: last_attempt,
            at: now,
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_parked_connection_is_woken_once_and_then_said_to_have_no_path() {
        let t0 = Instant::now();
        let Parked::Wake(wake) = on_parked(None, 1, t0) else {
            panic!("the first call did not wake the connection");
        };
        assert_eq!(wake.after_attempt, 1);
        // No attempt has ended since: the wake is still being answered (the re-arm meets at its
        // rendezvous before the cell says it is upgrading again).
        assert_eq!(
            on_parked(Some(wake), 1, t0 + Duration::from_secs(2)),
            Parked::Wake(wake)
        );
        // The woken attempt ended and the connection parked again: no second wake.
        assert_eq!(
            on_parked(Some(wake), 4, t0 + Duration::from_secs(5)),
            Parked::Spent
        );
    }

    /// A plan with nothing to try (relay-only, its relay unusable) attempts nothing when woken:
    /// no attempt ever ends, and the agent reproduced the field's endless `PathPending` (177
    /// refusals in 180 s) until the grace bounded it.
    #[test]
    fn a_wake_that_attempts_nothing_is_answered_after_the_grace() {
        let t0 = Instant::now();
        let wake = Wake {
            after_attempt: 1,
            at: t0,
        };
        let just_before = t0 + WAKE_GRACE - Duration::from_millis(1);
        assert_eq!(on_parked(Some(wake), 1, just_before), Parked::Wake(wake));
        assert_eq!(on_parked(Some(wake), 1, t0 + WAKE_GRACE), Parked::Spent);
    }

    #[test]
    fn a_call_after_the_cooldown_tries_again() {
        let t0 = Instant::now();
        let wake = Wake {
            after_attempt: 1,
            at: t0,
        };
        let later = t0 + WAKE_COOLDOWN;
        assert_eq!(
            on_parked(Some(wake), 4, later),
            Parked::Wake(Wake {
                after_attempt: 4,
                at: later
            })
        );
    }
}
