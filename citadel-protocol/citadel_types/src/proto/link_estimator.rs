//! What a P2P path's own traffic says of it (DESIGN.md §4.1, P1): its smoothed round trip (RFC
//! 6298 SRTT), its jitter (RFC 3550 interarrival jitter over successive round trips), its packet
//! loss over a recent window, and how fast it delivers. Pure: the caller samples the transport (QUIC's own counters, so the
//! measurement sends nothing) and passes the time.

use std::collections::VecDeque;
use std::time::Duration;

use super::{MeasuredQuality, SmoothedRtt};

/// One reading of a path's transport counters. The counters are cumulative for the route.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LinkSample {
    /// When it was taken, on the caller's monotonic clock.
    pub at: Duration,
    /// The transport's latest round-trip sample, if it has one.
    pub rtt: Option<Duration>,
    pub sent_packets: u64,
    pub lost_packets: u64,
    /// Bytes the path has sent.
    pub sent_bytes: u64,
    /// Bytes the path has received: the peer's streams, which the rate counts too.
    pub received_bytes: u64,
    /// The congestion window, when the transport has one.
    pub cwnd_bytes: Option<u64>,
}

/// What has been measured of a path, as of one moment.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PathMeasurement {
    pub rtt: Option<Duration>,
    pub jitter: Option<Duration>,
    pub loss_pct: Option<f64>,
    pub throughput_kbps: Option<u32>,
    /// How many readings the figures rest on.
    pub samples: u32,
    /// Since the last reading; `None` before any.
    pub age: Option<Duration>,
    /// From the first reading to the last.
    pub measured_for: Duration,
}

impl PathMeasurement {
    /// Nothing measured.
    pub const NONE: Self = Self {
        rtt: None,
        jitter: None,
        loss_pct: None,
        throughput_kbps: None,
        samples: 0,
        age: None,
        measured_for: Duration::ZERO,
    };

    /// The figures [`super::should_switch`] judges, held for `held_for`.
    pub fn quality(&self, held_for: Duration) -> MeasuredQuality {
        MeasuredQuality {
            rtt: self.rtt,
            loss_pct: self.loss_pct,
            jitter: self.jitter,
            held_for,
        }
    }
}

/// The running estimate of one route. Bounded: it keeps at most [`Self::MAX_READINGS`] readings.
#[derive(Clone, Debug, Default)]
pub struct LinkEstimator {
    srtt: SmoothedRtt,
    /// RFC 3550 §6.4.1 J, in nanoseconds; `None` until two samples give a difference.
    jitter_ns: Option<u64>,
    last_rtt_ns: Option<u64>,
    readings: VecDeque<LinkSample>,
    samples: u32,
    first_at: Option<Duration>,
    last_at: Option<Duration>,
}

impl LinkEstimator {
    /// Loss is counted over this much of the recent past.
    pub const LOSS_WINDOW: Duration = Duration::from_secs(30);
    /// The delivery rate is the best seen over this much of the recent past.
    pub const RATE_WINDOW: Duration = Duration::from_secs(10);
    /// The most readings kept: a reading every 2 s covers the loss window with room to spare.
    pub const MAX_READINGS: usize = 32;
    /// Fewer packets than this in the window say nothing about loss.
    pub const MIN_PACKETS_FOR_LOSS: u64 = 20;

    /// Folds in a round-trip sample alone (a handshake's, a probe's).
    pub fn observe_rtt(&mut self, at: Duration, rtt: Duration) {
        let rtt_ns = u64::try_from(rtt.as_nanos()).unwrap_or(u64::MAX);
        // RFC 3550 §6.4.1 (A.8): J += (|D| - J) / 16, D the change in transit between samples.
        // Not RFC 6298's RTTVAR: that starts at half the first round trip and is a retransmit
        // timer's margin, which put a steady 174 ms path past media's 30 ms jitter floor.
        if let Some(last) = self.last_rtt_ns {
            let d = i128::from(last.abs_diff(rtt_ns));
            let j = i128::from(self.jitter_ns.unwrap_or(0));
            self.jitter_ns = Some(u64::try_from(j + (d - j) / 16).unwrap_or(u64::MAX));
        }
        self.last_rtt_ns = Some(rtt_ns);
        self.srtt.observe(rtt);
        self.note(at);
    }

