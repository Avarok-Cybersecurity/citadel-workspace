//! The held route through a volunteer in selection, off the server relay: offered only for classes
//! the plan permits on it, and taken automatically only past the owner's
//! measured-optimal rule, with the server relay a rival like any path in use.

use std::time::Duration;

use citadel_types::proto::volunteer::TunnelRoute;
use citadel_types::proto::RankedPath::{Direct, ServerRelay, Volunteer};
use citadel_types::proto::{
    PathClass, PathClasses, PathHealth, PathMeasurement, PathRanking, PathSelector,
    PathSwitchConfig, PathView, RankedPath, TrafficClass,
};

use super::{agreed_move, established_volunteer, selectable_volunteer, with_volunteer};
use crate::proto::peer::p2p_path::{P2pPath, P2pPathStatus};
use crate::proto::peer::p2p_select_driver::{move_for, Move};

fn measured(rtt_ms: u64, loss: f64) -> PathMeasurement {
    PathMeasurement {
        rtt: Some(Duration::from_millis(rtt_ms)),
        jitter: None,
        loss_pct: Some(loss),
        throughput_kbps: None,
        samples: 30,
        age: Some(Duration::ZERO),
        measured_for: Duration::from_secs(60),
    }
}

fn msg() -> PathClasses {
    PathClasses::of(&[PathClass::Control, PathClass::Msg])
}

fn route(measurement: PathMeasurement) -> TunnelRoute {
    TunnelRoute {
        granted: msg(),
        measurement,
        closing: false,
    }
}

fn relay(measurement: PathMeasurement) -> PathView {
    PathView {
        path: ServerRelay,
        health: PathHealth::Working,
        measurement,
    }
}

fn offered(current: RankedPath, plan: PathClasses, traffic: TrafficClass) -> Vec<RankedPath> {
    let r = route(measured(20, 0.0));
    let views = with_volunteer(Vec::new(), current, Some(&r), plan, traffic, true);
    views.iter().map(|v| v.path).collect()
}

#[test]
fn the_route_is_offered_off_the_server_relay_for_a_class_the_plan_permits() {
    assert_eq!(
        offered(ServerRelay, msg(), TrafficClass::Reliable),
        [Volunteer]
    );
    assert!(
        offered(ServerRelay, msg(), TrafficClass::Unreliable).is_empty(),
        "no media granted"
    );
    assert!(offered(ServerRelay, PathClasses::NONE, TrafficClass::Reliable).is_empty());
    assert!(
        offered(Direct, msg(), TrafficClass::Reliable).is_empty(),
        "never from Direct"
    );
}

/// Opportunistic upgrades on: a healthy path in use is left only for one measurably better.
fn upgrading() -> PathSwitchConfig {
    PathSwitchConfig {
        opportunistic_upgrade: true,
        ..PathSwitchConfig::OWNER_DEFAULT
    }
}

/// What selection wants after the server relay, measured as `current`, has been in use past
/// `cfg`'s rest, with only the route through a volunteer to go to; `pin`: pinned to it.
fn wanted_with(
    cfg: &PathSwitchConfig,
    current: PathMeasurement,
    volunteer: PathMeasurement,
    pin: bool,
) -> Option<RankedPath> {
    let mut selector = PathSelector::new(TrafficClass::Reliable);
    if pin {
        selector.pin(Volunteer);
    }
    let r = route(volunteer);
    let others = with_volunteer(
        Vec::new(),
        ServerRelay,
        Some(&r),
        msg(),
        TrafficClass::Reliable,
        false,
    );
    let ranking = PathRanking::OWNER_DEFAULT;
    let _ = selector.step(Duration::ZERO, &relay(current), &others, &ranking, cfg);
    let later = cfg.min_stay + Duration::from_secs(1);
    selector
        .step(later, &relay(current), &others, &ranking, cfg)
        .move_to
}

fn wanted(current: PathMeasurement, volunteer: PathMeasurement, pin: bool) -> Option<RankedPath> {
    wanted_with(&upgrading(), current, volunteer, pin)
}

