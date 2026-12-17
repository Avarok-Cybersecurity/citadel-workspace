use super::{PathRanking, PathRankingError, RankedPath, RankedPath::*, TrafficClass};
use crate::proto::{PathClass, PathKind};

#[test]
fn reliable_traffic_prefers_direct_and_unreliable_prefers_our_relay() {
    let r = PathRanking::default();
    assert_eq!(
        r.order(TrafficClass::Reliable),
        &[Direct, Volunteer, OwnedRelay, CloudflareTurn, ServerRelay]
    );
    assert_eq!(
        r.order(TrafficClass::Unreliable),
        &[OwnedRelay, Direct, Volunteer, CloudflareTurn, ServerRelay]
    );
    assert_eq!(r, PathRanking::OWNER_DEFAULT);
}

#[test]
fn a_ranking_built_from_the_default_order_equals_it() {
    let d = PathRanking::OWNER_DEFAULT;
    let built = PathRanking::new(
        d.order(TrafficClass::Reliable),
        d.order(TrafficClass::Unreliable),
    );
    assert_eq!(built, Ok(d));
}

#[test]
fn a_class_named_twice_is_refused() {
    let all = PathRanking::OWNER_DEFAULT;
    let twice = [Direct, Direct, OwnedRelay, CloudflareTurn, ServerRelay];
    assert_eq!(
        PathRanking::new(all.order(TrafficClass::Reliable), &twice),
        Err(PathRankingError::Duplicate(
            TrafficClass::Unreliable,
            Direct
        ))
    );
    // Six entries with every class present is still a duplicate, not a longer ranking.
    let six = [
        Direct,
        Volunteer,
        OwnedRelay,
        CloudflareTurn,
        ServerRelay,
        Volunteer,
    ];
    assert_eq!(
        PathRanking::new(&six, all.order(TrafficClass::Unreliable)),
        Err(PathRankingError::Duplicate(
            TrafficClass::Reliable,
            Volunteer
        ))
    );
}

#[test]
fn a_class_left_out_is_refused() {
    let all = PathRanking::OWNER_DEFAULT;
    let short = [Direct, OwnedRelay, CloudflareTurn, ServerRelay];
    assert_eq!(
        PathRanking::new(&short, all.order(TrafficClass::Unreliable)),
        Err(PathRankingError::Missing(TrafficClass::Reliable, Volunteer))
    );
    assert_eq!(
        PathRanking::new(&[], &[]),
        Err(PathRankingError::Missing(TrafficClass::Reliable, Direct))
    );
}

#[test]
fn our_relay_is_raced_first_unless_both_classes_put_cloudflare_above_it() {
    assert!(PathRanking::OWNER_DEFAULT.prefers_owned_relay());
    let cf_first = [CloudflareTurn, OwnedRelay, Direct, Volunteer, ServerRelay];
    let mixed = PathRanking::new(
        &cf_first,
        PathRanking::OWNER_DEFAULT.order(TrafficClass::Unreliable),
    );
    assert!(mixed.unwrap().prefers_owned_relay());
    let neither = PathRanking::new(&cf_first, &cf_first).unwrap();
    assert!(!neither.prefers_owned_relay());
}

#[test]
fn ranked_paths_are_policy_path_kinds_and_traffic_follows_policy_classes() {
    let kinds: Vec<PathKind> = RankedPath::ALL.iter().map(|p| p.kind()).collect();
    assert_eq!(
        kinds,
        [
            PathKind::Direct,
            PathKind::PeerRelay,
            PathKind::Turn,
            PathKind::Turn,
            PathKind::ServerRelay
        ]
    );
    for kind in PathKind::ALL {
        assert!(kinds.contains(&kind), "{kind:?} has no ranked path");
    }
    let traffic: Vec<TrafficClass> = PathClass::ALL
        .iter()
        .map(|c| TrafficClass::of(*c))
        .collect();
    use TrafficClass::{Reliable, Unreliable};
    assert_eq!(traffic, [Reliable, Reliable, Reliable, Unreliable]);
}
