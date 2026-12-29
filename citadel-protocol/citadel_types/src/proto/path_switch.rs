//! When a connection may leave its working path for a better one (owner decision 7,
//! 2026-12-16). Governs P3's make-before-break switching (docs/plans/network-topology/DESIGN.md
//! §5.2); until P3 lands nothing switches paths on it, it is only carried and readable.

use std::time::Duration;

use super::QualityFloors;

/// When a connection leaves its path, and for what. "If it works, don't fix it": a working path
/// at or above its traffic class's floor ([`Self::floors`]) is kept even when a higher-ranked
/// path comes back, unless [`Self::opportunistic_upgrade`]. A switch is needed when the path
/// fails, is drained, or stays below its floor for [`Self::sustain`]; the replacement is the
/// best of every other path, up or down the ranking (`path_decision::should_switch`).
///
/// The margins ([`Self::improvement_ratio`] AND [`Self::min_improvement`], held for
/// [`Self::sustain`]) apply only when choosing among candidates for a needed switch, and to an
/// opportunistic upgrade, which also waits [`Self::min_stay`].
#[derive(Clone, Debug, PartialEq)]
pub struct PathSwitchConfig {
    /// The fraction of the current path's round trip a candidate must save (0.20 = 20 %).
    pub improvement_ratio: f64,
    /// The least absolute saving that counts, whatever the ratio.
    pub min_improvement: Duration,
    /// How long the candidate must stay that much better before the switch.
    pub sustain: Duration,
    /// How long a path is kept after a switch to it before another switch is considered.
    pub min_stay: Duration,
    /// After a call upgrades from a TURN relay to a direct path, keep the TURN allocation (sending
    /// nothing through it) until the call ends, so a lost direct path falls back at once (owner
    /// decision 3).
    pub relay_keepalive_until_call_end: bool,
    /// Whether a working path above its floor is left for one better by the margins. `false`
    /// (the owner's default) keeps it.
    pub opportunistic_upgrade: bool,
    /// How long a pinned path may fail before automatic selection takes over for the outage.
    pub pin_patience: Duration,
    /// The worst quality a path may show, per traffic class, before it must be left.
    pub floors: QualityFloors,
}

impl PathSwitchConfig {
    /// The owner's agreed thresholds: at least 20 % and 15 ms better for 10 s, 30 s minimum stay,
    /// the relay kept warm until the call ends, no opportunistic upgrades, 15 s before a failed
    /// pin is left, and the documented floors ([`QualityFloors::OWNER_DEFAULT`]).
    pub const OWNER_DEFAULT: Self = Self {
        improvement_ratio: 0.20,
        min_improvement: Duration::from_millis(15),
        sustain: Duration::from_secs(10),
        min_stay: Duration::from_secs(30),
        relay_keepalive_until_call_end: true,
        opportunistic_upgrade: false,
        pin_patience: Duration::from_secs(15),
        floors: QualityFloors::OWNER_DEFAULT,
    };
}

impl Default for PathSwitchConfig {
    /// [`Self::OWNER_DEFAULT`] (owner decision 7, 2026-12-16).
    fn default() -> Self {
        Self::OWNER_DEFAULT
    }
}

#[cfg(test)]
mod tests {
    use super::PathSwitchConfig;
    use crate::proto::QualityFloors;
    use std::time::Duration;

    #[test]
    fn the_defaults_are_the_owner_s_thresholds() {
        let config = PathSwitchConfig::default();
        assert_eq!(config.improvement_ratio, 0.20);
        assert_eq!(config.min_improvement, Duration::from_millis(15));
        assert_eq!(config.sustain, Duration::from_secs(10));
        assert_eq!(config.min_stay, Duration::from_secs(30));
        assert!(config.relay_keepalive_until_call_end);
        assert!(!config.opportunistic_upgrade);
        assert_eq!(config.pin_patience, Duration::from_secs(15));
        assert_eq!(config.floors, QualityFloors::OWNER_DEFAULT);
        assert_eq!(config, PathSwitchConfig::OWNER_DEFAULT);
    }
}
