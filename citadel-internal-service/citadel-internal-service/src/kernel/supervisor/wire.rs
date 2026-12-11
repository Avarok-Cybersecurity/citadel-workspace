//! What the windows of a session are told of a `SupervisorEvent`.

use super::types::{Cid, SupervisorEvent};
use crate::kernel::retry_notice::{notice, Retry};
use citadel_internal_service_types::{
    RetryReason, RetryTarget, SupervisorNotification, SupervisorState,
};
use std::time::Duration;

impl SupervisorEvent {
    /// What the windows of session `cid` are told.
    pub fn wire(self, cid: Cid) -> SupervisorNotification {
        let (peer_cid, state, retry) = match self {
            Self::Healing { .. } => (None, SupervisorState::Healing, None),
            Self::Healed => (None, SupervisorState::Healed, None),
            Self::PeerDialing { peer_cid } => (Some(peer_cid), SupervisorState::Healing, None),
            Self::PeerRestored { peer_cid, .. } => (Some(peer_cid), SupervisorState::Healed, None),
            Self::Degraded { peer_cid } => (Some(peer_cid), SupervisorState::Degraded, None),
            Self::PathRetry {
                peer_cid,
                attempt,
                next_in,
            } => (
                Some(peer_cid),
                SupervisorState::Degraded,
                Some(retry(
                    RetryTarget::DirectRoute,
                    attempt,
                    RetryReason::Relayed,
                    next_in,
                )),
            ),
            Self::WatchRetry { attempt, next_in } => (
                None,
                SupervisorState::Degraded,
                Some(retry(
                    RetryTarget::NetworkWatch,
                    attempt,
                    RetryReason::WatchStopped,
                    next_in,
                )),
            ),
            Self::WatchRestored { attempt } => (
                None,
                SupervisorState::Healed,
                Some(Retry {
                    target: RetryTarget::NetworkWatch,
                    attempt,
                    reason: None,
                    next: None,
                }),
            ),
        };
        notice(cid, peer_cid, state, retry)
    }
}

fn retry(target: RetryTarget, attempt: u32, reason: RetryReason, next_in: Duration) -> Retry {
    Retry {
        target,
        attempt,
        reason: Some(reason),
        next: Some(next_in),
    }
}
