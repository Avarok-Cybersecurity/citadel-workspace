//! What an exit records (docs/plans/vpn/07-exit.md §7.7, decision 10): bytes per member per day,
//! and nothing else. `count` is handed a length, never a packet, so no address, port or
//! destination can reach the records, their debug form or the line an exit logs.

use std::collections::BTreeMap;
use std::fmt;
use std::time::Duration;

pub const SECS_PER_DAY: u64 = 24 * 60 * 60;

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
            "VPN exit {}: member {} carried {} bytes",
            Date(self.day),
            self.member,
            self.bytes
        )
    }
}

/// A count of days since the Unix epoch, written as its UTC date.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct Date(pub u64);

impl Date {
    /// The date `written` as [`Date`] writes it, and in no other way.
    pub fn read(written: &str) -> Option<Self> {
        let mut parts = written.splitn(3, '-').map(|part| part.parse::<u64>().ok());
        let (year, month, day) = (parts.next()??, parts.next()??, parts.next()??);
        if !(1970..=9999).contains(&year) || !(1..=12).contains(&month) || !(1..=31).contains(&day)
        {
            return None;
        }
        // Counted in years that begin in March, so a leap day is a year's last.
        let year = year - u64::from(month <= 2);
        let doy = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
        let days = year * 365 + year / 4 - year / 100 + year / 400 + doy;
        let date = Self(days.checked_sub(719_468)?);
        (date.to_string() == written).then_some(date)
    }
}

impl fmt::Display for Date {
    /// The proleptic Gregorian date of a day count, by whole 400-year eras.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let z = self.0 + 719_468;
        let era = z / 146_097;
        let doe = z % 146_097;
        let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let day = doy - (153 * mp + 2) / 5 + 1;
        let month = if mp < 10 { mp + 3 } else { mp - 9 };
        let year = yoe + era * 400 + u64::from(month <= 2);
        write!(f, "{year:04}-{month:02}-{day:02}")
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

    /// Takes every day before the one `now` falls in, by day and member: each is taken once.
    pub fn take_finished(&mut self, now: Duration) -> Vec<MemberDay> {
        let today = now.as_secs() / SECS_PER_DAY;
        let kept = self.bytes.split_off(&(today, 0));
        Self::lines(std::mem::replace(&mut self.bytes, kept))
    }

    /// Takes every day still held, today's unfinished one included.
    pub fn take_all(&mut self) -> Vec<MemberDay> {
        Self::lines(std::mem::take(&mut self.bytes))
    }

    fn lines(bytes: BTreeMap<(u64, u64), u64>) -> Vec<MemberDay> {
        bytes
            .into_iter()
            .map(|((day, member), bytes)| MemberDay { day, member, bytes })
            .collect()
    }

    /// Every member's bytes on `day`, by member.
    pub fn day(&self, day: u64) -> Vec<MemberDay> {
        self.bytes
            .range((day, 0)..=(day, u64::MAX))
            .map(|(&(day, member), &bytes)| MemberDay { day, member, bytes })
            .collect()
    }
}
