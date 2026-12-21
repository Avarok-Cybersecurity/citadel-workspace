//! When the warm standby is measured, and what its slot keeps.

use super::*;
use citadel_types::proto::{DrainReason, LinkSample};
use std::time::Duration;

fn need(standby: bool, call_held: bool, opportunistic: bool, switch_needed: bool) -> ProbeNeed {
    ProbeNeed {
        standby,
        call_held,
        opportunistic,
        switch_needed,
    }
}

/// Measured only when a decision can read the figure: a switch already needed, or an
/// opportunistic upgrade during a call. Never without a standby, never for nothing.
#[test]
fn the_standby_is_measured_only_while_a_decision_can_use_it() {
    for (case, wanted) in [
        (need(true, true, false, true), true),
        (need(true, false, false, true), true),
        (need(true, true, true, false), true),
        // The control cases: nothing reads the figure, so nothing measures.
        (need(true, true, false, false), false),
        (need(true, false, true, false), false),
        (need(true, false, false, false), false),
        (need(false, true, true, true), false),
    ] {
        assert_eq!(probe_wanted(case), wanted, "{case:?}");
    }
}

fn relay(name: &str) -> TurnRelayIdentity {
    TurnRelayIdentity::new(name, None).unwrap()
}

fn sample(at: Duration, rtt_ms: u64) -> LinkSample {
    LinkSample {
        at,
        rtt: Some(Duration::from_millis(rtt_ms)),
        sent_packets: 10,
        lost_packets: 0,
        sent_bytes: 1_000,
        received_bytes: 0,
        cwnd_bytes: None,
    }
}

#[test]
fn a_reading_counts_only_while_wanted_and_a_dropped_want_forgets_the_figure() {
    let slot = StandbySlot::default();
    let epoch = slot.kept(
        P2pRoute::Turn {
            relayed_both: false,
        },
        Some(relay("turn1")),
    );
    assert_eq!(slot.observe(epoch, |at| sample(at, 40)), Some(false));
    assert_eq!((slot.reads(), slot.measurement().samples), (0, 0));
    slot.set_wanted(true);
    assert!(slot.wanted());
    assert_eq!(slot.observe(epoch, |at| sample(at, 40)), Some(true));
    assert_eq!(slot.measurement().rtt, Some(Duration::from_millis(40)));
    slot.set_wanted(false);
    assert_eq!(slot.measurement(), PathMeasurement::NONE);
    slot.set_wanted(true);
    assert_eq!(
        slot.measurement().samples,
        0,
        "the old figure was forgotten"
    );
    // A reader of an earlier standby stops.
    slot.cleared();
    assert_eq!(slot.observe(epoch, |at| sample(at, 40)), None);
    assert_eq!(slot.leg(), None);
}

#[test]
fn only_a_standby_on_the_named_relay_is_drained() {
    let slot = StandbySlot::default();
    assert!(!slot.drain_if_on(&relay("turn1"), DrainReason::PolicyChange));
    slot.kept(
        P2pRoute::Turn {
            relayed_both: false,
        },
        Some(relay("turn1")),
    );
    assert!(!slot.drain_if_on(&relay("turn2"), DrainReason::PolicyChange));
    assert_eq!(slot.drained(), None);
    assert!(slot.drain_if_on(&relay("turn1"), DrainReason::PolicyChange));
    assert_eq!(slot.drained(), Some(DrainReason::PolicyChange));
    // A new standby starts undrained.
    slot.kept(P2pRoute::Direct, None);
    assert_eq!(slot.drained(), None);
    assert!(!slot.drain_if_on(&relay("turn1"), DrainReason::PolicyChange));
}
