//! The round trip an answered probe measures is kept, smoothed, instead of discarded.

use super::super::types::{Input, NetworkChange, ProbeOutcome};
use super::tests::{core, secs, tick, TEST_POLICY};
use std::time::Duration;

fn answered(core: &mut super::Core, at: u64, rtt_ms: u64) {
    let _ = core.step(Input::ServerProbe {
        now: secs(at),
        outcome: ProbeOutcome::Ok {
            rtt: Duration::from_millis(rtt_ms),
        },
    });
}

/// Control: put `ProbeOutcome::Ok { .. }` back in `probed` and every assertion fails.
#[test]
fn answered_probes_are_smoothed_into_the_server_round_trip() {
    let mut core = core(TEST_POLICY);
    assert_eq!(core.server_rtt(), None);
    tick(&mut core, 15);
    answered(&mut core, 16, 40);
    assert_eq!(core.server_rtt(), Some(Duration::from_millis(40)));
    tick(&mut core, 46);
    answered(&mut core, 47, 200);
    assert_eq!(core.server_rtt(), Some(Duration::from_millis(60)));
}

#[test]
fn a_network_change_starts_the_round_trip_again() {
    let mut core = core(TEST_POLICY);
    tick(&mut core, 15);
    answered(&mut core, 16, 40);
    let _ = core.step(Input::NetworkChanged {
        change: NetworkChange::Lost,
        now: secs(20),
    });
    assert_eq!(core.server_rtt(), None);
}
