use super::*;

const FIRST: Duration = Duration::from_secs(30);
const FULL: OnRelay = OnRelay {
    carries_vpn: true,
    full: true,
    direct_first: true,
};

/// The seconds at which a try is due, looking once a second up to `until`.
fn tries(off: &mut OffFullRelay, from: u64, until: u64, route: OnRelay) -> Vec<u64> {
    (from..until)
        .filter(|s| off.is_due(Duration::from_secs(*s), route))
        .collect()
}

#[test]
fn a_full_relay_is_left_at_once_and_then_tried_ever_less_often() {
    let mut off = OffFullRelay::new(FIRST);
    assert_eq!(tries(&mut off, 0, 500, FULL), [0, 30, 90, 210, 450]);
}

#[test]
fn a_relay_that_takes_more_is_kept_however_good_the_direct_line() {
    let mut off = OffFullRelay::new(FIRST);
    let takes = OnRelay {
        full: false,
        ..FULL
    };
    assert!(tries(&mut off, 0, 10_000, takes).is_empty());
}

#[test]
fn with_no_direct_line_to_try_or_no_vpn_a_full_relay_is_kept() {
    for route in [
        OnRelay {
            direct_first: false,
            ..FULL
        },
        OnRelay {
            carries_vpn: false,
            ..FULL
        },
    ] {
        let mut off = OffFullRelay::new(FIRST);
        assert!(tries(&mut off, 0, 1000, route).is_empty());
    }
}

#[test]
fn a_direct_line_lost_again_is_taken_later_until_the_vpn_is_off() {
    let mut off = OffFullRelay::new(FIRST);
    assert_eq!(tries(&mut off, 0, 31, FULL), [0, 30]);
    let direct = OnRelay {
        full: false,
        direct_first: false,
        ..FULL
    };
    assert!(tries(&mut off, 31, 60, direct).is_empty());
    assert_eq!(tries(&mut off, 60, 100, FULL), [90]);
    let no_vpn = OnRelay {
        carries_vpn: false,
        ..direct
    };
    assert!(tries(&mut off, 100, 110, no_vpn).is_empty());
    assert_eq!(tries(&mut off, 110, 111, FULL), [110]);
}
