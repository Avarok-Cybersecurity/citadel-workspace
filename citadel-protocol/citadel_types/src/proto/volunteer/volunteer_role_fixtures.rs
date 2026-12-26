//! Shared fixtures for the volunteer role's tests.

use std::time::Duration;

use super::*;
use crate::proto::{PathClass, PathClasses};

pub(super) const MS: fn(u64) -> Duration = Duration::from_millis;
pub(super) const A: u64 = 1;
pub(super) const C: u64 = 3;

pub(super) fn classes() -> PathClasses {
    PathClasses::of(&[PathClass::Control, PathClass::Msg])
}

pub(super) const VIEW: RequestView = RequestView {
    requester_leg: LegState::Direct,
    target_leg: LegState::Direct,
    in_scope: true,
    all_at_version: true,
    mtu: Some(1247),
};

pub(super) fn req(req_id: u64) -> IncomingRequest {
    IncomingRequest {
        requester: A,
        req_id,
        target: C,
        classes: classes(),
        nonce: [5; 32],
    }
}

pub(super) fn rig() -> (VolunteerRelayConfig, TunnelTable, VolunteerRole) {
    let cfg = VolunteerRelayConfig::CONSERVATIVE;
    (
        cfg.clone(),
        TunnelTable::new(&cfg, MS(0)),
        VolunteerRole::default(),
    )
}

pub(super) fn offer_of(step: &Step) -> (u64, u32) {
    match step.out.as_slice() {
        [Outbound {
            to: C,
            msg:
                VolunteerControl::TunnelOffer {
                    offer_id,
                    tid,
                    from: A,
                    nonce,
                    ..
                },
            delay,
        }] => {
            assert_eq!(*nonce, [5; 32], "the requester's nonce goes to the target");
            assert_eq!(*delay, Duration::ZERO);
            (*offer_id, *tid)
        }
        other => panic!("expected one offer to C, got {other:?}"),
    }
}

pub(super) fn assert_unavailable(step: &Step, req_id: u64) {
    match step.out.as_slice() {
        [Outbound {
            to: A,
            msg: VolunteerControl::Unavailable { req_id: r },
            delay,
        }] => {
            assert_eq!(*r, req_id);
            assert!((WireAnswer::MIN_DELAY..=WireAnswer::MAX_DELAY).contains(delay));
        }
        other => panic!("expected one delayed Unavailable to A, got {other:?}"),
    }
}
