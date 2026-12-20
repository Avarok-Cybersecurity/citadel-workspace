//! The node's own path policy in the wire's words, and a route's floor breaches against it.
//! Both are read from the policy the SDK's selection follows (`P2pPathCell::path_policy`), so
//! the page orders rows and marks breaches exactly as the selector decides.

use super::map;
use citadel_internal_service_types::{
    ClassBreaches, ClassPolicyReport, FloorBreachReport, FloorReport, PathPolicyReport,
};
use citadel_sdk::prelude::{PathMeasurement, PathRanking, PathSwitchConfig, TrafficClass};
use std::time::Duration;

const CLASSES: [TrafficClass; 2] = [TrafficClass::Reliable, TrafficClass::Unreliable];

/// The policy a session's selection follows.
pub(crate) type Policy = (PathRanking, PathSwitchConfig);

fn ms(d: Duration) -> u32 {
    u32::try_from(d.as_millis()).unwrap_or(u32::MAX)
}

pub(crate) fn report((ranking, cfg): &Policy) -> PathPolicyReport {
    let class = |traffic| {
        let floor = cfg.floors.of(traffic);
        ClassPolicyReport {
            traffic_class: map::traffic_report(traffic),
            order: ranking
                .order(traffic)
                .iter()
                .copied()
                .map(map::category)
                .collect(),
            floor: FloorReport {
                max_rtt_ms: ms(floor.max_rtt),
                max_loss_pct: floor.max_loss_pct as f32,
                max_jitter_ms: ms(floor.max_jitter),
            },
        }
    };
    PathPolicyReport {
        classes: CLASSES.into_iter().map(class).collect(),
        opportunistic_upgrade: cfg.opportunistic_upgrade,
    }
}

/// `measurement`'s breaches of each class's floor.
pub(crate) fn breaches(measurement: &PathMeasurement, (_, cfg): &Policy) -> Vec<ClassBreaches> {
    let quality = measurement.quality(Duration::ZERO);
    CLASSES
        .into_iter()
        .map(|traffic| {
            let b = cfg.floors.of(traffic).breaches(&quality);
            ClassBreaches {
                traffic_class: map::traffic_report(traffic),
                breaches: FloorBreachReport {
                    rtt: b.rtt,
                    loss: b.loss,
                    jitter: b.jitter,
                },
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_internal_service_types::{PathCategory, TrafficClassReport};

    fn owner() -> Policy {
        (PathRanking::OWNER_DEFAULT, PathSwitchConfig::OWNER_DEFAULT)
    }

    #[test]
    fn each_class_is_reported_in_the_node_s_own_order_and_floor() {
        let r = report(&owner());
        let media = r
            .classes
            .iter()
            .find(|c| c.traffic_class == TrafficClassReport::Unreliable)
            .unwrap();
        assert_eq!(media.order.len(), 5);
        // Owner rule 2026-12-18: direct, our relays, Cloudflare, ..., the workspace server last.
        assert_eq!(
            (
                media.order[0],
                media.order[1],
                media.order[2],
                media.order[4]
            ),
            (
                PathCategory::Direct,
                PathCategory::OwnedRelay,
                PathCategory::CloudflareTurn,
                PathCategory::ServerRelay
            ),
        );
        let messaging = &r.classes[0];
        assert_eq!(
            (messaging.traffic_class, messaging.order[0]),
            (TrafficClassReport::Reliable, PathCategory::Direct)
        );
        assert_eq!(
            (media.floor.max_rtt_ms, media.floor.max_jitter_ms),
            (300, 30)
        );
        assert!(!r.opportunistic_upgrade);
        // Control: a node configured otherwise is reported otherwise, not as the defaults.
        let mut order = *PathRanking::OWNER_DEFAULT.order(TrafficClass::Unreliable);
        order.reverse();
        let ranking = PathRanking::new(
            PathRanking::OWNER_DEFAULT.order(TrafficClass::Reliable),
            &order,
        )
        .unwrap();
        let mut cfg = PathSwitchConfig::OWNER_DEFAULT;
        cfg.opportunistic_upgrade = true;
        cfg.floors.unreliable.max_rtt = Duration::from_millis(123);
        let r = report(&(ranking, cfg));
        let media = r
            .classes
            .iter()
            .find(|c| c.traffic_class == TrafficClassReport::Unreliable)
            .unwrap();
        assert_eq!(media.order[0], map::category(order[0]));
        assert_eq!(media.floor.max_rtt_ms, 123);
        assert!(r.opportunistic_upgrade);
    }

    #[test]
    fn a_route_breaches_the_media_floor_before_the_messaging_one() {
        let m = PathMeasurement {
            rtt: Some(Duration::from_millis(350)),
            ..PathMeasurement::NONE
        };
        let b = breaches(&m, &owner());
        let of = |class| {
            b.iter()
                .find(|c| c.traffic_class == class)
                .unwrap()
                .breaches
        };
        assert_eq!(
            of(TrafficClassReport::Unreliable),
            FloorBreachReport {
                rtt: true,
                loss: false,
                jitter: false
            }
        );
        assert_eq!(
            of(TrafficClassReport::Reliable),
            FloorBreachReport::default()
        );
        // Control: an unmeasured route breaches nothing.
        assert!(breaches(&PathMeasurement::NONE, &owner())
            .iter()
            .all(|c| c.breaches == FloorBreachReport::default()));
    }
}
