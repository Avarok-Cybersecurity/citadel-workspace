//! The protocol's heal of a session's link to its server (`NodeResult::LinkHeal`), told to the
//! session's windows as a `SupervisorNotification` about the server link: each failed attempt
//! with its reason and the wait until the next, then how the heal ended.
//!
//! The session's supervisor hears it too: a failed attempt means the link is down and is being
//! brought back, a reattach that it is up. A heal that gives up, or that the server refuses, ends
//! the session in the protocol, and the drop it reports runs the agent's own reconnect (a fresh
//! sign-in, `kernel/reconnect`): only then does the agent reconnect anything itself.

use crate::kernel::retry_notice::{notice, Retry};
use crate::kernel::supervisor::{LinkStatus, Signal};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceResponse, RetryReason, RetryTarget, SupervisorNotification, SupervisorState,
};
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{HealFailure, HealStep, LinkHealEvent, Ratchet};

pub(super) fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    event: &LinkHealEvent,
) {
    info!(target: "citadel", "[LinkHeal] {}: attempt {}: {:?}", event.session_cid, event.attempt, event.step);
    if let Some(conn) = this.server_connection_map.read().get(&event.session_cid) {
        conn.heal.step(&event.step);
        conn.handoff.taken_over().step(&event.step);
    }
    // A heal redials the session's WebSocket, whatever carried it before.
    if let (HealStep::Reattached, Some(standby)) = (&event.step, &this.web_transport) {
        standby.healed(event.session_cid);
    }
    if let (HealStep::Reattached, Some(remote)) = (&event.step, this.remote.as_ref()) {
        let windows = crate::kernel::membership::windows_of(this, event.session_cid);
        crate::kernel::peer_sync::sync_after_connect(remote, event.session_cid, windows);
    }
    if let Some(status) = link_status_of(&event.step) {
        this.supervisors
            .signal(event.session_cid, Signal::Link(status));
    }
    match heal_notice(event) {
        Some(notification) => crate::kernel::membership::tell_windows(
            this,
            event.session_cid,
            InternalServiceResponse::SupervisorNotification(notification),
        ),
        None => {
            warn!(target: "citadel", "[LinkHeal] {}: a heal step this agent does not know: {:?}", event.session_cid, event.step)
        }
    }
}

/// What the windows are told of one heal step; `None` for a step newer than this agent.
pub(super) fn heal_notice(event: &LinkHealEvent) -> Option<SupervisorNotification> {
    let (state, reason, next) = match &event.step {
        HealStep::Failed {
            reason,
            next_retry_in,
            ..
        } => (
            SupervisorState::Degraded,
            Some(reason_of(*reason)),
            *next_retry_in,
        ),
        HealStep::Reattached => (SupervisorState::Healed, None, None),
        HealStep::Refused { .. } => (
            SupervisorState::SigningInAgain,
            Some(RetryReason::Refused),
            None,
        ),
        HealStep::GaveUp => (SupervisorState::GaveUp, None, None),
        _ => return None,
    };
    let retry = Retry {
        target: RetryTarget::ServerLink,
        attempt: event.attempt,
        reason,
        next,
    };
    Some(notice(event.session_cid, None, state, Some(retry)))
}

/// Where the server link stands after `step`, for the session's supervisor. `None` when the heal
/// ended without one: the protocol reports the session's drop next, and the reconnect takes over.
pub(super) fn link_status_of(step: &HealStep) -> Option<LinkStatus> {
    match step {
        HealStep::Failed { .. } => Some(LinkStatus::Reconnecting),
        HealStep::Reattached => Some(LinkStatus::Up),
        _ => None,
    }
}

fn reason_of(failure: HealFailure) -> RetryReason {
    match failure {
        HealFailure::Unreachable => RetryReason::Unreachable,
        HealFailure::Interrupted => RetryReason::Interrupted,
        HealFailure::TimedOut => RetryReason::TimedOut,
        // A path that delivered an answer which did not authenticate: the path, not this node.
        HealFailure::AnswerInvalid => RetryReason::Interrupted,
        // An unsealed refusal (reattach v3) costs the path, which anyone in it could have sent.
        HealFailure::RefusedUnsealed => RetryReason::Interrupted,
        // `Local`, and any reason newer than this agent: nothing the network did.
        _ => RetryReason::Local,
    }
}

#[cfg(test)]
#[path = "link_heal_tests.rs"]
mod tests;
