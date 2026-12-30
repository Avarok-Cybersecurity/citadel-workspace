//! Media's path choice under the owner's rule (2026-12-18): direct, our VPS relays, Cloudflare,
//! and the workspace server only as the last resort, whatever its round trip.
use std::time::Duration;

use super::*;
use crate::proto::RankedPath::*;

const LONG: Duration = Duration::from_secs(60);

fn working(class: RankedPath, rtt_ms: u64) -> PathState {
    PathState {
        path: Candidate {
            class,
            quality: MeasuredQuality {
                rtt: Some(Duration::from_millis(rtt_ms)),
                held_for: LONG,
                ..MeasuredQuality::UNMEASURED
            },
        },
        health: PathHealth::Working,
    }
}

fn media(current: PathState, others: &[PathState], cfg: &PathSwitchConfig) -> Decision {
    let current = CurrentPath {
        state: current,
        in_use_for: LONG,
    };
    let r = &PathRanking::OWNER_DEFAULT;
    should_switch(&current, others, TrafficClass::Unreliable, r, cfg)
}

/// The direct path fails; the workspace server answers in 40 ms, our relay in 120 ms (within
/// media's floor). Media goes to our relay.
#[test]
fn a_failed_direct_call_moves_to_our_relay_not_a_faster_workspace_server() {
    let mut failed = working(Direct, 60);
    failed.health = PathHealth::Failed;
    let others = [working(ServerRelay, 40), working(OwnedRelay, 120)];
    assert_eq!(
        media(failed, &others, &PathSwitchConfig::OWNER_DEFAULT),
        Decision::Switch {
            to: OwnedRelay,
            reason: SwitchReason::Failed
        }
    );
}

/// Opportunistic upgrades never take media onto the workspace server, however much faster.
#[test]
fn media_is_never_upgraded_onto_the_workspace_server() {
    let cfg = PathSwitchConfig {
        opportunistic_upgrade: true,
        ..PathSwitchConfig::OWNER_DEFAULT
    };
    let decision = media(working(OwnedRelay, 250), &[working(ServerRelay, 30)], &cfg);
    assert_eq!(decision, Decision::Stay);
}

/// With no relay working, the workspace server is still there as the last resort.
#[test]
fn the_workspace_server_carries_media_when_nothing_else_works() {
    let mut failed = working(OwnedRelay, 120);
    failed.health = PathHealth::Failed;
    let decision = media(
        failed,
        &[working(ServerRelay, 40)],
        &PathSwitchConfig::OWNER_DEFAULT,
    );
    assert_eq!(
        decision,
        Decision::Switch {
            to: ServerRelay,
            reason: SwitchReason::Failed
        }
    );
}

fn losing(class: RankedPath, loss_pct: f64) -> PathState {
    let mut state = working(class, 20);
    state.path.quality.loss_pct = Some(loss_pct);
    state
}

/// A line that loses 5 % loses it to a relay too: only a path known to lose less is a reason to go.
#[test]
fn a_path_that_loses_a_little_is_left_only_for_one_measured_to_lose_less() {
    let cfg = &PathSwitchConfig::OWNER_DEFAULT;
    let to_the_relay = Decision::Switch {
        to: OwnedRelay,
        reason: SwitchReason::BelowFloor,
    };
    let unmeasured = [working(OwnedRelay, 20)];
    assert_eq!(media(losing(Direct, 5.0), &unmeasured, cfg), Decision::Stay);
    assert_eq!(
        media(losing(Direct, 5.0), &[losing(OwnedRelay, 4.0)], cfg),
        Decision::Stay
    );
    assert_eq!(
        media(losing(Direct, 5.0), &[losing(OwnedRelay, 0.5)], cfg),
        to_the_relay
    );
    // Controls: much loss, or a figure besides loss, and any other path is worth a try.
    assert_eq!(media(losing(Direct, 15.0), &unmeasured, cfg), to_the_relay);
    let mut slow = losing(Direct, 5.0);
    slow.path.quality.rtt = Some(Duration::from_millis(400));
    assert_eq!(media(slow, &unmeasured, cfg), to_the_relay);
}
