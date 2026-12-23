//! A volunteer that stops tells both ends of each tunnel it closed, so their routes end at once
//! rather than when the silence is noticed.

use super::node_fixtures::*;
use super::*;

/// The tunnel `world` opened, with each end holding its own end of it.
fn held() -> (World, TunnelEnd, TunnelEnd) {
    let mut w = world();
    w.attempt();
    let a_end = TunnelEnd {
        peer: B,
        tid: w.ready[0].tid,
    };
    let c_end = TunnelEnd {
        peer: B,
        tid: w.accepted[0].tid,
    };
    assert!(w
        .nodes
        .get_mut(&A)
        .unwrap()
        .plane_mut()
        .table_mut()
        .reserve(a_end));
    assert!(w
        .nodes
        .get_mut(&C)
        .unwrap()
        .plane_mut()
        .table_mut()
        .reserve(c_end));
    (w, a_end, c_end)
}

fn stop_b(w: &mut World) -> NodeStep {
    let dir = w.dirs[&B].clone();
    let b = w.nodes.get_mut(&B).unwrap();
    b.set_settings(&dir, settings(false), MS(10))
}

#[test]
fn a_volunteer_that_stops_tells_both_ends_and_each_end_hears_its_end_ended() {
    let (mut w, a_end, c_end) = held();
    let step = stop_b(&mut w);
    assert!(matches!(
        step.events.as_slice(),
        [VolunteerEvent::TunnelClosed(ClosedTunnel {
            reason: TunnelCloseReason::VolunteerStopped,
            ..
        })]
    ));
    let mut told: Vec<u64> = step.out.iter().map(|o| o.to).collect();
    told.sort_unstable();
    assert_eq!(told, vec![A, C]);
    w.run(B, step);
    assert_eq!(w.ended, vec![(A, a_end), (C, c_end)]);
}

#[test]
fn a_close_for_an_end_this_node_does_not_hold_ends_nothing() {
    let (mut w, a_end, _) = held();
    let dir = w.dirs[&A].clone();
    let a = w.nodes.get_mut(&A).unwrap();
    let stranger = a.on_message(
        &dir,
        C,
        VolunteerControl::TunnelClose { tid: a_end.tid },
        0,
        MS(9),
    );
    let unknown = a.on_message(
        &dir,
        B,
        VolunteerControl::TunnelClose {
            tid: a_end.tid.wrapping_add(1),
        },
        0,
        MS(9),
    );
    assert!(stranger.ended.is_empty() && unknown.ended.is_empty());
}

#[test]
fn a_volunteer_with_no_tunnels_tells_nobody() {
    let mut w = world();
    let step = stop_b(&mut w);
    assert!(step.out.is_empty() && step.events.is_empty());
}
