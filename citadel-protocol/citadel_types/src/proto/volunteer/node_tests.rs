//! Three nodes exchanging control messages through [`VolunteerNode`], as the wire carries them.

use bytes::BytesMut;

use super::frame::{classify, encode_tunnel, Framed};
use super::node_fixtures::*;
use super::*;
use crate::proto::{PathClass, PathClasses};

#[test]
fn a_tunnel_comes_up_and_the_volunteer_forwards_between_its_ends() {
    let mut w = world();
    w.attempt();
    let [ready] = w.ready.as_slice() else {
        panic!("{:?}", w.ready)
    };
    let [accepted] = w.accepted.as_slice() else {
        panic!("{:?}", w.accepted)
    };
    assert_eq!((ready.forwarder, ready.target, ready.mtu), (B, C, 1247));
    assert_eq!(ready.peer_rtt, Some(RttBucket::Under50Ms));
    assert_eq!((accepted.forwarder, accepted.requester), (B, A));
    assert!(matches!(
        w.events.as_slice(),
        [(B, VolunteerEvent::TunnelOpened { .. })]
    ));

    let to_c = Link::default();
    let plane = w.nodes.get_mut(&B).unwrap().plane_mut();
    plane.add_leg(C, to_c.clone());
    let mut frame = Vec::new();
    encode_tunnel(ready.tid, b"opaque", &mut frame);
    let out = plane.on_frame(A, BytesMut::from(&frame[..]), MS(6));
    assert_eq!(out, PlaneOutcome::Forwarded);
    let sent = to_c.0.borrow();
    match classify(&sent[0]) {
        Framed::Tunnel { tid, payload, .. } => {
            assert_eq!(tid, accepted.tid);
            assert_eq!(payload, b"opaque");
        }
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_relay_only_target_declines_and_the_requester_hears_unavailable() {
    let mut w = world();
    let s = NodeSettings {
        relay_only: true,
        ..settings(false)
    };
    w.nodes.insert(C, VolunteerNode::new(s, MS(0)));
    w.attempt();
    assert!(w.ready.is_empty() && w.accepted.is_empty());
    assert_eq!(w.failed, [C]);
}

#[test]
fn a_node_that_is_not_a_volunteer_refuses_every_request() {
    let mut w = world();
    w.nodes
        .insert(B, VolunteerNode::new(settings(false), MS(0)));
    w.attempt();
    assert_eq!(w.failed, [C]);
    assert!(matches!(
        w.events.as_slice(),
        [(
            B,
            VolunteerEvent::Refused {
                reason: VolunteerRefusal::Disabled,
                ..
            }
        )]
    ));
}

#[test]
fn turning_volunteering_off_closes_every_tunnel() {
    let mut w = world();
    w.attempt();
    let dir = w.dirs[&B].clone();
    let b = w.nodes.get_mut(&B).unwrap();
    let closed = b.set_settings(&dir, settings(false), MS(10)).events;
    let [VolunteerEvent::TunnelClosed(closed)] = closed.as_slice() else {
        panic!("{closed:?}")
    };
    assert_eq!(closed.reason, TunnelCloseReason::VolunteerStopped);
    let late = b.on_message(
        &dir,
        A,
        VolunteerControl::TunnelRequest {
            req_id: 50,
            target: C,
            classes: PathClasses::of(&[PathClass::Control, PathClass::Msg]),
            est_kbps: 1,
            nonce: [0; 32],
        },
        0,
        MS(11),
    );
    assert!(matches!(
        late.out[0].msg,
        VolunteerControl::Unavailable { req_id: 50 }
    ));
}

#[test]
fn ticks_reap_idle_tunnels_and_end_unanswered_attempts() {
    let mut w = world();
    w.attempt();
    let dir = w.dirs[&B].clone();
    let idle = VolunteerRelayConfig::CONSERVATIVE.idle_timeout();
    let step = w.nodes.get_mut(&B).unwrap().tick(&dir, 0, MS(5) + idle);
    assert!(
        matches!(step.events.as_slice(), [VolunteerEvent::TunnelClosed(c)] if c.reason == TunnelCloseReason::Idle)
    );

    let silent = Dir {
        direct: [A, C].into(),
        ..Dir::all_direct()
    };
    let a = w.nodes.get_mut(&A).unwrap();
    let classes = PathClasses::of(&[PathClass::Control, PathClass::Msg]);
    a.attempt(&silent, wish(classes, [1; 32]), MS(100)).unwrap();
    assert_eq!(a.tick(&silent, 0, MS(100) + ATTEMPT_TIMEOUT).failed, [C]);
}

#[test]
fn a_leg_too_small_for_quic_is_not_a_usable_direct_leg() {
    let mut w = world();
    w.dirs.get_mut(&B).unwrap().datagram = 1204;
    w.attempt();
    assert_eq!(refusal_at_b(&w), VolunteerRefusal::NoDirectLeg);
    assert_eq!(w.failed, [C]);
}

#[test]
fn an_end_outside_the_volunteers_scope_is_refused() {
    let mut w = world();
    w.dirs.get_mut(&B).unwrap().outside.insert(C);
    w.attempt();
    assert_eq!(refusal_at_b(&w), VolunteerRefusal::OutOfScope);
}

#[test]
fn adverts_go_only_to_direct_peers() {
    let mut w = world();
    let dir = Dir {
        direct: [C].into(),
        ..Dir::all_direct()
    };
    let b = w.nodes.get_mut(&B).unwrap();
    assert_eq!(b.advert_for(&dir, A, MS(0)), None);
    assert!(b.advert_for(&dir, C, MS(0)).is_some());
}

#[test]
fn a_relay_only_requester_never_starts_an_attempt() {
    let mut w = world();
    let s = NodeSettings {
        relay_only: true,
        ..settings(false)
    };
    let mut a: VolunteerNode<Link> = VolunteerNode::new(s, MS(0));
    let classes = PathClasses::of(&[PathClass::Control, PathClass::Msg]);
    let got = a.attempt(&w.dirs[&A], wish(classes, [1; 32]), MS(0));
    assert_eq!(got, Err(AttemptRefusal::RelayOnly));
    w.nodes.insert(A, a);
}

#[test]
fn a_target_declines_a_volunteer_outside_its_own_scope() {
    let mut w = world();
    w.dirs.get_mut(&C).unwrap().outside.insert(B);
    w.attempt();
    assert!(w.accepted.is_empty());
    assert_eq!(w.failed, [C]);
}
