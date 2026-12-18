use std::cmp::Ordering;
use std::time::Duration;

use super::{rank, Candidate, MeasuredQuality};
use crate::proto::{PathRanking, PathSwitchConfig, RankedPath, RankedPath::*, TrafficClass};

const SUSTAINED: Duration = Duration::from_secs(10);

fn unmeasured(class: RankedPath) -> Candidate {
    Candidate {
        class,
        quality: MeasuredQuality::UNMEASURED,
    }
}

fn measured(class: RankedPath, rtt_ms: u64, held: Duration) -> Candidate {
    Candidate {
        class,
        quality: MeasuredQuality {
            rtt: Some(Duration::from_millis(rtt_ms)),
            held_for: held,
            ..MeasuredQuality::UNMEASURED
        },
    }
}

fn cmp(a: &Candidate, b: &Candidate, traffic: TrafficClass) -> Ordering {
    rank(
        a,
        b,
        traffic,
        &PathRanking::OWNER_DEFAULT,
        &PathSwitchConfig::OWNER_DEFAULT,
    )
}

/// Sorting every class, unmeasured, gives back the static order of each traffic class.
#[test]
fn unmeasured_paths_sort_into_each_classes_order() {
    for traffic in [TrafficClass::Reliable, TrafficClass::Unreliable] {
        let mut paths: Vec<Candidate> = RankedPath::ALL
            .iter()
            .rev()
            .map(|c| unmeasured(*c))
            .collect();
        paths.sort_by(|a, b| cmp(a, b, traffic));
        let sorted: Vec<RankedPath> = paths.iter().map(|c| c.class).collect();
        assert_eq!(
            sorted,
            PathRanking::OWNER_DEFAULT.order(traffic).to_vec(),
            "{traffic:?}"
        );
    }
}

#[test]
fn equal_quality_follows_the_class_order_which_differs_by_traffic() {
    let volunteer = measured(Volunteer, 40, SUSTAINED);
    let ours = measured(OwnedRelay, 40, SUSTAINED);
    assert_eq!(
        cmp(&volunteer, &ours, TrafficClass::Reliable),
        Ordering::Less
    );
    assert_eq!(
        cmp(&volunteer, &ours, TrafficClass::Unreliable),
        Ordering::Greater
    );
}

/// 100 ms against 70 ms: 30 ms and 30 %, over both margins, held for the full 10 s.
#[test]
fn a_lower_ranked_path_wins_once_better_beyond_every_margin() {
    let direct = measured(Direct, 100, SUSTAINED);
    let ours = measured(OwnedRelay, 70, SUSTAINED);
    assert_eq!(cmp(&ours, &direct, TrafficClass::Reliable), Ordering::Less);
    assert_eq!(
        cmp(&direct, &ours, TrafficClass::Reliable),
        Ordering::Greater
    );
    // Media ranks Direct first too, so a faster Direct simply leads.
    let fast_direct = measured(Direct, 70, SUSTAINED);
    let slow_ours = measured(OwnedRelay, 100, SUSTAINED);
    assert_eq!(
        cmp(&fast_direct, &slow_ours, TrafficClass::Unreliable),
        Ordering::Less
    );
}

/// 200 ms against 180 ms: 20 ms clears 15 ms but is 10 %, short of 20 %.
#[test]
fn a_saving_under_the_ratio_does_not_override() {
    let direct = measured(Direct, 200, SUSTAINED);
    let ours = measured(OwnedRelay, 180, SUSTAINED);
    assert_eq!(cmp(&direct, &ours, TrafficClass::Reliable), Ordering::Less);
}

/// 40 ms against 30 ms: 25 % clears the ratio, but 10 ms is short of 15 ms.
#[test]
fn a_saving_under_the_minimum_does_not_override() {
    let direct = measured(Direct, 40, SUSTAINED);
    let ours = measured(OwnedRelay, 30, SUSTAINED);
    assert_eq!(cmp(&direct, &ours, TrafficClass::Reliable), Ordering::Less);
}

#[test]
fn a_saving_not_yet_sustained_does_not_override() {
    let direct = measured(Direct, 100, SUSTAINED);
    let ours = measured(OwnedRelay, 70, SUSTAINED - Duration::from_millis(1));
    assert_eq!(cmp(&direct, &ours, TrafficClass::Reliable), Ordering::Less);
}

#[test]
fn an_unmeasured_path_cannot_be_overridden_or_override() {
    let direct = unmeasured(Direct);
    let ours = measured(OwnedRelay, 1, SUSTAINED);
    assert_eq!(cmp(&direct, &ours, TrafficClass::Reliable), Ordering::Less);
    let fast_volunteer = measured(Volunteer, 1, SUSTAINED);
    assert_eq!(
        cmp(
            &fast_volunteer,
            &unmeasured(OwnedRelay),
            TrafficClass::Unreliable
        ),
        Ordering::Greater
    );
}

/// The margins come from the config given, not from constants: zero margins let any sustained
/// saving win, and a 50 % ratio refuses the 30 % one above.
#[test]
fn the_margins_are_the_configured_ones() {
    let direct = measured(Direct, 100, SUSTAINED);
    let ours = measured(OwnedRelay, 99, Duration::ZERO);
    let loose = PathSwitchConfig {
        improvement_ratio: 0.0,
        min_improvement: Duration::ZERO,
        sustain: Duration::ZERO,
        ..PathSwitchConfig::OWNER_DEFAULT
    };
    let r = &PathRanking::OWNER_DEFAULT;
    assert_eq!(
        rank(&direct, &ours, TrafficClass::Reliable, r, &loose),
        Ordering::Greater
    );
    let strict = PathSwitchConfig {
        improvement_ratio: 0.5,
        ..PathSwitchConfig::OWNER_DEFAULT
    };
    let ours = measured(OwnedRelay, 70, SUSTAINED);
    assert_eq!(
        rank(&direct, &ours, TrafficClass::Reliable, r, &strict),
        Ordering::Less
    );
}

#[test]
fn two_paths_of_one_class_are_equal() {
    let a = measured(Volunteer, 10, SUSTAINED);
    let b = measured(Volunteer, 90, SUSTAINED);
    assert_eq!(cmp(&a, &b, TrafficClass::Reliable), Ordering::Equal);
}

/// Owner rule 2026-12-18: for media the workspace server is the last resort. Even far faster,
/// held long past the sustain window, it never ranks above our relay or Cloudflare's.
#[test]
fn a_faster_workspace_server_never_outranks_a_relay_for_media() {
    let server = measured(ServerRelay, 20, SUSTAINED);
    for relay in [OwnedRelay, CloudflareTurn] {
        let slow = measured(relay, 180, SUSTAINED);
        assert_eq!(
            cmp(&slow, &server, TrafficClass::Unreliable),
            Ordering::Less,
            "{relay:?}"
        );
        assert_eq!(
            cmp(&server, &slow, TrafficClass::Unreliable),
            Ordering::Greater,
            "{relay:?}"
        );
    }
}

/// Messaging keeps its measured promotion: a far faster server relay still wins there.
#[test]
fn messaging_still_lets_a_faster_server_relay_win() {
    let server = measured(ServerRelay, 20, SUSTAINED);
    let slow = measured(OwnedRelay, 180, SUSTAINED);
    assert_eq!(cmp(&server, &slow, TrafficClass::Reliable), Ordering::Less);
}