#[test]
fn the_owner_s_defaults_never_leave_a_healthy_relay_for_a_volunteer_unasked() {
    let cfg = PathSwitchConfig::OWNER_DEFAULT;
    let taken = wanted_with(&cfg, measured(200, 1.0), measured(40, 0.0), false);
    assert_ne!(taken, Some(Volunteer));
}

#[test]
fn an_unmeasured_server_relay_keeps_even_a_fast_volunteer_out() {
    let fast = measured(10, 0.0);
    assert_ne!(wanted(PathMeasurement::NONE, fast, false), Some(Volunteer));
}

#[test]
fn a_volunteer_measurably_better_than_the_server_relay_is_taken() {
    let relay = measured(200, 1.0);
    assert_eq!(wanted(relay, measured(40, 0.0), false), Some(Volunteer));
    assert_ne!(
        wanted(relay, measured(195, 0.0), false),
        Some(Volunteer),
        "inside the margin"
    );
    assert_ne!(
        wanted(relay, measured(40, 2.0), false),
        Some(Volunteer),
        "loses more"
    );
}

#[test]
fn a_pin_takes_the_route_and_the_upgrade_carries_it() {
    assert_eq!(
        wanted(PathMeasurement::NONE, PathMeasurement::NONE, true),
        Some(Volunteer)
    );
    let on_relay = P2pPathStatus {
        path: P2pPath::ServerRelay,
        relayed_both: false,
        upgrading: false,
        closed: false,
    };
    assert_eq!(move_for(on_relay, Volunteer, false), Some(Move::Upgrade));
}

fn working(measurement: PathMeasurement) -> PathView {
    PathView {
        path: Volunteer,
        health: PathHealth::Working,
        measurement,
    }
}

#[test]
fn off_the_relay_a_volunteer_beating_its_lower_bound_is_an_established_upgrade() {
    let cfg = PathSwitchConfig::OWNER_DEFAULT;
    let srtt = Some(Duration::from_millis(200));
    let good = working(measured(40, 0.0));
    let on = |path| PathView {
        path,
        ..relay(measured(200, 1.0))
    };
    assert!(established_volunteer(
        &on(ServerRelay),
        None,
        Some(&good),
        srtt,
        &cfg
    ));
    assert!(
        !established_volunteer(&on(Direct), None, Some(&good), srtt, &cfg),
        "never off Direct"
    );
    let pinned = Some(ServerRelay);
    assert!(
        !established_volunteer(&on(ServerRelay), pinned, Some(&good), srtt, &cfg),
        "a pin rules"
    );
    let draining = PathView {
        health: PathHealth::Draining(citadel_types::proto::DrainReason::VolunteerWithdrawing),
        ..good
    };
    assert!(!established_volunteer(
        &on(ServerRelay),
        None,
        Some(&draining),
        srtt,
        &cfg
    ));
    assert!(!established_volunteer(
        &on(ServerRelay),
        None,
        None,
        srtt,
        &cfg
    ));
}

#[test]
fn a_move_onto_the_volunteer_waits_for_both_ends_and_others_do_not() {
    assert_eq!(agreed_move(Some(Volunteer), false), None, "keeps its path");
    assert_eq!(agreed_move(Some(Volunteer), true), Some(Volunteer));
    assert_eq!(agreed_move(Some(Direct), false), Some(Direct));
}

/// While VPN is wanted and carried, a held route that would not carry it is left out of
/// selection; otherwise it is selectable as ever. Control: drop `|| held_carries_vpn` and the
/// relaying volunteer is left out too.
#[test]
fn a_route_that_refuses_vpn_is_never_chosen_while_vpn_is_wanted_and_carried() {
    let held = Some(route(measured(20, 0.0)));
    let pick = |wanted, carried, carries| selectable_volunteer(held, wanted, carried, carries);
    assert_eq!(pick(true, true, false), None);
    assert_eq!(pick(true, true, true), held);
    assert_eq!(pick(false, true, false), held);
    assert_eq!(pick(true, false, false), held);
}
