//! Which TURN relay wins when several allocate (owner addition, 2026-12-16): our own relays rank
//! above Cloudflare's unless they are not fast enough. A server's rank is its `priority` (lower is
//! preferred, as in DNS SRV), given by whoever lists it (deploy/turn/inventory.json for ours); this
//! is the rule that reads it.

use std::time::Duration;

/// How a node chooses among TURN servers of different priority.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TurnPreference {
    /// Rank servers by priority: the preferred ones are raced first and a lower-priority one wins
    /// only when they fail or are slower by more than [`Self::slower_margin`]. `false` is a plain
    /// race, the first allocation winning whatever its priority.
    pub prefer_owned: bool,
    /// How much slower a preferred relay's allocation may be than a lower-priority one's and
    /// still win.
    pub slower_margin: Duration,
    /// How long the preferred relays are raced alone before the lower-priority ones join (at once
    /// if every preferred one has failed).
    pub preferred_head_start: Duration,
}

impl TurnPreference {
    /// Our relays first, 25 ms of slack, a 500 ms head start (one stagger of the race).
    pub const OWNER_DEFAULT: Self = Self {
        prefer_owned: true,
        slower_margin: Duration::from_millis(25),
        preferred_head_start: Duration::from_millis(500),
    };
}

impl Default for TurnPreference {
    /// [`Self::OWNER_DEFAULT`] (owner addition, 2026-12-16).
    fn default() -> Self {
        Self::OWNER_DEFAULT
    }
}

#[cfg(test)]
mod tests {
    use super::TurnPreference;
    use std::time::Duration;

    #[test]
    fn the_defaults_prefer_our_relays_within_25_ms_after_a_500_ms_head_start() {
        let p = TurnPreference::default();
        assert!(p.prefer_owned);
        assert_eq!(p.slower_margin, Duration::from_millis(25));
        assert_eq!(p.preferred_head_start, Duration::from_millis(500));
        assert_eq!(p, TurnPreference::OWNER_DEFAULT);
    }
}
