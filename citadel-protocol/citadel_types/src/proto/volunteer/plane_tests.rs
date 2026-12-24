use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::time::Duration;

use bytes::{Bytes, BytesMut};

use super::frame::{classify, encode_tunnel, Framed, CHANNEL_UDP};
use super::*;
use crate::proto::{PathClass, PathClasses};

const NOW: Duration = Duration::ZERO;

/// A link that records what it is sent, with a settable backlog.
#[derive(Clone, Default)]
struct Link {
    sent: Rc<RefCell<Vec<Bytes>>>,
    held: Rc<Cell<usize>>,
    refuse: Rc<Cell<bool>>,
}

impl Leg for Link {
    fn backlog(&self) -> (usize, usize) {
        (self.held.get(), 4096)
    }
    fn send(&self, frame: Bytes) -> bool {
        if self.refuse.get() {
            return false;
        }
        self.sent.borrow_mut().push(frame);
        true
    }
}

struct Rig {
    plane: ForwardingPlane<Link>,
    a: Link,
    c: Link,
    a_end: TunnelEnd,
    c_end: TunnelEnd,
}

fn rig() -> Rig {
    let classes = PathClasses::of(&[PathClass::Control, PathClass::Msg]);
    let mut table = TunnelTable::new(&VolunteerRelayConfig::CONSERVATIVE, NOW);
    let (_, a_end, c_end) = table.open(1, 3, classes, NOW).unwrap();
    let mut plane = ForwardingPlane::new(table);
    let (a, c) = (Link::default(), Link::default());
    plane.add_leg(1, a.clone());
    plane.add_leg(3, c.clone());
    Rig {
        plane,
        a,
        c,
        a_end,
        c_end,
    }
}

fn frame(tid: u32, payload: &[u8]) -> BytesMut {
    let mut out = Vec::new();
    encode_tunnel(tid, payload, &mut out);
    BytesMut::from(&out[..])
}

#[test]
fn a_frame_crosses_with_the_other_legs_tunnel_id_and_its_payload_untouched() {
    let mut r = rig();
    let out = r
        .plane
        .on_frame(1, frame(r.a_end.tid, b"sealed by A for C"), NOW);
    assert_eq!(out, PlaneOutcome::Forwarded);
    let sent = r.c.sent.borrow();
    assert_eq!(
        classify(&sent[0]),
        Framed::Tunnel {
            tid: r.c_end.tid,
            payload: b"sealed by A for C",
            vpn: false
        }
    );
    drop(sent);
    assert_eq!(
        r.plane.on_frame(3, frame(r.c_end.tid, b"back"), NOW),
        PlaneOutcome::Forwarded
    );
    assert_eq!(
        classify(&r.a.sent.borrow()[0]),
        Framed::Tunnel {
            tid: r.a_end.tid,
            payload: b"back",
            vpn: false
        }
    );
}

#[test]
fn frames_with_no_tunnel_or_no_link_go_nowhere() {
    let mut r = rig();
    assert_eq!(
        r.plane.on_frame(1, frame(999, b"x"), NOW),
        PlaneOutcome::Unknown
    );
    assert_eq!(
        r.plane.on_frame(2, frame(r.a_end.tid, b"x"), NOW),
        PlaneOutcome::Unknown,
        "a tunnel id from the wrong peer"
    );
    assert_eq!(
        r.plane
            .on_frame(1, BytesMut::from(&[CHANNEL_UDP, 1][..]), NOW),
        PlaneOutcome::NotTunnel
    );
    r.plane.remove_leg(3);
    assert_eq!(
        r.plane.on_frame(1, frame(r.a_end.tid, b"x"), NOW),
        PlaneOutcome::NoLeg
    );
    assert!(r.c.sent.borrow().is_empty());
}

#[test]
fn a_link_over_half_full_sheds_forwarded_frames_without_charging_them() {
    let mut r = rig();
    r.c.held.set(2049);
    assert_eq!(
        r.plane.on_frame(1, frame(r.a_end.tid, &[0; 1000]), NOW),
        PlaneOutcome::Shed
    );
    r.c.held.set(2048);
    assert_eq!(
        r.plane.on_frame(1, frame(r.a_end.tid, &[0; 1000]), NOW),
        PlaneOutcome::Forwarded
    );
    let closed = r.plane.table_mut().stop(NOW);
    assert_eq!(
        closed[0].bytes_a_to_c, 1005,
        "only the forwarded frame was counted"
    );
}

#[test]
fn the_caps_hold_on_the_plane() {
    let mut r = rig(); // 2 Mbit/s a tunnel = 250 000 B/s
    let big = vec![0u8; 249_995];
    assert_eq!(
        r.plane.on_frame(1, frame(r.a_end.tid, &big), NOW),
        PlaneOutcome::Forwarded
    );
    assert_eq!(
        r.plane.on_frame(1, frame(r.a_end.tid, b"x"), NOW),
        PlaneOutcome::OverCap
    );
}

#[test]
fn a_refused_send_is_reported() {
    let mut r = rig();
    r.c.refuse.set(true);
    assert_eq!(
        r.plane.on_frame(1, frame(r.a_end.tid, b"x"), NOW),
        PlaneOutcome::Refused
    );
}
