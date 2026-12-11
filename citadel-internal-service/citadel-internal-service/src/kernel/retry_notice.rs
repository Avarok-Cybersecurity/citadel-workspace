//! The one place a `SupervisorNotification` is built, for every reporter: the supervisor's own
//! events, the agent's server sign-in retries and the protocol's heal of a session's link all
//! reach a session's windows in this shape.

use citadel_internal_service_types::{
    RetryReason, RetryTarget, SupervisorNotification, SupervisorState,
};
use std::time::Duration;

/// A numbered attempt at `target`, or how its attempts ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Retry {
    pub target: RetryTarget,
    pub attempt: u32,
    pub reason: Option<RetryReason>,
    /// From now until the next attempt; `None` when none is due.
    pub next: Option<Duration>,
}

/// The notification for session `cid` (and, with `peer_cid`, one of its peers).
pub(crate) fn notice(
    cid: u64,
    peer_cid: Option<u64>,
    state: SupervisorState,
    retry: Option<Retry>,
) -> SupervisorNotification {
    SupervisorNotification {
        cid,
        peer_cid,
        state,
        request_id: None,
        retrying: retry.map(|r| r.target),
        attempt: retry.map(|r| r.attempt),
        reason: retry.and_then(|r| r.reason),
        next_retry_ms: retry.and_then(|r| r.next).map(millis),
    }
}

/// Whole milliseconds, saturating: a wait past 49 days reads as the longest one the wire holds.
fn millis(wait: Duration) -> u32 {
    u32::try_from(wait.as_millis()).unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_retry_carries_its_target_attempt_reason_and_wait() {
        let retry = Retry {
            target: RetryTarget::ServerSignIn,
            attempt: 3,
            reason: Some(RetryReason::Unreachable),
            next: Some(Duration::from_millis(8_000)),
        };
        let n = notice(7, None, SupervisorState::Degraded, Some(retry));
        assert_eq!(n.retrying, Some(RetryTarget::ServerSignIn));
        assert_eq!(n.attempt, Some(3));
        assert_eq!(n.reason, Some(RetryReason::Unreachable));
        assert_eq!(n.next_retry_ms, Some(8_000));
        assert_eq!(n.request_id, None);
    }

    #[test]
    fn a_plain_state_carries_no_retry_and_a_huge_wait_saturates() {
        let n = notice(7, Some(9), SupervisorState::Healed, None);
        assert_eq!(
            (n.retrying, n.attempt, n.reason, n.next_retry_ms),
            (None, None, None, None)
        );
        assert_eq!(millis(Duration::from_secs(u64::MAX / 2)), u32::MAX);
    }
}
