//! The connections an exit records (docs/plans/vpn/19-connection-records.md §19.2): a packet that
//! crosses belongs to exactly one record. Pure: the caller says the time, and writes what it is
//! handed.

use std::collections::{BTreeSet, HashMap};
use std::time::Duration;

use crate::connection_record::ConnectionRecord;
use crate::exit_records::SECS_PER_DAY;
use crate::flow::{Flow, Way};

/// A connection over which nothing crossed for this long has ended. One value for every exit:
/// what a record means does not vary by operator.
pub const IDLE: Duration = Duration::from_secs(2 * 60);

/// How many connections each member may have, the exit's own limits.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct PerMember {
    pub open: usize,
    pub new_per_second: u32,
}

#[derive(Copy, Clone, Debug)]
struct Open {
    /// In seconds since the Unix epoch, as `last`.
    start: u64,
    last: u64,
    sent: u64,
    received: u64,
}

impl Open {
    fn record(&self, member: u64, flow: &Flow) -> Option<ConnectionRecord> {
        (self.sent > 0 || self.received > 0).then_some(ConnectionRecord {
            start: self.start,
            end: self.last,
            member,
            protocol: flow.protocol,
            destination: flow.destination,
            port: flow.port,
            sent: self.sent,
            received: self.received,
        })
    }
}

#[derive(Debug, Default)]
struct Member {
    open: HashMap<Flow, Open>,
    /// The same connections, the one idle longest first.
    by_last: BTreeSet<(u64, Flow)>,
    /// The second in which connections were last opened, and how many. It outlives them, so a
    /// member that ends its tunnel or its records and begins again opens no more by it.
    opened: (u64, u32),
}

impl Member {
    /// Ends the connection idle longest.
    fn end_idlest(&mut self, cid: u64) -> Option<ConnectionRecord> {
        let (_, flow) = self.by_last.pop_first()?;
        self.open.remove(&flow)?.record(cid, &flow)
    }

    fn end_idle(&mut self, cid: u64, now: u64, due: &mut Vec<ConnectionRecord>) {
        while self
            .by_last
            .first()
            .is_some_and(|(last, _)| now.saturating_sub(*last) >= IDLE.as_secs())
        {
            due.extend(self.end_idlest(cid));
        }
    }

    fn may_open(&mut self, per_second: u32, now: u64) -> bool {
        if self.opened.0 != now {
            self.opened = (now, 0);
        }
        self.opened.1 += 1;
        self.opened.1 <= per_second
    }
}

/// The connections of every recorded member, and the records due to be written.
#[derive(Debug)]
pub struct Connections {
    limits: PerMember,
    members: HashMap<u64, Member>,
    due: Vec<ConnectionRecord>,
}

impl Connections {
    /// `None` where a limit is 0: nothing could be carried.
    pub fn new(limits: PerMember) -> Option<Self> {
        (limits.open > 0 && limits.new_per_second > 0).then(|| Self {
            limits,
            members: HashMap::new(),
            due: Vec::new(),
        })
    }

    /// Counts a packet of `len` bytes for `cid` at `now`, since the Unix epoch. `false`: it would
    /// open one connection more than a member may in a second, is in no record and must not pass,
    /// so nobody fills an exit's disk with records.
    #[must_use]
    pub fn carry(&mut self, cid: u64, flow: Flow, way: Way, len: usize, now: Duration) -> bool {
        let now = now.as_secs();
        let member = self.members.entry(cid).or_default();
        member.end_idle(cid, now, &mut self.due);
        if !member.open.contains_key(&flow) {
            if !member.may_open(self.limits.new_per_second, now) {
                return false;
            }
            if member.open.len() >= self.limits.open {
                self.due.extend(member.end_idlest(cid));
            }
        }
        let fresh = Open {
            start: now,
            last: now,
            sent: 0,
            received: 0,
        };
        let open = member.open.entry(flow).or_insert(fresh);
        if day(open.start) != day(now) {
            self.due.extend(open.record(cid, &flow));
            let _ = member.by_last.remove(&(open.last, flow));
            *open = fresh;
        } else if open.last < now {
            let _ = member.by_last.remove(&(open.last, flow));
            open.last = now;
        }
        let _ = member.by_last.insert((open.last, flow));
        match way {
            Way::FromMember => open.sent += len as u64,
            Way::ToMember => open.received += len as u64,
        }
        true
    }

    /// Ends what has been idle, and what began on an earlier day: one still open carries on as a
    /// new record with its next packet. Called every few seconds.
    pub fn sweep(&mut self, now: Duration) {
        let now = now.as_secs();
        for (cid, member) in &mut self.members {
            member.end_idle(*cid, now, &mut self.due);
            for (flow, open) in &mut member.open {
                if day(open.start) < day(now) {
                    self.due.extend(open.record(*cid, flow));
                    (open.sent, open.received) = (0, 0);
                }
            }
        }
        self.members
            .retain(|_, m| !m.open.is_empty() || m.opened.0 >= now);
    }

    /// `cid`'s tunnel ended, or its connections are recorded no more.
    pub fn end(&mut self, cid: u64) {
        if let Some(member) = self.members.get_mut(&cid) {
            while !member.by_last.is_empty() {
                self.due.extend(member.end_idlest(cid));
            }
        }
    }

    /// The exit stops.
    pub fn end_all(&mut self) {
        for cid in self.members.keys().copied().collect::<Vec<_>>() {
            self.end(cid);
        }
    }

    /// What is to be written, each once.
    pub fn take_due(&mut self) -> Vec<ConnectionRecord> {
        std::mem::take(&mut self.due)
    }
}

fn day(secs: u64) -> u64 {
    secs / SECS_PER_DAY
}
