//! The per-peer limits in the tunnel table: no one peer holds more tunnels, or more of the
//! volunteer's bandwidth, than the volunteer gives any single peer.

use std::time::Duration;

use super::*;
use crate::proto::{PathClass, PathClasses};

const MS: fn(u64) -> Duration = Duration::from_millis;

fn classes() -> PathClasses {
    PathClasses::of(&[PathClass::Control, PathClass::Msg])
}

fn limits(
    total_kbps: u32,
    peer_kbps: u32,
    total_tunnels: u16,
    peer_tunnels: u16,
) -> VolunteerLimits {
    VolunteerLimits {
        network: NetworkLimits {
            bandwidth_kbps: ResourceLimit {
                total: total_kbps,
                per_peer: peer_kbps,
            },
            tunnels: ResourceLimit {
                total: total_tunnels,
                per_peer: peer_tunnels,
            },
        },
    }
}

pub(super) fn config(limits: VolunteerLimits) -> VolunteerRelayConfig {
    let idle = Duration::from_secs(60);
    VolunteerRelayConfig::new(limits, classes(), RelayScope::SameWorkspace, idle, 4).unwrap()
}

fn table(l: VolunteerLimits) -> TunnelTable {
    TunnelTable::new(&config(l), MS(0))
}

#[test]
fn a_peer_at_its_tunnel_limit_opens_no_more_at_either_end() {
    let mut t = table(limits(5_000, 2_000, 4, 2));
    t.open(1, 10, classes(), MS(0)).unwrap();
    t.open(11, 1, classes(), MS(0)).unwrap();
    assert_eq!(
        t.open(1, 12, classes(), MS(0)),
        Err(TunnelOpenError::AtPeerTunnelCap)
    );
    assert_eq!(
        t.open(13, 1, classes(), MS(0)),
        Err(TunnelOpenError::AtPeerTunnelCap)
    );
    assert!(
        t.open(20, 21, classes(), MS(0)).is_ok(),
        "other peers still have room"
    );
}

#[test]
fn closing_a_tunnel_gives_its_peers_their_room_back() {
    let mut t = table(limits(5_000, 2_000, 4, 1));
    let (id, _, _) = t.open(1, 10, classes(), MS(0)).unwrap();
    assert_eq!(
        t.open(1, 11, classes(), MS(0)),
        Err(TunnelOpenError::AtPeerTunnelCap)
    );
    t.close(id, TunnelCloseReason::Idle, MS(1)).unwrap();
    assert!(t.open(1, 11, classes(), MS(1)).is_ok());
}

/// 8 kbit/s is 1000 bytes a second.
#[test]
fn one_tunnel_is_held_to_the_per_peer_bandwidth_though_the_total_has_room() {
    let mut t = table(limits(5_000, 8, 4, 4));
    let (_, a, c) = t.open(1, 3, classes(), MS(0)).unwrap();
    assert_eq!(t.forward(a, 600, MS(0)), Forward::To(c));
    assert_eq!(t.forward(a, 600, MS(0)), Forward::OverCap);
    assert_eq!(
        t.forward(c, 600, MS(0)),
        Forward::OverCap,
        "both directions count"
    );
}

#[test]
fn a_peer_s_tunnels_share_its_bandwidth() {
    let mut t = table(limits(5_000, 8, 4, 4));
    let (_, a1, c1) = t.open(1, 3, classes(), MS(0)).unwrap();
    let (_, a2, _) = t.open(1, 4, classes(), MS(0)).unwrap();
    assert_eq!(t.forward(a1, 600, MS(0)), Forward::To(c1));
    assert_eq!(
        t.forward(a2, 600, MS(0)),
        Forward::OverCap,
        "peer 1 has used its share"
    );
}

#[test]
fn a_datagram_counts_against_both_peers_it_serves() {
    let mut t = table(limits(5_000, 8, 4, 4));
    let (_, a, _) = t.open(1, 3, classes(), MS(0)).unwrap();
    let (_, b, _) = t.open(2, 3, classes(), MS(0)).unwrap();
    assert!(matches!(t.forward(a, 600, MS(0)), Forward::To(_)));
    assert_eq!(
        t.forward(b, 600, MS(0)),
        Forward::OverCap,
        "peer 3 has used its share"
    );
}

#[test]
fn a_dropped_datagram_charges_no_one() {
    let mut t = table(limits(5_000, 8, 4, 4));
    let (_, a, c) = t.open(1, 3, classes(), MS(0)).unwrap();
    assert_eq!(t.forward(a, 1_200, MS(0)), Forward::OverCap);
    assert_eq!(
        t.forward(a, 900, MS(0)),
        Forward::To(c),
        "the refused datagram took nothing"
    );
}

#[test]
fn a_peer_s_share_refills_with_time() {
    let mut t = table(limits(5_000, 8, 4, 4));
    let (_, a, c) = t.open(1, 3, classes(), MS(0)).unwrap();
    assert_eq!(t.forward(a, 1_000, MS(0)), Forward::To(c));
    assert_eq!(t.forward(a, 500, MS(0)), Forward::OverCap);
    assert_eq!(t.forward(a, 500, MS(500)), Forward::To(c));
}

#[test]
fn lowering_tunnels_per_peer_closes_that_peer_s_newest_and_no_one_else_s() {
    let mut t = table(limits(5_000, 2_000, 6, 3));
    let first = t.open(1, 10, classes(), MS(0)).unwrap().0;
    let other = t.open(20, 21, classes(), MS(0)).unwrap().0;
    let second = t.open(1, 11, classes(), MS(0)).unwrap().0;
    let third = t.open(12, 1, classes(), MS(0)).unwrap().0;
    let closed = t.apply(&config(limits(5_000, 2_000, 6, 1)), MS(1));
    assert_eq!(
        closed.iter().map(|c| c.id).collect::<Vec<_>>(),
        vec![third, second]
    );
    assert!(closed
        .iter()
        .all(|c| c.reason == TunnelCloseReason::CapLowered));
    let open: Vec<_> = t.ends().into_iter().map(|(id, _, _)| id).collect();
    assert_eq!(open, vec![first, other]);
}

#[test]
fn lowering_bandwidth_per_peer_takes_effect_at_once() {
    let mut t = table(limits(5_000, 2_000, 4, 4));
    let (_, a, c) = t.open(1, 3, classes(), MS(0)).unwrap();
    assert!(t.apply(&config(limits(5_000, 8, 4, 4)), MS(1)).is_empty());
    assert_eq!(t.forward(a, 600, MS(1)), Forward::To(c));
    assert_eq!(t.forward(a, 600, MS(1)), Forward::OverCap);
}
