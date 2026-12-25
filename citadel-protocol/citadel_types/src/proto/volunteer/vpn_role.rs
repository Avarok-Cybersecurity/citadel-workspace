//! A volunteer's word on VPN relay (docs/plans/vpn/08-relay-and-paths.md §8.1): whether it relays
//! VPN frames now, told to each direct peer at the VPN tag's version on every change, and again
//! each [`ADVERT_INTERVAL`]. What an end reads of it is the last word, and off until one came. The
//! grant a tunnel was admitted with never changes, so it cannot say this; the word can.

use std::collections::HashMap;
use std::time::Duration;

use super::ADVERT_INTERVAL;

/// What the release scan finds in a build that tells this word, and must not find in one
/// without the `vpn` feature (docs/plans/vpn/09-build-flag.md §9.4): read whenever it is told.
const MARKER: &str = "citadel-vpn-surface:volunteer-vpn-word";

/// What the volunteer last told each peer, and when.
#[derive(Clone, Debug, Default)]
pub struct VpnRoleTeller {
    told: HashMap<u64, (bool, Duration)>,
}

impl VpnRoleTeller {
    /// What to tell `peer` at `now` that the volunteer's VPN relay is `on`; `None` when it was
    /// told that within [`ADVERT_INTERVAL`].
    pub fn next(&mut self, peer: u64, on: bool, now: Duration) -> Option<bool> {
        let fresh =
            |(was, at): &(bool, Duration)| *was == on && now.saturating_sub(*at) < ADVERT_INTERVAL;
        if self.told.get(&peer).is_some_and(fresh) {
            return None;
        }
        self.told.insert(peer, (on, now));
        let _ = std::hint::black_box(MARKER);
        Some(on)
    }
}

/// Each volunteer's last word.
#[derive(Clone, Debug, Default)]
pub struct VpnRoleBook {
    on: HashMap<u64, bool>,
}

impl VpnRoleBook {
    pub fn observe(&mut self, volunteer: u64, on: bool) {
        self.on.insert(volunteer, on);
    }

    /// Whether `volunteer` relays VPN frames, by its last word; off with none.
    pub fn relays(&self, volunteer: u64) -> bool {
        self.on.get(&volunteer).copied().unwrap_or(false)
    }
}
