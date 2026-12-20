use std::time::Duration;

use super::*;
use crate::proto::{PathClass, PathClasses};

const MS: fn(u64) -> Duration = Duration::from_millis;

fn classes() -> PathClasses {
    PathClasses::of(&[PathClass::Control, PathClass::Msg])
}

fn table() -> TunnelTable {
    TunnelTable::new(&VolunteerRelayConfig::CONSERVATIVE, MS(0))
}

#[test]
fn a_datagram_crosses_to_the_other_leg_both_ways() {
    let mut t = table();
    let (_, a, c) = t.open(1, 3, classes(), MS(0)).unwrap();
    assert_eq!((a.peer, c.peer), (1, 3));
    assert_eq!(t.forward(a, 100, MS(0)), Forward::To(c));
    assert_eq!(t.forward(c, 100, MS(0)), Forward::To(a));
    assert_eq!(
        t.forward(TunnelEnd { peer: 1, tid: 999 }, 100, MS(0)),
        Forward::Unknown
    );
    assert_eq!(
        t.forward(
            TunnelEnd {
                peer: 2,
                tid: a.tid
            },
            100,
            MS(0)
        ),
        Forward::Unknown,
        "a tunnel id is only valid on the peer it was framed for"
    );
}

#[test]
fn tunnel_ids_are_unique_on_each_peer() {
    let mut t = table();
    let (_, a1, _) = t.open(1, 3, classes(), MS(0)).unwrap();
    let (_, a2, _) = t.open(1, 4, classes(), MS(0)).unwrap();
    assert_ne!(a1, a2);
    assert_eq!(
        t.open(5, 5, classes(), MS(0)),
        Err(TunnelOpenError::SamePeer)
    );
}

#[test]
fn the_tunnel_cap_holds() {
    let mut t = table();
    for c in 0..4 {
        t.open(1, 10 + c, classes(), MS(0)).unwrap();
    }
    assert_eq!(
        t.open(1, 99, classes(), MS(0)),
        Err(TunnelOpenError::AtTunnelCap)
    );
}

#[test]
fn a_tunnel_is_capped_at_its_rate_and_a_drop_charges_nothing() {
    let mut t = table(); // 2 Mbit/s a tunnel = 250 000 B/s
    let (_, a, c) = t.open(1, 3, classes(), MS(0)).unwrap();
    assert_eq!(t.forward(a, 250_000, MS(0)), Forward::To(c));
    assert_eq!(t.forward(a, 1, MS(0)), Forward::OverCap);
    assert_eq!(
        t.forward(a, 25_000, MS(100)),
        Forward::To(c),
        "refilled 100 ms worth"
    );
}

#[test]
fn the_volunteers_total_caps_every_tunnel_together() {
    let mut t = table(); // 5 Mbit/s in all = 625 000 B/s; 250 000 B/s for any one peer
    let ends: Vec<_> = (0..3)
        .map(|c| t.open(20 + c, 10 + c, classes(), MS(0)).unwrap().1)
        .collect();
    assert!(matches!(t.forward(ends[0], 250_000, MS(0)), Forward::To(_)));
    assert!(matches!(t.forward(ends[1], 250_000, MS(0)), Forward::To(_)));
    assert_eq!(
        t.forward(ends[2], 200_000, MS(0)),
        Forward::OverCap,
        "the tunnel had room, the volunteer did not"
    );
    assert!(matches!(t.forward(ends[2], 125_000, MS(0)), Forward::To(_)));
}

#[test]
fn closing_reports_bytes_and_frees_both_ends() {
    let mut t = table();
    let (id, a, c) = t.open(1, 3, classes(), MS(0)).unwrap();
    t.forward(a, 10, MS(0));
    t.forward(c, 7, MS(0));
    let closed = t
        .close(id, TunnelCloseReason::EndpointClosed, MS(500))
        .unwrap();
    assert_eq!(
        (closed.bytes_a_to_c, closed.bytes_c_to_a, closed.duration),
        (10, 7, MS(500))
    );
    assert_eq!(closed.between, [1, 3]);
    assert_eq!(t.forward(a, 1, MS(500)), Forward::Unknown);
    assert_eq!(t.forward(c, 1, MS(500)), Forward::Unknown);
}

#[test]
fn idle_tunnels_are_reaped_and_busy_ones_kept() {
    let mut t = table();
    let (quiet, _, _) = t.open(1, 3, classes(), MS(0)).unwrap();
    let (_, busy, _) = t.open(1, 4, classes(), MS(0)).unwrap();
    t.forward(busy, 10, MS(50_000));
    let reaped = t.reap_idle(Duration::from_secs(60), MS(60_000));
    assert_eq!(
        reaped.iter().map(|c| (c.id, c.reason)).collect::<Vec<_>>(),
        vec![(quiet, TunnelCloseReason::Idle)]
    );
    assert_eq!(t.len(), 1);
}

#[test]
fn a_lost_leg_closes_its_tunnels_only() {
    let mut t = table();
    t.open(1, 3, classes(), MS(0)).unwrap();
    t.open(2, 3, classes(), MS(0)).unwrap();
    t.open(2, 4, classes(), MS(0)).unwrap();
    let closed = t.close_peer(3, MS(1));
    assert_eq!(closed.len(), 2);
    assert!(closed
        .iter()
        .all(|c| c.reason == TunnelCloseReason::LegLost));
    assert_eq!(t.len(), 1);
}

#[test]
fn lowering_the_cap_closes_the_newest_first() {
    let mut t = table();
    let ids: Vec<_> = (0..4)
        .map(|c| t.open(1, 10 + c, classes(), MS(0)).unwrap().0)
        .collect();
    let mut fewer = VolunteerLimits::DEFAULTS;
    fewer.network.tunnels = ResourceLimit {
        total: 2,
        per_peer: 2,
    };
    let lower = super::tunnel_table_peer_tests::config(fewer);
    let closed = t.apply(&lower, MS(1));
    assert_eq!(
        closed.iter().map(|c| c.id).collect::<Vec<_>>(),
        vec![ids[3], ids[2]]
    );
    assert!(closed
        .iter()
        .all(|c| c.reason == TunnelCloseReason::CapLowered));
    assert_eq!(
        t.open(1, 99, classes(), MS(1)),
        Err(TunnelOpenError::AtTunnelCap)
    );
}

#[test]
fn the_emergency_stop_closes_everything_and_refuses_new_tunnels() {
    let mut t = table();
    t.open(1, 3, classes(), MS(0)).unwrap();
    t.open(1, 4, classes(), MS(0)).unwrap();
    let closed = t.apply(&VolunteerRelayConfig::DISABLED, MS(1));
    assert_eq!(closed.len(), 2);
    assert!(closed
        .iter()
        .all(|c| c.reason == TunnelCloseReason::VolunteerStopped));
    assert!(t.is_empty());
    assert_eq!(
        t.open(1, 3, classes(), MS(1)),
        Err(TunnelOpenError::AtTunnelCap)
    );
    t.apply(&VolunteerRelayConfig::CONSERVATIVE, MS(2));
    assert!(
        t.open(1, 3, classes(), MS(2)).is_ok(),
        "volunteering again reopens the table"
    );
}
