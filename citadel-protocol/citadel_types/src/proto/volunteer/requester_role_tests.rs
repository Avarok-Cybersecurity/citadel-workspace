use std::time::Duration;

use super::*;
use crate::proto::{PathClass, PathClasses};

const S: fn(u64) -> Duration = Duration::from_secs;
const B: u64 = 2;
const C: u64 = 3;

fn ask(policy: &PeerRelayUse) -> AttemptAsk<'_> {
    AttemptAsk {
        target: C,
        forwarder: B,
        classes: PathClasses::of(&[PathClass::Control, PathClass::Msg]),
        est_kbps: 300,
        nonce: [4; 32],
        policy,
        relay_only: false,
        all_at_version: true,
    }
}

fn policy() -> PeerRelayUse {
    PeerRelayUse::Volunteers(RelayScope::SameWorkspace)
}

fn started(r: &mut RequesterRole, now: Duration) -> u64 {
    let p = policy();
    match r.start(ask(&p), now).unwrap() {
        [Outbound {
            to: C,
            msg:
                VolunteerControl::RelayIntent {
                    attempt_id,
                    forwarder: B,
                    nonce: n1,
                },
            ..
        }, Outbound {
            to: B,
            msg:
                VolunteerControl::TunnelRequest {
                    req_id,
                    target: C,
                    nonce: n2,
                    ..
                },
            ..
        }] => {
            assert_eq!(attempt_id, req_id);
            assert_eq!(n1, n2, "the same nonce to both");
            req_id
        }
        other => panic!("{other:?}"),
    }
}

#[test]
fn an_attempt_announces_to_the_target_and_asks_the_volunteer() {
    let mut r = RequesterRole::default();
    let id = started(&mut r, S(0));
    let ready = r
        .on_ready(B, id, 17, Some(RttBucket::Under20Ms), 1247)
        .unwrap();
    assert_eq!(
        (ready.target, ready.forwarder, ready.tid, ready.mtu),
        (C, B, 17, 1247)
    );
    assert_eq!(
        r.on_ready(B, id, 17, Some(RttBucket::Under20Ms), 1247),
        None,
        "answered once"
    );
}

#[test]
fn only_the_asked_volunteer_can_answer() {
    let mut r = RequesterRole::default();
    let id = started(&mut r, S(0));
    assert_eq!(r.on_ready(C, id, 1, Some(RttBucket::Under20Ms), 1200), None);
    assert_eq!(r.on_unavailable(9, id), None);
    assert_eq!(r.on_unavailable(B, id), Some(C));
}

#[test]
fn relay_only_never_version_and_self_refuse_before_sending() {
    let mut r = RequesterRole::default();
    let p = policy();
    let never = PeerRelayUse::Never;
    assert_eq!(
        r.start(
            AttemptAsk {
                relay_only: true,
                ..ask(&p)
            },
            S(0)
        ),
        Err(AttemptRefusal::RelayOnly)
    );
    assert_eq!(
        r.start(ask(&never), S(0)),
        Err(AttemptRefusal::NotPermitted)
    );
    assert_eq!(
        r.start(
            AttemptAsk {
                all_at_version: false,
                ..ask(&p)
            },
            S(0)
        ),
        Err(AttemptRefusal::BelowVersion)
    );
    assert_eq!(
        r.start(
            AttemptAsk {
                forwarder: C,
                ..ask(&p)
            },
            S(0)
        ),
        Err(AttemptRefusal::SameNode)
    );
}

#[test]
fn attempts_are_limited_and_unanswered_ones_expire() {
    let mut r = RequesterRole::default();
    let p = policy();
    started(&mut r, S(0));
    started(&mut r, S(0));
    assert_eq!(
        r.start(ask(&p), S(0)),
        Err(AttemptRefusal::Limited),
        "two in parallel"
    );
    assert!(r.expire(ATTEMPT_TIMEOUT - S(1)).is_empty());
    assert_eq!(r.expire(ATTEMPT_TIMEOUT), [C, C]);
    started(&mut r, S(20));
    assert_eq!(
        r.start(ask(&p), S(21)),
        Err(AttemptRefusal::Limited),
        "three per window"
    );
}
