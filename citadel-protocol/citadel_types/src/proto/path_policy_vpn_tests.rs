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
            let placed = base.with_vpn_classes(hosted, false);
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
    let on = base.with_vpn_classes(false, true);
    assert_eq!(carrying(&on), vec![Direct, PeerRelay, Turn, ServerRelay]);
    let off = on.with_vpn_classes(false, false);
    assert_eq!(carrying(&off), vec![Direct, PeerRelay]);
    let everywhere = policy(true, true, PathClasses::NONE).with_vpn_classes(false, false);
    assert_eq!(
        carrying(&everywhere),
        vec![Direct, PeerRelay],
        "off overrides the operator"
    );
}

#[test]
fn hosted_no_relay_ever_carries_vpn_whatever_is_saved_or_configured() {
    for configured in [false, true] {
        let placed = policy(true, configured, PathClasses::NONE).with_vpn_classes(true, true);
        assert_eq!(carrying(&placed), vec![Direct, PeerRelay]);
        for kind in WORKSPACE_RELAYS {
            assert!(!placed.carries_vpn(placed.rule(kind), true, true));
        }
    }
}

#[test]
fn nothing_opens_a_disabled_path_or_a_denied_class() {
    let no_turn = policy(false, false, PathClasses::NONE).with_vpn_classes(false, true);
    assert_eq!(carrying(&no_turn), vec![Direct, PeerRelay, ServerRelay]);
    let denied = policy(true, false, PathClasses::of(&[PathClass::Vpn]));
    let still = denied.with_vpn_classes(false, true);
    assert_eq!(still, denied);
    assert!(carrying(&still).is_empty());
}
