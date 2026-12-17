//! One number per hop for shortest-path search (DESIGN.md §2.5), the single definition of it:
//! `rtt + 2·jitter + 500·(−ln(1 − loss)) + cost`, in milliseconds-equivalent. Every term adds
//! along a path, so a path's rank is the sum of its hops'. Pure.

use super::PathMeasurement;

/// Who pays for a hop's traffic: the cost term's base.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum HopCost {
    Free,
    /// Our own relays.
    Operated,
    /// A third party's metered relay.
    ThirdPartyMetered,
    /// The workspace server's relay.
    ServerMetered,
}

impl HopCost {
    /// The cost term before the policy's weight.
    pub const fn penalty(self) -> u32 {
        match self {
            HopCost::Free => 0,
            HopCost::Operated => 10,
            HopCost::ThirdPartyMetered => 20,
            HopCost::ServerMetered => 40,
        }
    }
}

/// How much one unit of `−ln(1 − loss)` weighs, in milliseconds-equivalent.
pub const LOSS_WEIGHT_MS: f64 = 500.0;

/// The hop's rank, lower better: `None` when nothing is known of its round trip, or when it
/// loses everything. `policy_cost_weight` scales the cost term (`PathRule.cost_weight`).
pub fn hop_rank(m: &PathMeasurement, cost: HopCost, policy_cost_weight: u32) -> Option<u32> {
    let rtt = m.rtt?.as_secs_f64() * 1_000.0;
    let jitter = m.jitter.map_or(0.0, |j| j.as_secs_f64() * 1_000.0);
    let loss = m.loss_pct.map_or(0.0, |p| (p / 100.0).clamp(0.0, 1.0));
    if loss >= 1.0 {
        return None;
    }
    let loss_term = LOSS_WEIGHT_MS * -(1.0 - loss).ln();
    let cost_term = f64::from(cost.penalty()) * f64::from(policy_cost_weight);
    let rank = (rtt + 2.0 * jitter + loss_term + cost_term).round();
    Some(if rank >= f64::from(u32::MAX) {
        u32::MAX
    } else {
        rank as u32
    })
}

#[cfg(test)]
mod tests {
    use super::{hop_rank, HopCost};
    use crate::proto::PathMeasurement;
    use std::time::Duration;

    fn measured(rtt: u64, jitter: u64, loss: Option<f64>) -> PathMeasurement {
        PathMeasurement {
            rtt: Some(Duration::from_millis(rtt)),
            jitter: Some(Duration::from_millis(jitter)),
            loss_pct: loss,
            ..PathMeasurement::NONE
        }
    }

    #[test]
    fn the_rank_adds_round_trip_jitter_loss_and_cost() {
        // 30 + 2*5 + 500*-ln(0.99) (= 5.03) + 10*1 = 55.
        let m = measured(30, 5, Some(1.0));
        assert_eq!(hop_rank(&m, HopCost::Operated, 1), Some(55));
        assert_eq!(hop_rank(&m, HopCost::Free, 1), Some(45));
        assert_eq!(hop_rank(&m, HopCost::ServerMetered, 2), Some(125));
    }

    #[test]
    fn loss_dominates_as_it_approaches_everything() {
        let lossy = hop_rank(&measured(10, 0, Some(50.0)), HopCost::Free, 1).unwrap();
        let slow = hop_rank(&measured(300, 0, None), HopCost::Free, 1).unwrap();
        assert!(lossy > slow, "{lossy} vs {slow}");
        assert_eq!(
            hop_rank(&measured(10, 0, Some(100.0)), HopCost::Free, 1),
            None
        );
    }

    #[test]
    fn an_unmeasured_hop_has_no_rank() {
        assert_eq!(hop_rank(&PathMeasurement::NONE, HopCost::Free, 1), None);
    }

    /// Ranks add along a path: two hops' sum is the rank of one hop with their summed figures
    /// (for the additive terms; loss composes as independent events).
    #[test]
    fn ranks_are_additive_along_a_path() {
        let a = hop_rank(&measured(20, 2, Some(1.0)), HopCost::Operated, 1).unwrap();
        let b = hop_rank(&measured(30, 3, Some(1.0)), HopCost::Free, 1).unwrap();
        let joint_loss = 100.0 * (1.0 - 0.99 * 0.99);
        let ab = hop_rank(&measured(50, 5, Some(joint_loss)), HopCost::Operated, 1).unwrap();
        assert!(
            a + b >= ab.saturating_sub(1) && a + b <= ab + 1,
            "{a}+{b} vs {ab}"
        );
    }
}
