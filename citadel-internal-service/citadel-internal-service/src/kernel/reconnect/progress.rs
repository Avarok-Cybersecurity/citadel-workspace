//! What a session's windows are told of each reconnect attempt: the attempt that failed, why and
//! when the next is due, then how the attempts ended. Pure; run.rs sends what this builds.

use super::policy::FailureKind;
use crate::kernel::retry_notice::{notice, Retry};
use citadel_internal_service_types::{
    InternalServiceResponse, RetryReason, RetryTarget, SupervisorState,
};
use std::time::Duration;

/// Attempt `attempt` (0-based, as run.rs counts) failed for `kind`; the next is due in `next`.
pub(super) fn attempt_failed(
    cid: u64,
    attempt: u32,
    kind: FailureKind,
    next: Duration,
) -> InternalServiceResponse {
    let reason = match kind {
        FailureKind::Refused => RetryReason::Refused,
        FailureKind::Transient => RetryReason::Unreachable,
        FailureKind::ServerHoldsSession => RetryReason::ServerBusy,
        FailureKind::ServerNotConfirmed => RetryReason::ServerNotConfirmed,
    };
    told(
        cid,
        attempt,
        SupervisorState::Degraded,
        Some(reason),
        Some(next),
    )
}

/// The attempts ended on attempt `attempt` (0-based): `Healed` or `GaveUp`.
pub(super) fn ended(cid: u64, attempt: u32, state: SupervisorState) -> InternalServiceResponse {
    told(cid, attempt, state, None, None)
}

fn told(
    cid: u64,
    attempt: u32,
    state: SupervisorState,
    reason: Option<RetryReason>,
    next: Option<Duration>,
) -> InternalServiceResponse {
    let retry = Retry {
        target: RetryTarget::ServerSignIn,
        attempt: attempt.saturating_add(1),
        reason,
        next,
    };
    InternalServiceResponse::SupervisorNotification(notice(cid, None, state, Some(retry)))
}
