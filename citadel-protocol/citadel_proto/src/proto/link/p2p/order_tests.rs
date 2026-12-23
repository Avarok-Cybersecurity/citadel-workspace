use super::*;
use citadel_link::TimedStage;
use std::time::Duration;

fn plan(stages: &[PathStage]) -> PathPlan {
    PathPlan {
        stages: stages
            .iter()
            .map(|stage| TimedStage {
                stage: *stage,
                timeout: Duration::from_secs(1),
            })
            .collect(),
        turn_configured: true,
        direct_impossible: false,
    }
}

fn stages(plan: &PathPlan) -> Vec<PathStage> {
    plan.stages.iter().map(|s| s.stage).collect()
}

const OWNER: StageOrders = StageOrders {
    reliable: StageOrder::DirectFirst,
    unreliable: StageOrder::RelayFirst,
};

#[test]
fn media_attempts_run_turn_first_and_messaging_attempts_direct_first() {
    use PathStage::*;
    let stamped = plan(&[Direct, Turn, Relay]);
    assert_eq!(
        stages(&for_attempt(&stamped, Some(OWNER), true)),
        [Turn, Direct, Relay]
    );
    assert_eq!(
        stages(&for_attempt(&stamped, Some(OWNER), false)),
        [Direct, Turn, Relay]
    );
    // An operator plan that puts TURN first still runs messaging Direct first once agreed.
    let turn_first = plan(&[Turn, Direct, Relay]);
    assert_eq!(
        stages(&for_attempt(&turn_first, Some(OWNER), false)),
        [Direct, Turn, Relay]
    );
}

#[test]
fn without_an_agreed_order_every_attempt_keeps_the_plan() {
    use PathStage::*;
    for stamped in [plan(&[Direct, Turn, Relay]), plan(&[Turn, Direct, Relay])] {
        for media in [true, false] {
            assert_eq!(for_attempt(&stamped, None, media), stamped);
        }
    }
}

#[test]
fn ordering_neither_adds_nor_drops_a_stage() {
    use PathStage::*;
    for stamped in [plan(&[Direct, Relay]), plan(&[Turn, Relay]), plan(&[Relay])] {
        for order in [StageOrder::DirectFirst, StageOrder::RelayFirst] {
            assert_eq!(ordered(&stamped, order), stamped);
        }
    }
}

mod volunteer {
    use super::*;
    use crate::proto::peer::p2p_plan::execution_plan;
    use crate::proto::peer::p2p_volunteer_slot::{RouteWant, VolunteerSlot};
    use citadel_types::proto::{EffectivePlan, PathClass, PathClasses, PathKind, PlannedPath};

    fn stamped(peer_relay: bool) -> EffectivePlan {
        let planned = |kind, secs| PlannedPath {
            kind,
            attempt_timeout: Duration::from_secs(secs),
            classes: PathClasses::ALL,
        };
        let mut paths = vec![planned(PathKind::Direct, 5)];
        if peer_relay {
            paths.push(planned(PathKind::PeerRelay, 8));
        }
        paths.push(planned(PathKind::ServerRelay, 30));
        EffectivePlan {
            paths,
            forwarder: None,
        }
    }

    /// The core's plan for a pair stamped with (or without) PeerRelay, at (or below) the gate.
    fn core_plan(peer_relay: bool, takes_part: bool) -> PathPlan {
        let s = stamped(peer_relay);
        link_plan(
            &execution_plan(Some(&s), false, None).with_peer_relay(Some(&s), takes_part),
            false,
        )
    }

    #[test]
    fn a_pair_that_may_use_a_volunteer_tries_it_just_before_the_relay() {
        use PathStage::*;
        assert_eq!(stages(&core_plan(true, true)), [Direct, PeerRelay, Relay]);
        let ordered = ordered(&core_plan(true, true), StageOrder::RelayFirst);
        assert_eq!(
            stages(&ordered),
            [Direct, PeerRelay, Relay],
            "still last before the relay"
        );
    }

    /// Byte-identical upgrades for everyone else: a pair below the gate plans as if no server
    /// permitted volunteers, and an end holding no route (it never opted in, so it never holds
    /// one) runs every attempt without the stage, whatever its selection or pins want.
    #[test]
    fn everyone_else_runs_exactly_the_attempt_they_ran_before() {
        let before = core_plan(false, true);
        assert_eq!(core_plan(true, false), before, "below the gate");
        let slot = VolunteerSlot::default();
        slot.want(true);
        assert!(!slot.takes_stage(), "nothing held");
        assert_eq!(
            volunteer_stage(core_plan(true, true), slot.takes_stage()),
            before
        );
    }

    #[test]
    fn the_stage_runs_only_while_both_ends_want_a_route_this_end_holds() {
        let slot = VolunteerSlot::default();
        let classes = PathClasses::of(&[PathClass::Control, PathClass::Msg]);
        let _ = slot.held(2, classes);
        assert!(!slot.takes_stage(), "held but not wanted");
        slot.want(true);
        assert!(!slot.takes_stage(), "the peer has not agreed");
        slot.peer_told(RouteWant {
            forwarder: 2,
            wanted: true,
        });
        assert!(slot.takes_stage());
        let kept = volunteer_stage(core_plan(true, true), slot.takes_stage());
        assert!(stages(&kept).contains(&PathStage::PeerRelay));
        slot.cleared();
        assert!(!slot.takes_stage(), "taken or closed");
    }

    /// The gate where attempts begin: a pair's first attempt meets no one (its meeting was the
    /// key exchange), so its plan is decided by this end's slot alone.
    #[citadel_io::tokio::test]
    async fn the_rendezvous_keeps_the_stage_only_for_a_wanted_held_route() {
        let (app, _peer) = netbeam::sync::test_utils::create_streams_with_addrs().await;
        let cell = P2pPathCell::server_relayed();
        let plan = core_plan(true, true);
        let first = rendezvous(&app, &cell, &plan, true).await.ok().unwrap();
        assert_eq!(first, core_plan(false, true), "not wanted, not held");
        cell.volunteer_slot().want(true);
        let _ = cell
            .volunteer_slot()
            .held(2, PathClasses::of(&[PathClass::Msg]));
        let first = rendezvous(&app, &cell, &plan, true).await.ok().unwrap();
        assert_eq!(first, core_plan(false, true), "the peer has not agreed");
        let agreed = RouteWant {
            forwarder: 2,
            wanted: true,
        };
        cell.volunteer_slot().peer_told(agreed);
        let first = rendezvous(&app, &cell, &plan, true).await.ok().unwrap();
        assert_eq!(first, plan);
    }
}
