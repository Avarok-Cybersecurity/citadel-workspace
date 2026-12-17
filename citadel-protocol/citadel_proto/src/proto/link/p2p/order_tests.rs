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
