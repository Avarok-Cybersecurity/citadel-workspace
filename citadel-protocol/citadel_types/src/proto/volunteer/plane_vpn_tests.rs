//! The plane's one VPN rule (docs/plans/vpn/08-relay-and-paths.md §8.1): a frame on the VPN
//! channel is forwarded only while this node's VPN relay is on and within its VPN limits; every
//! other frame as before.

use std::cell::RefCell;
use std::rc::Rc;
use std::time::Duration;

use bytes::{Bytes, BytesMut};

use super::frame::{classify, encode_tunnel, encode_tunnel_on, Framed, CHANNEL_TUNNEL_VPN};
use super::*;
use crate::proto::volunteer::{Bound, ResourceLimit, VpnRelayLimits};
use crate::proto::vpn::{VpnDrop, VpnDrops};
use crate::proto::{PathClass, PathClasses};

const NOW: Duration = Duration::ZERO;

#[derive(Clone, Default)]
struct Link(Rc<RefCell<Vec<Bytes>>>);

impl Leg for Link {
    fn backlog(&self) -> (usize, usize) {
        (0, 4096)
    }
    fn send(&self, frame: Bytes) -> bool {
        self.0.borrow_mut().push(frame);
        true
    }
}

fn rig() -> (ForwardingPlane<Link>, Link, u32) {
    let classes = PathClasses::of(&[PathClass::Control, PathClass::Msg]);
    let mut table = TunnelTable::new(&VolunteerRelayConfig::CONSERVATIVE, NOW);
    let (_, a_end, _) = table.open(1, 3, classes, NOW).unwrap();
    let mut plane = ForwardingPlane::new(table);
    let c = Link::default();
    plane.add_leg(1, Link::default());
    plane.add_leg(3, c.clone());
    (plane, c, a_end.tid)
}

fn vpn_frame(tid: u32) -> BytesMut {
    let mut out = Vec::new();
    encode_tunnel_on(CHANNEL_TUNNEL_VPN, tid, b"vpn", &mut out);
    BytesMut::from(&out[..])
}

#[test]
fn vpn_frames_are_dropped_while_vpn_relay_is_off() {
    let (mut plane, c, tid) = rig();
    assert_eq!(
        plane.on_frame(1, vpn_frame(tid), NOW),
        PlaneOutcome::VpnDropped(VpnDrop::RelayOff)
    );
    assert!(c.0.borrow().is_empty());
    let mut ordinary = Vec::new();
    encode_tunnel(tid, b"msg", &mut ordinary);
    assert_eq!(
        plane.on_frame(1, BytesMut::from(&ordinary[..]), NOW),
        PlaneOutcome::Forwarded
    );
}

#[test]
fn vpn_frames_cross_on_their_own_channel_once_vpn_relay_is_on() {
    let (mut plane, c, tid) = rig();
    plane.set_vpn_relay(true, VpnRelayLimits::UNLIMITED, NOW);
    assert_eq!(
        plane.on_frame(1, vpn_frame(tid), NOW),
        PlaneOutcome::Forwarded
    );
    let sent = c.0.borrow()[0].clone();
    match classify(&sent) {
        Framed::Tunnel { vpn, payload, .. } => {
            assert!(vpn, "the rewritten frame keeps the VPN channel");
            assert_eq!(payload, b"vpn");
        }
        other => panic!("{other:?}"),
    }
}

#[test]
fn vpn_frames_over_the_vpn_limit_are_dropped_and_counted_and_others_still_cross() {
    let (mut plane, _c, tid) = rig();
    // 8 kbit/s = 1000 bytes a second, per peer and in all.
    let limits = VpnRelayLimits {
        bandwidth_kbps: ResourceLimit {
            total: Bound::AtMost(8),
            per_peer: Bound::AtMost(8),
        },
    };
    plane.set_vpn_relay(true, limits, NOW);
    let mut big = Vec::new();
    encode_tunnel_on(CHANNEL_TUNNEL_VPN, tid, &[0; 990], &mut big);
    let big = BytesMut::from(&big[..]);
    assert_eq!(plane.on_frame(1, big.clone(), NOW), PlaneOutcome::Forwarded);
    assert_eq!(
        plane.on_frame(1, big, NOW),
        PlaneOutcome::VpnDropped(VpnDrop::OverMember)
    );
    let mut ordinary = Vec::new();
    encode_tunnel(tid, b"msg", &mut ordinary);
    assert_eq!(
        plane.on_frame(1, BytesMut::from(&ordinary[..]), NOW),
        PlaneOutcome::Forwarded,
        "the VPN limit is the VPN class's alone"
    );
    let drops = VpnDrops {
        over_member: 1,
        ..VpnDrops::default()
    };
    assert_eq!(plane.vpn_drops(), drops);
}

fn ordinary_frame(tid: u32, len: usize) -> BytesMut {
    let mut out = Vec::new();
    encode_tunnel(tid, &vec![0; len], &mut out);
    BytesMut::from(&out[..])
}

fn big_vpn_frame(tid: u32, len: usize) -> BytesMut {
    let mut out = Vec::new();
    encode_tunnel_on(CHANNEL_TUNNEL_VPN, tid, &vec![0; len], &mut out);
    BytesMut::from(&out[..])
}

/// Frames of `frame` sent until the plane refuses one as over the ordinary cap; how many crossed.
fn until_over_cap(plane: &mut ForwardingPlane<Link>, frame: &BytesMut) -> usize {
    (0..100_000)
        .find(|_| plane.on_frame(1, frame.clone(), NOW) == PlaneOutcome::OverCap)
        .expect("the ordinary cap is finite")
}

#[test]
fn vpn_frames_cross_with_the_ordinary_limits_exhausted() {
    let (mut plane, _c, tid) = rig();
    plane.set_vpn_relay(true, VpnRelayLimits::UNLIMITED, NOW);
    assert!(until_over_cap(&mut plane, &ordinary_frame(tid, 1200)) > 0);
    assert_eq!(
        plane.on_frame(1, big_vpn_frame(tid, 1200), NOW),
        PlaneOutcome::Forwarded,
        "a VPN frame is charged to the VPN limits alone"
    );
}

#[test]
fn a_vpn_download_does_not_shed_the_tunnels_chat() {
    let (mut probe, _, probe_tid) = rig();
    let budget = until_over_cap(&mut probe, &ordinary_frame(probe_tid, 1200));
    let (mut plane, _c, tid) = rig();
    plane.set_vpn_relay(true, VpnRelayLimits::UNLIMITED, NOW);
    let vpn = big_vpn_frame(tid, 1200);
    for _ in 0..budget * 2 {
        assert_eq!(plane.on_frame(1, vpn.clone(), NOW), PlaneOutcome::Forwarded);
    }
    assert_eq!(
        plane.on_frame(1, ordinary_frame(tid, 1200), NOW),
        PlaneOutcome::Forwarded,
        "the chat's shares are untouched by VPN bytes"
    );
}
