//! The version gate around [`VolunteerNode`]: nothing from, and nothing to, a peer below it.

use super::node_fixtures::*;
use super::*;
use crate::proto::{PathClass, PathClasses};

#[test]
fn nothing_from_a_peer_below_the_gate_is_acted_on() {
    let mut w = world();
    w.dirs.get_mut(&B).unwrap().old.insert(A);
    w.attempt();
    assert!(w.ready.is_empty() && w.accepted.is_empty() && w.failed.is_empty());
    assert!(w.events.is_empty(), "B saw nothing, not even a refusal");
}

#[test]
fn nothing_is_sent_to_a_peer_below_the_gate() {
    let mut w = world();
    w.attempt();
    let tid_a = w.ready[0].tid;
    w.dirs.get_mut(&B).unwrap().old.insert(C);
    let dir = w.dirs[&B].clone();
    let step = w.nodes.get_mut(&B).unwrap().on_message(
        &dir,
        A,
        VolunteerControl::TunnelClose { tid: tid_a },
        0,
        MS(9),
    );
    assert!(
        step.out.is_empty(),
        "C is below the gate now: {:?}",
        step.out
    );
    assert!(matches!(
        step.events.as_slice(),
        [VolunteerEvent::TunnelClosed(_)]
    ));
    assert_eq!(
        w.nodes.get_mut(&B).unwrap().advert_for(&dir, C, MS(9)),
        None
    );
    assert!(w
        .nodes
        .get_mut(&B)
        .unwrap()
        .advert_for(&dir, A, MS(9))
        .is_some());
}

#[test]
fn no_attempt_starts_towards_a_peer_below_the_gate() {
    let mut w = world();
    for old in [B, C] {
        let mut dir = Dir::all_direct();
        dir.old.insert(old);
        let classes = PathClasses::of(&[PathClass::Control, PathClass::Msg]);
        let a = w.nodes.get_mut(&A).unwrap();
        let got = a.attempt(&dir, wish(classes, [1; 32]), MS(0));
        assert_eq!(
            got,
            Err(AttemptRefusal::BelowVersion),
            "{old} below the gate"
        );
    }
}

#[test]
fn a_volunteer_refuses_a_target_below_the_gate() {
    let mut w = world();
    w.dirs.get_mut(&B).unwrap().old.insert(C);
    w.attempt();
    assert_eq!(refusal_at_b(&w), VolunteerRefusal::BelowVersion);
}
