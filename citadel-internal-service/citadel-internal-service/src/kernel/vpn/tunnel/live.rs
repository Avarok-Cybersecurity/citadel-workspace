//! What a running tunnel is measured to do: the path it is on and since when, and how much
//! crosses it. The clock and the path are handed in.

use citadel_internal_service_types::vpn::{VpnCarrier, VpnLive};
use citadel_sdk::vpn::{PacketSink, PacketSource};
use futures::{SinkExt, StreamExt};
use std::future::ready;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::time::Instant;

use super::paths::Route;

/// How often a running tunnel is reported although its path stayed.
const REPORT_EVERY: Duration = Duration::from_secs(5);

/// The bytes that crossed the account's tunnel: into it, and out of it.
#[derive(Debug, Default)]
pub(super) struct Traffic {
    sent: AtomicU64,
    received: AtomicU64,
}

impl Traffic {
    fn so_far(&self) -> (u64, u64) {
        let read = |count: &AtomicU64| count.load(Ordering::Relaxed);
        (read(&self.sent), read(&self.received))
    }
}

/// A device's two ends, what crosses them counted in `traffic`.
pub(super) fn counted(
    source: Box<dyn PacketSource>,
    sink: Box<dyn PacketSink>,
    traffic: Arc<Traffic>,
) -> (impl PacketSource, impl PacketSink) {
    let (sent, received) = (traffic.clone(), traffic);
    let source = source.inspect(move |packet| {
        if let Ok(packet) = packet {
            let _ = sent.sent.fetch_add(bytes_of(packet), Ordering::Relaxed);
        }
    });
    let sink = sink.with(move |packet: citadel_sdk::vpn::citadel_vpn::Packet| {
        let bytes = bytes_of(&packet);
        let _ = received.received.fetch_add(bytes, Ordering::Relaxed);
        ready(Ok::<_, std::io::Error>(packet))
    });
    (source, sink)
}

fn bytes_of(packet: &citadel_sdk::vpn::citadel_vpn::Packet) -> u64 {
    packet.0.len() as u64
}

/// The report of the tunnel that runs now, if one does.
#[derive(Debug, Default)]
pub(super) struct Reports {
    last: Option<Report>,
}

#[derive(Debug)]
struct Report {
    live: VpnLive,
    /// When the traffic was last read, and what it was then.
    measured: (Instant, (u64, u64)),
}

impl Reports {
    /// The longest between two reports, looked at every `look_every`.
    fn again_within_ms(look_every: Duration) -> u32 {
        (REPORT_EVERY + look_every).as_millis() as u32
    }

    pub(super) fn live(&self) -> Option<VpnLive> {
        self.last.as_ref().map(|report| report.live.clone())
    }

    /// No tunnel runs: nothing is measured of it.
    pub(super) fn end(&mut self) {
        self.last = None;
    }

    /// The tunnel runs on `route`, looked at now: whether that is worth telling.
    pub(super) fn look(
        &mut self,
        route: Route,
        traffic: &Traffic,
        now_ms: u64,
        (at, look_every): (Instant, Duration),
    ) -> bool {
        let Route { carrier, rtt_ms } = route;
        let Some(last) = &mut self.last else {
            self.last = Some(Report {
                live: VpnLive {
                    carrier: Some(carrier),
                    since_utc_ms: Some(now_ms),
                    rtt_ms,
                    sent_bps: None,
                    received_bps: None,
                    again_within_ms: Self::again_within_ms(look_every),
                },
                measured: (at, traffic.so_far()),
            });
            return true;
        };
        let live = &mut last.live;
        let (since, before) = last.measured;
        let passed = at.duration_since(since);
        let due = passed >= REPORT_EVERY;
        if due {
            let counted = traffic.so_far();
            live.sent_bps = Some(per_second(counted.0 - before.0, passed));
            live.received_bps = Some(per_second(counted.1 - before.1, passed));
            last.measured = (at, counted);
        }
        let moved = live.carrier.as_ref() != Some(&carrier);
        if !live.carrier.as_ref().is_some_and(|was| same(was, &carrier)) {
            live.since_utc_ms = Some(now_ms);
        }
        if due || moved {
            live.rtt_ms = rtt_ms;
            live.carrier = Some(carrier);
        }
        due || moved
    }
}

fn per_second(bytes: u64, passed: Duration) -> u64 {
    (bytes as f64 * 8.0 / passed.as_secs_f64()) as u64
}

/// Whether two carriers are one to the person: another relay is, another contact is not.
fn same(was: &VpnCarrier, now: &VpnCarrier) -> bool {
    match (was, now) {
        (VpnCarrier::Direct, VpnCarrier::Direct) => true,
        (VpnCarrier::Relay { .. }, VpnCarrier::Relay { .. }) => true,
        (VpnCarrier::Contact { cid: was }, VpnCarrier::Contact { cid: now }) => was == now,
        (VpnCarrier::Direct | VpnCarrier::Relay { .. } | VpnCarrier::Contact { .. }, _) => false,
    }
}

#[cfg(test)]
#[path = "live_tests.rs"]
mod tests;
