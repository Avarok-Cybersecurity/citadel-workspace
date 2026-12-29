//! When this node's connections may switch to a better path: [`PathSwitchConfig::OWNER_DEFAULT`]
//! unless [`NodeBuilder::with_path_switch_config`] says otherwise (owner decision 7, 2026-12-16).
//! It governs P3's switching (docs/plans/network-topology/DESIGN.md §5.2); until then the node
//! only carries it. Beside it, which relay wins when several allocate:
//! [`TurnPreference::OWNER_DEFAULT`] unless [`NodeBuilder::with_turn_preference`] says otherwise;
//! and which kind of path each traffic class prefers: [`PathRanking::OWNER_DEFAULT`] unless
//! [`NodeBuilder::with_path_ranking`] says otherwise.

use super::NodeBuilder;
use crate::prelude::{PathRanking, PathSwitchConfig, PlatformOps, Ratchet, TurnPreference};

impl<R: Ratchet, T: PlatformOps> NodeBuilder<R, T> {
    /// The hysteresis a connection's path switch must clear (see [`PathSwitchConfig`]), in place
    /// of [`PathSwitchConfig::OWNER_DEFAULT`].
    pub fn with_path_switch_config(&mut self, config: PathSwitchConfig) -> &mut Self {
        self.path_switch = Some(config);
        self
    }

    /// How relays of different priority are chosen among (see [`TurnPreference`]), in place of
    /// [`TurnPreference::OWNER_DEFAULT`]. Whether our relays come first at all is the path
    /// ranking's ([`PathRanking::prefers_owned_relay`]).
    pub fn with_turn_preference(&mut self, preference: TurnPreference) -> &mut Self {
        self.turn_preference = Some(preference);
        self
    }

    /// Which kind of path each traffic class prefers (see [`PathRanking`], validated when built),
    /// in place of [`PathRanking::OWNER_DEFAULT`].
    pub fn with_path_ranking(&mut self, ranking: PathRanking) -> &mut Self {
        self.path_ranking = Some(ranking);
        self
    }
}

/// The path ranking the node is built with: the one given, or the owner's default.
pub(super) fn resolved_path_ranking(given: Option<PathRanking>) -> PathRanking {
    given.unwrap_or(PathRanking::OWNER_DEFAULT)
}

/// The relay preference the node is built with: the one given, or the owner's default.
pub(super) fn resolved_turn_preference(given: Option<TurnPreference>) -> TurnPreference {
    given.unwrap_or(TurnPreference::OWNER_DEFAULT)
}

/// The config the node is built with: the one given, or the owner's default.
pub(super) fn resolved_path_switch(given: Option<PathSwitchConfig>) -> PathSwitchConfig {
    given.unwrap_or(PathSwitchConfig::OWNER_DEFAULT)
}

#[cfg(test)]
mod tests {
    use super::{resolved_path_ranking, resolved_path_switch, resolved_turn_preference};
    use crate::builder::node_builder::DefaultNodeBuilder;
    use crate::prelude::{PathRanking, PathSwitchConfig, RankedPath, TrafficClass, TurnPreference};
    use std::time::Duration;

    fn custom() -> PathSwitchConfig {
        PathSwitchConfig {
            pin_patience: Duration::from_secs(9),
            improvement_ratio: 0.5,
            min_improvement: Duration::from_millis(40),
            sustain: Duration::from_secs(3),
            min_stay: Duration::from_secs(5),
            relay_keepalive_until_call_end: false,
            opportunistic_upgrade: true,
            floors: crate::prelude::QualityFloors::OWNER_DEFAULT,
        }
    }

    #[test]
    fn a_node_given_no_config_gets_the_owner_s_thresholds() {
        let builder = DefaultNodeBuilder::default();
        assert_eq!(builder.path_switch, None);
        assert_eq!(resolved_path_switch(None), PathSwitchConfig::default());
    }

    #[test]
    fn the_setter_replaces_the_default() {
        let mut builder = DefaultNodeBuilder::default();
        let _ = builder.with_path_switch_config(custom());
        assert_eq!(builder.path_switch, Some(custom()));
        assert_eq!(resolved_path_switch(builder.path_switch.take()), custom());
        assert_ne!(custom(), PathSwitchConfig::OWNER_DEFAULT);
    }

    #[test]
    fn the_relay_preference_has_a_default_and_can_be_replaced() {
        let mut builder = DefaultNodeBuilder::default();
        assert_eq!(resolved_turn_preference(None), TurnPreference::default());
        let plain = TurnPreference {
            slower_margin: Duration::from_millis(5),
            preferred_head_start: Duration::ZERO,
        };
        let _ = builder.with_turn_preference(plain.clone());
        assert_eq!(
            resolved_turn_preference(builder.turn_preference.take()),
            plain
        );
    }

    #[test]
    fn the_path_ranking_defaults_to_the_owner_s_and_can_be_replaced() {
        use RankedPath::*;
        let mut builder = DefaultNodeBuilder::default();
        assert_eq!(builder.path_ranking, None);
        assert_eq!(resolved_path_ranking(None), PathRanking::OWNER_DEFAULT);
        let cf_first = [CloudflareTurn, OwnedRelay, Direct, Volunteer, ServerRelay];
        let custom = PathRanking::new(&cf_first, &cf_first).expect("each class once");
        let _ = builder.with_path_ranking(custom.clone());
        let resolved = resolved_path_ranking(builder.path_ranking.take());
        assert_eq!(resolved.order(TrafficClass::Reliable), &cf_first);
        assert!(!resolved.prefers_owned_relay());
    }
}
