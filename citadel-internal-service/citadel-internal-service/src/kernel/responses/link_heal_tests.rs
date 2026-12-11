//! Each step of the protocol's heal reaches the windows as the server link's notification, in the
//! shape the UI reads (its fixture: citadel-workspaces `lib/reconnect/__tests__`).

use super::{heal_notice, link_status_of};
use crate::kernel::supervisor::LinkStatus;
use citadel_internal_service_types::{
    InternalServiceResponse, RetryReason, RetryTarget, SupervisorNotification, SupervisorState,
};
use citadel_sdk::prelude::{HealFailure, HealStep, LinkHealEvent, ReattachRefusal};
use std::time::Duration;

const CID: u64 = 41;

fn told(attempt: u32, step: HealStep) -> SupervisorNotification {
    heal_notice(&LinkHealEvent {
        session_cid: CID,
        attempt,
        step,
    })
    .expect("a step this agent knows")
}

#[test]
fn a_failed_attempt_says_which_why_and_when_the_next_is_due() {
    let n = told(
        3,
        HealStep::Failed {
            reason: HealFailure::Unreachable,
            detail: "connection refused".into(),
            next_retry_in: Some(Duration::from_secs(8)),
        },
    );
    assert_eq!(
        n,
        SupervisorNotification {
            cid: CID,
            peer_cid: None,
            state: SupervisorState::Degraded,
            request_id: None,
            retrying: Some(RetryTarget::ServerLink),
            attempt: Some(3),
            reason: Some(RetryReason::Unreachable),
            next_retry_ms: Some(8_000),
        }
    );
    // The wire shape the UI's fixture is written against.
    let wire = serde_json::to_value(InternalServiceResponse::SupervisorNotification(n)).unwrap();
    assert_eq!(
        wire,
        serde_json::json!({ "SupervisorNotification": {
            "cid": CID, "peer_cid": null, "state": "Degraded", "request_id": null,
            "retrying": "ServerLink", "attempt": 3, "reason": "Unreachable", "next_retry_ms": 8000,
        }})
    );
}

#[test]
fn the_last_failure_names_no_next_attempt() {
    let n = told(
        6,
        HealStep::Failed {
            reason: HealFailure::TimedOut,
            detail: String::new(),
            next_retry_in: None,
        },
    );
    assert_eq!(
        (n.state, n.reason, n.next_retry_ms),
        (SupervisorState::Degraded, Some(RetryReason::TimedOut), None)
    );
}

#[test]
fn each_ending_is_its_own_state() {
    let ends = [
        (HealStep::Reattached, SupervisorState::Healed, None),
        (
            HealStep::Refused {
                reason: ReattachRefusal::NotHeld,
            },
            SupervisorState::SigningInAgain,
            Some(RetryReason::Refused),
        ),
        // The session could not carry on whole: the server ended it, and it signs in afresh.
        (
            HealStep::Refused {
                reason: ReattachRefusal::JournalOverflow,
            },
            SupervisorState::SigningInAgain,
            Some(RetryReason::Refused),
        ),
        (
            HealStep::Refused {
                reason: ReattachRefusal::RekeyAbandoned,
            },
            SupervisorState::SigningInAgain,
            Some(RetryReason::Refused),
        ),
        (HealStep::GaveUp, SupervisorState::GaveUp, None),
    ];
    for (step, state, reason) in ends {
        let n = told(4, step);
        assert_eq!((n.state, n.reason, n.attempt), (state, reason, Some(4)));
        assert_eq!(
            (n.retrying, n.next_retry_ms, n.peer_cid),
            (Some(RetryTarget::ServerLink), None, None)
        );
    }
}

/// The supervisor stops probing a link being healed and resumes on the reattach. A heal that ends
/// any other way leaves it to the session's drop, which the reconnect answers with a fresh sign-in.
#[test]
fn the_supervisor_follows_the_heal_and_leaves_its_end_to_the_drop() {
    let failed = HealStep::Failed {
        reason: HealFailure::Interrupted,
        detail: String::new(),
        next_retry_in: Some(Duration::from_secs(2)),
    };
    assert_eq!(link_status_of(&failed), Some(LinkStatus::Reconnecting));
    assert_eq!(link_status_of(&HealStep::Reattached), Some(LinkStatus::Up));
    let refused = HealStep::Refused {
        reason: ReattachRefusal::RekeyAbandoned,
    };
    assert_eq!(link_status_of(&refused), None);
    assert_eq!(link_status_of(&HealStep::GaveUp), None);
}
