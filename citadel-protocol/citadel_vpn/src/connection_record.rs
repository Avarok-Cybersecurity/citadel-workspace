//! One recorded connection, its line in a day's file, and how long the file stays
//! (docs/plans/vpn/19-connection-records.md §19.1, §19.6, §19.7). The file is the export: tabs
//! between fields, one line a record, under a first line that names the form and the days.

use std::fmt;
use std::net::IpAddr;

use crate::exit_records::{Date, SECS_PER_DAY};

const FORM: &str = "# citadel vpn connection records, form 1, kept days:";
const FIELDS: &str = "start\tend\tmember\tprotocol\tdestination\tport\tsent\treceived";

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct ConnectionRecord {
    /// When its first packet crossed, in seconds since the Unix epoch.
    pub start: u64,
    /// When its last did.
    pub end: u64,
    pub member: u64,
    pub protocol: u8,
    pub destination: IpAddr,
    pub port: u16,
    /// Bytes from the member.
    pub sent: u64,
    /// Bytes to the member.
    pub received: u64,
}

impl ConnectionRecord {
    /// The day whose file it belongs to, since the Unix epoch.
    pub fn day(&self) -> u64 {
        self.start / SECS_PER_DAY
    }
}

/// Its line, without the line's end.
impl fmt::Display for ConnectionRecord {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}\t{}\t{}\t", At(self.start), At(self.end), self.member)?;
        match self.protocol {
            1 | 58 => write!(f, "icmp")?,
            6 => write!(f, "tcp")?,
            17 => write!(f, "udp")?,
            other => write!(f, "{other}")?,
        }
        write!(
            f,
            "\t{}\t{}\t{}\t{}",
            self.destination, self.port, self.sent, self.received
        )
    }
}

/// A moment in UTC, to the second.
struct At(u64);

impl fmt::Display for At {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let s = self.0 % SECS_PER_DAY;
        let (hour, minute, second) = (s / 3_600, s / 60 % 60, s % 60);
        let date = Date(self.0 / SECS_PER_DAY);
        write!(f, "{date}T{hour:02}:{minute:02}:{second:02}Z")
    }
}

/// What a day's file begins with, for records kept `days` days.
pub fn first_line(days: u16) -> String {
    format!("{FORM} {days}\n{FIELDS}\n")
}

/// Whether the file of `day`, whose text begins with `beginning`, still stays on `today` where
/// the operator states `days`: by the shorter of that and the days it was begun under. `None`
/// where the beginning is not one `first_line` wrote.
pub fn kept_on(today: u64, day: u64, beginning: &str, days: u16) -> Option<bool> {
    let begun_under: u16 = beginning
        .strip_prefix(FORM)?
        .lines()
        .next()?
        .trim()
        .parse()
        .ok()?;
    Some(today.saturating_sub(day) < u64::from(days.min(begun_under)))
}
