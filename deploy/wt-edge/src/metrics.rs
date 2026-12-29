//! Counters the status socket serves in Prometheus' text format, for whatever scraper the host runs.

use std::fmt::Write as _;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};

use crate::refusal::Refusal;

/// How a relayed session ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ended {
    ClientClosed,
    UpstreamClosed,
    Idle,
    /// A probe session reached `probe_max`.
    Capped,
    Error,
}

const REFUSALS: [Refusal; 7] = [
    Refusal::NotRelayed,
    Refusal::AtCapacity,
    Refusal::PerIpCap,
    Refusal::UpstreamRefused(0),
    Refusal::UpstreamUnreachable,
    Refusal::PairUnauthorised,
    Refusal::PairsFull,
];
const ENDINGS: [Ended; 5] = [
    Ended::ClientClosed,
    Ended::UpstreamClosed,
    Ended::Idle,
    Ended::Capped,
    Ended::Error,
];

#[derive(Default)]
pub struct Metrics {
    relayed: AtomicU64,
    probed: AtomicU64,
    refused: [AtomicU64; 7],
    ended: [AtomicU64; 5],
    bytes_up: AtomicU64,
    bytes_down: AtomicU64,
    rtt_ms_sum: AtomicU64,
    rtt_samples: AtomicU64,
}

fn refusal_index(refusal: Refusal) -> usize {
    REFUSALS
        .iter()
        .position(|r| r.label() == refusal.label())
        .expect("every refusal is listed")
}

impl Ended {
    fn label(self) -> &'static str {
        match self {
            Ended::ClientClosed => "client_closed",
            Ended::UpstreamClosed => "upstream_closed",
            Ended::Idle => "idle",
            Ended::Capped => "capped",
            Ended::Error => "error",
        }
    }
}

impl Metrics {
    pub fn relayed(&self) {
        self.relayed.fetch_add(1, Relaxed);
    }
    /// A measurement session accepted (`probe`): answered here, never relayed.
    pub fn probed(&self) {
        self.probed.fetch_add(1, Relaxed);
    }
    /// Sessions refused for any reason, since start.
    pub fn refused_total(&self) -> u64 {
        self.refused.iter().map(|n| n.load(Relaxed)).sum()
    }
    pub fn refused(&self, refusal: Refusal) {
        self.refused[refusal_index(refusal)].fetch_add(1, Relaxed);
    }
    pub fn ended(&self, ended: Ended) {
        let i = ENDINGS.iter().position(|e| *e == ended).expect("listed");
        self.ended[i].fetch_add(1, Relaxed);
    }
    pub fn bytes_up(&self, n: u64) {
        self.bytes_up.fetch_add(n, Relaxed);
    }
    pub fn bytes_down(&self, n: u64) {
        self.bytes_down.fetch_add(n, Relaxed);
    }
    /// One client's round-trip time to this edge, as QUIC measured it.
    pub fn rtt(&self, rtt: std::time::Duration) {
        let ms = u64::try_from(rtt.as_millis()).unwrap_or(u64::MAX);
        self.rtt_ms_sum.fetch_add(ms, Relaxed);
        self.rtt_samples.fetch_add(1, Relaxed);
    }

    /// The exposition, with `active` sessions read from the admission state (its SSOT).
    pub fn render(&self, active: usize) -> String {
        let mut out = String::new();
        let mut gauge = |name: &str, help: &str, kind: &str, lines: Vec<(String, u64)>| {
            let _ = writeln!(out, "# HELP {name} {help}\n# TYPE {name} {kind}");
            for (labels, value) in lines {
                let _ = writeln!(out, "{name}{labels} {value}");
            }
        };
        gauge(
            "edge_sessions_active",
            "Sessions relayed now.",
            "gauge",
            vec![(String::new(), active as u64)],
        );
        gauge(
            "edge_sessions_relayed_total",
            "Sessions accepted and relayed.",
            "counter",
            vec![(String::new(), self.relayed.load(Relaxed))],
        );
        gauge(
            "edge_probes_total",
            "Measurement sessions answered by the edge itself.",
            "counter",
            vec![(String::new(), self.probed.load(Relaxed))],
        );
        gauge(
            "edge_sessions_refused_total",
            "Sessions refused, by reason.",
            "counter",
            REFUSALS
                .iter()
                .zip(&self.refused)
                .map(|(r, n)| (format!("{{reason=\"{}\"}}", r.label()), n.load(Relaxed)))
                .collect(),
        );
        gauge(
            "edge_sessions_ended_total",
            "Relayed sessions ended, by cause.",
            "counter",
            ENDINGS
                .iter()
                .zip(&self.ended)
                .map(|(e, n)| (format!("{{cause=\"{}\"}}", e.label()), n.load(Relaxed)))
                .collect(),
        );
        gauge(
            "edge_relayed_bytes_total",
            "Bytes relayed, by direction.",
            "counter",
            vec![
                ("{direction=\"up\"}".into(), self.bytes_up.load(Relaxed)),
                ("{direction=\"down\"}".into(), self.bytes_down.load(Relaxed)),
            ],
        );
        gauge(
            "edge_client_rtt_ms_sum",
            "Sum of sampled client round-trip times.",
            "counter",
            vec![(String::new(), self.rtt_ms_sum.load(Relaxed))],
        );
        gauge(
            "edge_client_rtt_samples_total",
            "Client round-trip samples.",
            "counter",
            vec![(String::new(), self.rtt_samples.load(Relaxed))],
        );
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_counter_appears_with_its_value() {
        let m = Metrics::default();
        m.refused(Refusal::UpstreamRefused(403));
        m.refused(Refusal::PerIpCap);
        m.ended(Ended::Idle);
        m.probed();
        m.bytes_up(7);
        m.rtt(std::time::Duration::from_millis(40));
        let text = m.render(3);
        for line in [
            "edge_sessions_active 3",
            "edge_sessions_refused_total{reason=\"upstream_refused\"} 1",
            "edge_sessions_refused_total{reason=\"per_ip_cap\"} 1",
            "edge_sessions_refused_total{reason=\"at_capacity\"} 0",
            "edge_sessions_ended_total{cause=\"idle\"} 1",
            "edge_probes_total 1",
            "edge_relayed_bytes_total{direction=\"up\"} 7",
            "edge_client_rtt_ms_sum 40",
            "edge_client_rtt_samples_total 1",
        ] {
            assert!(
                text.lines().any(|l| l == line),
                "missing {line:?} in\n{text}"
            );
        }
        assert_eq!(m.refused_total(), 2);
    }
}
