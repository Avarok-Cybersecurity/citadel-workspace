//! What an exit records (docs/plans/vpn/07-exit.md §7.7, decision 10): bytes per member per day,
//! and nothing else. `count` is handed a length, never a packet, so no address, port or
//! destination can reach the records, their debug form or the line an exit logs.

use std::collections::BTreeMap;
use std::fmt;
use std::time::Duration;

const SECS_PER_DAY: u64 = 24 * 60 * 60;

/// One member's bytes on one day.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct MemberDay {
    /// Days since the Unix epoch.
    pub day: u64,
    pub member: u64,
    pub bytes: u64,
}

/// The line an exit logs for one member's day.
impl fmt::Display for MemberDay {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "VPN exit day {}: member {} carried {} bytes",
            self.day, self.member, self.bytes
        )
    }
}

/// Bytes carried for each member, per day, for the last `keep_days` days.
#[derive(Debug)]
pub struct ExitRecords {
    keep_days: u64,
    bytes: BTreeMap<(u64, u64), u64>,
}

impl ExitRecords {
    /// Keeps the last `keep_days` days, today included; `None` for zero.
    pub fn new(keep_days: u16) -> Option<Self> {
        (keep_days > 0).then(|| Self {
            keep_days: u64::from(keep_days),
            bytes: BTreeMap::new(),
        })
    }

    /// Counts `len` bytes carried for `member` at `now`, the time since the Unix epoch.
    pub fn count(&mut self, member: u64, len: usize, now: Duration) {
        let today = now.as_secs() / SECS_PER_DAY;
        let oldest = (today + 1).saturating_sub(self.keep_days);
        self.bytes.retain(|(day, _), _| *day >= oldest);
        *self.bytes.entry((today, member)).or_default() += len as u64;
    }

    /// `member`'s bytes on `day`.
    pub fn bytes(&self, member: u64, day: u64) -> u64 {
        self.bytes.get(&(day, member)).copied().unwrap_or(0)
    }

    /// Every member's bytes on `day`, by member.
    pub fn day(&self, day: u64) -> Vec<MemberDay> {
        self.bytes
            .range((day, 0)..=(day, u64::MAX))
            .map(|(&(day, member), &bytes)| MemberDay { day, member, bytes })
            .collect()
    }
}
