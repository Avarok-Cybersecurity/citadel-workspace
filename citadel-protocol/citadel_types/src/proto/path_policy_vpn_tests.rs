use super::*;
use std::time::Duration;

fn policy(turn_enabled: bool, vpn_everywhere: bool, denied: PathClasses) -> PathPolicy {
    let base = match vpn_everywhere {
        true => PathClasses::ALL.union(PathClasses::of(&[PathClass::Vpn])),
        false => PathClasses::ALL,
    };
    let rules = PathKind::ALL
        .into_iter()
        .map(|kind| PathRule {
            kind,
            enabled: kind != PathKind::Turn || turn_enabled,
            attempt_timeout: Duration::from_secs(5),
            cost_weight: 1,
            classes: base,
        })
        .collect();
    PathPolicy::new(rules, denied).unwrap()
}

fn carrying(p: &PathPolicy) -> Vec<PathKind> {
    PathKind::ALL
        .into_iter()
        .filter(|kind| p.rule(*kind).classes.contains(PathClass::Vpn))
        .collect()
}

use PathKind::{Direct, PeerRelay, ServerRelay, Turn};

#[test]
fn direct_and_volunteer_paths_carry_vpn_whatever_was_configured() {
    for configured in [false, true] {
        let base = policy(true, configured, PathClasses::NONE);
        for hosted in [false, true] {
            let placed = base.with_vpn_classes(hosted, false, true);
            assert_eq!(
                carrying(&placed),
                vec![Direct, PeerRelay],
                "hosted {hosted}, configured {configured}"
            );
        }
    }
}

#[test]
fn self_hosted_the_switch_puts_vpn_on_the_workspaces_relays_and_takes_it_away() {
    let base = policy(true, false, PathClasses::NONE);
    let on = base.with_vpn_classes(false, true, true);
    assert_eq!(carrying(&on), vec![Direct, PeerRelay, Turn, ServerRelay]);
    let off = on.with_vpn_classes(false, false, true);
    assert_eq!(carrying(&off), vec![Direct, PeerRelay]);
    let everywhere = policy(true, true, PathClasses::NONE).with_vpn_classes(false, false, true);
    assert_eq!(
        carrying(&everywhere),
        vec![Direct, PeerRelay],
        "off overrides the operator"
    );
}

/// Hosted (owner's decision): the admin's switch puts VPN on TURN, where the agent's route gate
/// keeps it to relays that rank as ours; the server relay, the host's, never carries it.
#[test]
fn hosted_the_switch_opens_turn_and_never_the_server_relay() {
    for configured in [false, true] {
        let base = policy(true, configured, PathClasses::NONE);
        let on = base.with_vpn_classes(true, true, true);
        assert_eq!(carrying(&on), vec![Direct, PeerRelay, Turn]);
        assert!(!on.carries_vpn(on.rule(ServerRelay), true, true, true));
        let off = base.with_vpn_classes(true, false, true);
        assert_eq!(carrying(&off), vec![Direct, PeerRelay]);
    }
}

#[test]
fn nothing_opens_a_disabled_path_or_a_denied_class() {
    let no_turn = policy(false, false, PathClasses::NONE).with_vpn_classes(false, true, true);
    assert_eq!(carrying(&no_turn), vec![Direct, PeerRelay, ServerRelay]);
    let denied = policy(true, false, PathClasses::of(&[PathClass::Vpn]));
    let still = denied.with_vpn_classes(false, true, true);
    assert_eq!(still, denied);
    assert!(carrying(&still).is_empty());
}

/// A server built without VPN puts the class on no path at all, direct and volunteer paths
/// included, whatever was configured or saved (09; item 8b).
#[test]
fn a_build_without_vpn_places_it_on_no_path() {
    let configured = policy(true, true, PathClasses::NONE);
    for (hosted, switch) in [(false, false), (false, true), (true, true)] {
        let placed = configured.with_vpn_classes(hosted, switch, false);
        assert!(
            carrying(&placed).is_empty(),
            "hosted {hosted}, switch {switch}"
        );
        for kind in PathKind::ALL {
            assert!(!configured.carries_vpn(configured.rule(kind), hosted, switch, false));
        }
    }
}
