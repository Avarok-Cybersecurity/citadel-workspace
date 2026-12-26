//! Reliable traffic's default order: Direct (tier 1) > Volunteer (tier 2) > OwnedRelay (tier 3)
//! > CloudflareTurn > ServerRelay. Media's: Direct > OwnedRelay > CloudflareTurn > ... (path_ranking).
use std::time::Duration;

use super::*;
use crate::proto::RankedPath::*;

const LONG: Duration = Duration::from_secs(60);

fn q(rtt_ms: u64, held: Duration) -> MeasuredQuality {
    MeasuredQuality {
        rtt: Some(Duration::from_millis(rtt_ms)),
        held_for: held,
        ..MeasuredQuality::UNMEASURED
    }
}

fn path(class: RankedPath, quality: MeasuredQuality, health: PathHealth) -> PathState {
    PathState {
        path: Candidate { class, quality },
        health,
    }
}

fn working(class: RankedPath, rtt_ms: u64) -> PathState {
    path(class, q(rtt_ms, LONG), PathHealth::Working)
}

fn on(state: PathState) -> CurrentPath {
    CurrentPath {
        state,
        in_use_for: LONG,
    }
}

fn decide(current: &CurrentPath, others: &[PathState], cfg: &PathSwitchConfig) -> Decision {
    let r = &PathRanking::OWNER_DEFAULT;
    should_switch(current, others, TrafficClass::Reliable, r, cfg)
}

fn default_decide(current: &CurrentPath, others: &[PathState]) -> Decision {
    decide(current, others, &PathSwitchConfig::OWNER_DEFAULT)
}

fn switch(to: RankedPath, reason: SwitchReason) -> Decision {
    Decision::Switch { to, reason }
}

/// On tier 2 and working; tier 1 comes back, much faster. It works, so it stays.
#[test]
fn a_working_path_is_kept_when_a_higher_tier_comes_back() {
    let current = on(working(Volunteer, 80));
    assert_eq!(
        default_decide(&current, &[working(Direct, 20)]),
        Decision::Stay
    );
}

/// Tier 2 has sat above the 400 ms floor for the sustain window: leave it, for the best of the
/// rest, here tier 1 above it.
#[test]
fn a_path_below_its_floor_is_left_for_the_best_up_the_list() {
    let current = on(working(Volunteer, 500));
    let others = [working(OwnedRelay, 60), working(Direct, 40)];
    assert_eq!(
        default_decide(&current, &others),
        switch(Direct, SwitchReason::BelowFloor)
    );
}

/// The same, with tier 1 also below its floor (10 % loss): the best is tier 3, down the list.
#[test]
fn a_path_below_its_floor_is_left_for_the_best_down_the_list_when_above_is_worse() {
    let current = on(working(Volunteer, 500));
    let lossy = MeasuredQuality {
        loss_pct: Some(10.0),
        ..q(40, LONG)
    };
    let others = [
        path(Direct, lossy, PathHealth::Working),
        working(OwnedRelay, 60),
    ];
    assert_eq!(
        default_decide(&current, &others),
        switch(OwnedRelay, SwitchReason::BelowFloor)
    );
}

#[test]
fn a_dip_below_the_floor_shorter_than_the_sustain_window_is_ridden_out() {
    let current = on(path(
        Volunteer,
        q(500, Duration::from_secs(9)),
        PathHealth::Working,
    ));
    assert_eq!(
        default_decide(&current, &[working(Direct, 40)]),
        Decision::Stay
    );
}

/// Tier 2 fails: the best working path of the rest, wherever it sits. Tier 1 when it works...
#[test]
fn a_failed_path_is_left_for_the_best_of_the_rest_up_or_down() {
    let current = on(path(Volunteer, q(80, LONG), PathHealth::Failed));
    let up = [
        working(CloudflareTurn, 45),
        working(Direct, 50),
        working(OwnedRelay, 48),
    ];
    assert_eq!(
        default_decide(&current, &up),
        switch(Direct, SwitchReason::Failed)
    );
    // ...and tier 3 when tier 1 has failed too.
    let down = [
        path(Direct, q(20, LONG), PathHealth::Failed),
        working(CloudflareTurn, 30),
        working(OwnedRelay, 40),
    ];
    assert_eq!(
        default_decide(&current, &down),
        switch(OwnedRelay, SwitchReason::Failed)
    );
}

#[test]
fn a_drained_path_is_left_with_the_reason_it_was_demanded() {
    let draining = PathHealth::Draining(DrainReason::RelayShuttingDown);
    let current = on(path(OwnedRelay, q(40, LONG), draining));
    let others = [working(CloudflareTurn, 45), working(ServerRelay, 90)];
    let demanded = SwitchReason::Demanded(DrainReason::RelayShuttingDown);
    assert_eq!(
        default_decide(&current, &others),
        switch(CloudflareTurn, demanded)
    );
}

#[test]
fn with_nowhere_to_go_the_need_is_reported_not_hidden() {
    let current = on(path(Direct, q(40, LONG), PathHealth::Failed));
    let others = [
        path(OwnedRelay, q(40, LONG), PathHealth::Failed),
        working(Direct, 10),
    ];
    assert_eq!(
        default_decide(&current, &others),
        Decision::NoAlternative {
            reason: SwitchReason::Failed
        }
    );
}

fn opportunistic() -> PathSwitchConfig {
    PathSwitchConfig {
        opportunistic_upgrade: true,
        ..PathSwitchConfig::OWNER_DEFAULT
    }
}

/// 100 ms against 70 ms: 30 % and 30 ms, held 10 s, after the 30 s minimum stay.
#[test]
fn an_opportunistic_upgrade_is_taken_once_the_margins_are_met() {
    let current = on(working(Volunteer, 100));
    let others = [path(
        Direct,
        q(70, Duration::from_secs(10)),
        PathHealth::Working,
    )];
    assert_eq!(
        decide(&current, &others, &opportunistic()),
        switch(Direct, SwitchReason::Upgrade)
    );
}

#[test]
fn an_opportunistic_upgrade_waits_for_the_margins_and_the_minimum_stay() {
    let current = on(working(Volunteer, 100));
    // 10 % better: short of 20 %.
    assert_eq!(
        decide(&current, &[working(Direct, 90)], &opportunistic()),
        Decision::Stay
    );
    // Unmeasured: nothing to clear the margins with.
    let unknown = path(Direct, MeasuredQuality::UNMEASURED, PathHealth::Working);
    assert_eq!(
        decide(&current, &[unknown], &opportunistic()),
        Decision::Stay
    );
    let fresh = CurrentPath {
        in_use_for: Duration::from_secs(29),
        ..current
    };
    assert_eq!(
        decide(&fresh, &[working(Direct, 20)], &opportunistic()),
        Decision::Stay
    );
}

/// 40 ms of jitter is fine for messaging (200 ms floor) and past media's 30 ms floor.
#[test]
fn the_floor_is_the_traffic_class_s() {
    let jittery = MeasuredQuality {
        jitter: Some(Duration::from_millis(40)),
        ..q(60, LONG)
    };
    let current = on(path(Direct, jittery, PathHealth::Working));
    let others = [working(OwnedRelay, 50)];
    let (r, cfg) = (
        &PathRanking::OWNER_DEFAULT,
        &PathSwitchConfig::OWNER_DEFAULT,
    );
    assert_eq!(
        should_switch(&current, &others, TrafficClass::Reliable, r, cfg),
        Decision::Stay
    );
    assert_eq!(
        should_switch(&current, &others, TrafficClass::Unreliable, r, cfg),
        switch(OwnedRelay, SwitchReason::BelowFloor)
    );
}