    /// Folds in a reading of the transport's counters.
    pub fn observe(&mut self, sample: LinkSample) {
        if let Some(rtt) = sample.rtt {
            self.observe_rtt(sample.at, rtt);
        } else {
            self.note(sample.at);
        }
        let restarted = self.readings.back().is_some_and(|last| {
            sample.sent_packets < last.sent_packets
                || sample.sent_bytes < last.sent_bytes
                || sample.received_bytes < last.received_bytes
        });
        if restarted {
            self.readings.clear();
        }
        self.readings.push_back(sample);
        let horizon = sample.at.saturating_sub(Self::LOSS_WINDOW);
        while self.readings.len() > Self::MAX_READINGS
            || self.readings.front().is_some_and(|r| r.at < horizon)
        {
            self.readings.pop_front();
        }
    }

    fn note(&mut self, at: Duration) {
        self.samples = self.samples.saturating_add(1);
        self.first_at.get_or_insert(at);
        self.last_at = Some(at);
    }

    /// The figures as of `now`.
    pub fn measurement(&self, now: Duration) -> PathMeasurement {
        let rtt = self.srtt.get();
        PathMeasurement {
            rtt,
            jitter: self.jitter_ns.map(Duration::from_nanos),
            loss_pct: self.loss_pct(),
            throughput_kbps: self.throughput_kbps(rtt),
            samples: self.samples,
            age: self.last_at.map(|last| now.saturating_sub(last)),
            measured_for: match (self.first_at, self.last_at) {
                (Some(first), Some(last)) => last.saturating_sub(first),
                _ => Duration::ZERO,
            },
        }
    }

    fn loss_pct(&self) -> Option<f64> {
        let (first, last) = (self.readings.front()?, self.readings.back()?);
        let sent = last.sent_packets.saturating_sub(first.sent_packets);
        if sent < Self::MIN_PACKETS_FOR_LOSS {
            return None;
        }
        let lost = last
            .lost_packets
            .saturating_sub(first.lost_packets)
            .min(sent);
        Some(lost as f64 * 100.0 / sent as f64)
    }

    /// The best rate over the rate window, both directions together: what this end sent, capped
    /// by what the congestion window allows in one round trip, plus what it received.
    fn throughput_kbps(&self, rtt: Option<Duration>) -> Option<u32> {
        let last = self.readings.back()?;
        let horizon = last.at.saturating_sub(Self::RATE_WINDOW);
        let cap = match (last.cwnd_bytes, rtt) {
            (Some(cwnd), Some(rtt)) => kbps(cwnd, rtt),
            _ => None,
        };
        self.readings
            .iter()
            .zip(self.readings.iter().skip(1))
            .filter(|(_, b)| b.at >= horizon)
            .filter_map(|(a, b)| {
                let over = b.at - a.at;
                let sent = kbps(b.sent_bytes.saturating_sub(a.sent_bytes), over)?;
                let received = kbps(b.received_bytes.saturating_sub(a.received_bytes), over)?;
                Some(
                    cap.map_or(sent, |cap| cap.min(sent))
                        .saturating_add(received),
                )
            })
            .max()
    }
}

/// `bytes` over `over`, in kilobits per second; `None` over no time.
fn kbps(bytes: u64, over: Duration) -> Option<u32> {
    let micros = over.as_micros();
    if micros == 0 {
        return None;
    }
    // bits per microsecond = kilobits per millisecond; x 1000 = kilobits per second.
    let rate = u128::from(bytes) * 8 * 1000 / micros;
    Some(u32::try_from(rate).unwrap_or(u32::MAX))
}

#[cfg(test)]
#[path = "link_estimator_tests.rs"]
mod tests;
