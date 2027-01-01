use super::*;

const FIRST: Duration = Duration::from_secs(30);
const STANDS_IN: Relayed = Relayed {
    in_call: true,
    stands_in: true,
    direct_first: true,
    carries_vpn: false,
    relay_full: false,
};

/// The seconds at which a try is due, looking once a second up to `until`.
fn tries(back: &mut ReturnToDirect, from: u64, until: u64, route: Relayed) -> Vec<u64> {
    (from..until)
        .filter(|s| back.is_due(Duration::from_secs(*s), route))
        .collect()
}

#[test]
fn a_direct_route_is_tried_again_ever_less_often() {
    let mut back = ReturnToDirect::new(FIRST);
    assert_eq!(
        tries(&mut back, 0, 1000, STANDS_IN),
        [30, 90, 210, 450, 750]
    );
}

#[test]
fn a_route_lost_again_after_the_pair_went_back_waits_longer() {
    let mut back = ReturnToDirect::new(FIRST);
    assert_eq!(tries(&mut back, 0, 31, STANDS_IN), [30]);
    let direct = Relayed {
        stands_in: false,
        ..STANDS_IN
    };
    assert!(tries(&mut back, 31, 40, direct).is_empty());
    assert_eq!(tries(&mut back, 40, 101, STANDS_IN), [100]);
}

#[test]
fn a_new_call_waits_as_the_first_did() {
    let mut back = ReturnToDirect::new(FIRST);
    assert_eq!(tries(&mut back, 0, 91, STANDS_IN), [30, 90]);
    let no_call = Relayed {
        in_call: false,
        ..STANDS_IN
    };
    assert!(tries(&mut back, 91, 500, no_call).is_empty());
    assert_eq!(tries(&mut back, 500, 531, STANDS_IN), [530]);
}

#[test]
fn a_relayed_route_a_call_chose_is_kept() {
    for route in [
        Relayed {
            stands_in: false,
            ..STANDS_IN
        },
        Relayed {
            direct_first: false,
            ..STANDS_IN
        },
    ] {
        let mut back = ReturnToDirect::new(FIRST);
        assert!(tries(&mut back, 0, 1000, route).is_empty());
    }
}

#[test]
fn a_vpn_keeps_its_relay_in_and_out_of_a_call_until_the_relay_is_full() {
    let looks = |route: Relayed| {
        let mut back = Back::new(FIRST);
        (0..1000)
            .filter(|s| back.is_due(Duration::from_secs(*s), route))
            .collect::<Vec<_>>()
    };
    // The control: a call alone is timed as before.
    assert_eq!(looks(STANDS_IN), [30, 90, 210, 450, 750]);
    for in_call in [false, true] {
        let vpn = Relayed {
            in_call,
            carries_vpn: true,
            ..STANDS_IN
        };
        assert!(looks(vpn).is_empty(), "in a call: {in_call}");
        let full = Relayed {
            relay_full: true,
            ..vpn
        };
        assert_eq!(looks(full), [0, 30, 90, 210, 450, 750]);
    }
}
