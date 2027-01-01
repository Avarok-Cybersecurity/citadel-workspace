//! What this end sent of late, and what a peer's report of it says about the line.
//!
//! A report is the peer's word, and the peer may lie or be wrong: it counts only when it names a
//! fragment that was sent and none earlier than the last one named, it cannot claim more than was
//! sent, and it is read at most forty times a second. Nothing in it makes this end remember more.

use citadel_sdk::citadel_media::wire::{parse, WireMessage};
use citadel_sdk::citadel_media::ArrivalReport;
use std::collections::VecDeque;
use std::time::Duration;
use web_time::Instant;

/// Fragments remembered: over a second of the most a call sends.
const REMEMBERED: usize = 2_048;
/// Reports that come faster than this are not read.
const LEAST_APART: Duration = Duration::from_millis(25);
/// Over how much of the peer's time what it received is counted.
const COUNTED_OVER: i64 = 400_000;
/// One missing of fewer than this counts as one of so many: it may be chance.
const FEWEST: u64 = 20;
/// What carrying a fragment costs beyond itself: Citadel's header and seal, SCTP, DTLS, UDP and IP.
pub const OVERHEAD: usize = 180;

/// What one report says, checked against what was sent.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Told {
    /// When the fragment it names left here.
    pub sent_at: Instant,
    /// How long that one took, counted from an unknown but fixed point: only differences mean
    /// anything.
    pub took_micros: i64,
    /// What the line delivered lately, overhead included; `None` until there is enough to tell.
    pub bits_per_second: Option<f64>,
    /// What was sent in the same while, by this end's own count and clock.
    pub sent_bits_per_second: Option<f64>,
    /// The peer began to count anew: `took_micros` has nothing to do with the ones before it.
    pub anew: bool,
    /// The share of what was sent lately that did not come, 0 to 1.
    pub lost: f64,
    /// The same of what was sent since the rate last fell: what was lost before has had its answer.
    pub lost_since: f64,
}

struct Sent {
    track: u8,
    sequence: u32,
    frag_index: u16,
    at: Instant,
    /// All that was sent until and with this one.
    fragments: u64,
    bytes: u64,
}

/// One report that was read.
#[derive(Clone, Copy)]
struct Read {
    /// The peer's clock, unwrapped.
    arrived: i64,
    sent_at: Instant,
    sent_fragments: u64,
    sent_bytes: u64,
    fragments: u32,
    bytes: u32,
}

pub struct SentLog {
    epoch: u16,
    sent: VecDeque<Sent>,
    fragments: u64,
    bytes: u64,
    read: VecDeque<Read>,
    read_at: Option<Instant>,
    started: Option<Instant>,
}

impl SentLog {
    pub fn new(epoch: u16) -> Self {
        Self {
            epoch,
            sent: VecDeque::new(),
            fragments: 0,
            bytes: 0,
            read: VecDeque::new(),
            read_at: None,
            started: None,
        }
    }

    /// `fragment` left for the first time; a copy of one is not counted again.
    pub fn sent(&mut self, now: Instant, fragment: &[u8]) {
        let Ok(WireMessage::Fragment { header, .. }) = parse(fragment) else {
            return;
        };
        self.fragments += 1;
        self.bytes += fragment.len() as u64;
        self.started.get_or_insert(now);
        if self.sent.len() == REMEMBERED {
            self.sent.pop_front();
        }
        self.sent.push_back(Sent {
            track: header.frame.track.0,
            sequence: header.frame.sequence,
            frag_index: header.frag_index,
            at: now,
            fragments: self.fragments,
            bytes: self.bytes,
        });
    }

    /// What `report` says. The rate last fell `fell_at`.
    pub fn read(
        &mut self,
        now: Instant,
        report: &ArrivalReport,
        fell_at: Option<Instant>,
    ) -> Option<Told> {
        if report.epoch != self.epoch
            || self
                .read_at
                .is_some_and(|at| now.duration_since(at) < LEAST_APART)
        {
            return None;
        }
        let sent = self.sent.iter().rev().find(|sent| {
            (sent.track, sent.sequence, sent.frag_index)
                == (report.track, report.sequence, report.frag_index)
        })?;
        let mut last = self.read.back().copied();
        let mut anew = false;
        if let Some(before) = last {
            let sent_since = sent.fragments.checked_sub(before.sent_fragments)?;
            if sent_since == 0 {
                return None;
            }
            // Late ones may come together with those sent since, but never as many as this.
            let came = u64::from(report.fragments.wrapping_sub(before.fragments));
            if came > sent_since + REMEMBERED as u64 {
                self.read.clear();
                (last, anew) = (None, true);
            }
        }
        let read = Read {
            // Less than half the counter's range passes between two reports.
            arrived: last.map_or(i64::from(report.arrived), |last| {
                last.arrived + i64::from(report.arrived.wrapping_sub(last.arrived as u32) as i32)
            }),
            sent_at: sent.at,
            sent_fragments: sent.fragments,
            sent_bytes: sent.bytes,
            fragments: report.fragments,
            bytes: report.bytes,
        };
        let since_start = sent.at.duration_since(self.started?).as_micros() as i64;
        let told = Told {
            sent_at: sent.at,
            took_micros: read.arrived - since_start,
            anew,
            ..self.lately(&read, fell_at)
        };
        self.read_at = Some(now);
        self.read.push_back(read);
        while self.read.len() > 2 && read.arrived - self.read[1].arrived >= COUNTED_OVER {
            self.read.pop_front();
        }
        // A peer whose clock stands still.
        if self.read.len() > REMEMBERED / 16 {
            self.read.pop_front();
        }
        Some(told)
    }

    /// Another line carries what is sent from here on: what the one before it did not deliver says
    /// nothing of this one, and a report that names it is not read.
    pub fn new_line(&mut self) {
        self.sent.clear();
        self.read.clear();
    }

    /// The rates and the loss between the oldest report kept and `read`.
    fn lately(&self, read: &Read, fell_at: Option<Instant>) -> Told {
        let mut told = Told {
            sent_at: read.sent_at,
            took_micros: 0,
            bits_per_second: None,
            sent_bits_per_second: None,
            anew: false,
            lost: 0.0,
            lost_since: 0.0,
        };
        let Some(first) = self.read.front() else {
            return told;
        };
        let counted = |first: &Read| {
            let sent = read.sent_fragments - first.sent_fragments;
            let came = u64::from(read.fragments.wrapping_sub(first.fragments));
            (sent, came.min(sent))
        };
        let (sent, came) = counted(first);
        let sent_bytes = read.sent_bytes - first.sent_bytes;
        let came_bytes = u64::from(read.bytes.wrapping_sub(first.bytes)).min(sent_bytes);
        let rate = |bytes, fragments, micros: i64| {
            let bits = (bytes + fragments * OVERHEAD as u64) as f64 * 8.0;
            (micros >= COUNTED_OVER / 2).then_some(bits / (micros as f64 / 1e6))
        };
        let sending = read.sent_at.duration_since(first.sent_at).as_micros() as i64;
        told.bits_per_second = rate(came_bytes, came, read.arrived - first.arrived);
        told.sent_bits_per_second = rate(sent_bytes, sent, sending);
        told.lost = 1.0 - came as f64 / sent as f64;
        let before = |read: &&Read| fell_at.is_some_and(|at| read.sent_at <= at);
        let (sent, came) = counted(self.read.iter().rev().find(before).unwrap_or(first));
        told.lost_since = (sent - came) as f64 / sent.max(FEWEST) as f64;
        told
    }
}

#[cfg(test)]
#[path = "sent_log_tests.rs"]
mod tests;
