//! The datagram pairs' counters, served beside the sessions' (`metrics`) on the status socket.
//! Nothing here names a pair, a token or a workspace.

use std::fmt::Write as _;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};

/// Why a datagram was not relayed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Drop {
    /// The sending side is over its byte rate.
    OverRate,
    /// Larger than the path's fixed budget (`pair_pump::PAIR_DATAGRAM_MAX`).
    TooLarge,
    /// Within the budget, but larger than the partner's session can carry now.
    TooLargeForPartner,
    /// No session holds the other side, or it is closing.
    NoPartner,
}

/// Why a pair side ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SideEnded {
    ClientClosed,
    /// A newer session took the same side (a reconnect or a renewal).
    Replaced,
    Alone,
    Idle,
    Lifetime,
}

const DROPS: [Drop; 4] = [
    Drop::OverRate,
    Drop::TooLarge,
    Drop::TooLargeForPartner,
    Drop::NoPartner,
];
const ENDINGS: [SideEnded; 5] = [
    SideEnded::ClientClosed,
    SideEnded::Replaced,
    SideEnded::Alone,
    SideEnded::Idle,
    SideEnded::Lifetime,
];

fn drop_label(d: Drop) -> &'static str {
    match d {
        Drop::OverRate => "over_rate",
        Drop::TooLarge => "too_large",
        Drop::TooLargeForPartner => "too_large_for_partner",
        Drop::NoPartner => "no_partner",
    }
}

fn ended_label(e: SideEnded) -> &'static str {
    match e {
        SideEnded::ClientClosed => "client_closed",
        SideEnded::Replaced => "replaced",
        SideEnded::Alone => "alone",
        SideEnded::Idle => "idle",
        SideEnded::Lifetime => "lifetime",
    }
}

#[derive(Default)]
pub struct PairMetrics {
    seated: AtomicU64,
    datagrams: AtomicU64,
    bytes: AtomicU64,
    dropped: [AtomicU64; 4],
    ended: [AtomicU64; 5],
}

impl PairMetrics {
    pub fn seated(&self) {
        self.seated.fetch_add(1, Relaxed);
    }
    pub fn relayed(&self, bytes: usize) {
        self.datagrams.fetch_add(1, Relaxed);
        self.bytes.fetch_add(bytes as u64, Relaxed);
    }
    pub fn dropped(&self, why: Drop) {
        let i = DROPS.iter().position(|d| *d == why).expect("listed");
        self.dropped[i].fetch_add(1, Relaxed);
    }
    pub fn ended(&self, why: SideEnded) {
        let i = ENDINGS.iter().position(|e| *e == why).expect("listed");
        self.ended[i].fetch_add(1, Relaxed);
    }

    /// The exposition, with `active` sides read from the pair pool (their SSOT).
    pub fn render(&self, active: usize) -> String {
        let mut out = String::new();
        let mut put = |name: &str, help: &str, kind: &str, lines: Vec<(String, u64)>| {
            let _ = writeln!(out, "# HELP {name} {help}\n# TYPE {name} {kind}");
            for (labels, value) in lines {
                let _ = writeln!(out, "{name}{labels} {value}");
            }
        };
        let one = |n: &AtomicU64| vec![(String::new(), n.load(Relaxed))];
        put(
            "edge_pair_sides_active",
            "Pair sides seated now.",
            "gauge",
            vec![(String::new(), active as u64)],
        );
        put(
            "edge_pair_sides_seated_total",
            "Pair sides seated.",
            "counter",
            one(&self.seated),
        );
        put(
            "edge_pair_datagrams_total",
            "Datagrams relayed between pair sides.",
            "counter",
            one(&self.datagrams),
        );
        put(
            "edge_pair_bytes_total",
            "Datagram bytes relayed between pair sides.",
            "counter",
            one(&self.bytes),
        );
        let dropped = DROPS.iter().zip(&self.dropped);
        put(
            "edge_pair_datagrams_dropped_total",
            "Datagrams not relayed, by reason.",
            "counter",
            dropped
                .map(|(d, n)| {
                    (
                        format!("{{reason=\"{}\"}}", drop_label(*d)),
                        n.load(Relaxed),
                    )
                })
                .collect(),
        );
        let ended = ENDINGS.iter().zip(&self.ended);
        put(
            "edge_pair_sides_ended_total",
            "Pair sides ended, by cause.",
            "counter",
            ended
                .map(|(e, n)| {
                    (
                        format!("{{cause=\"{}\"}}", ended_label(*e)),
                        n.load(Relaxed),
                    )
                })
                .collect(),
        );
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_counter_appears_with_its_value() {
        let m = PairMetrics::default();
        m.seated();
        m.relayed(1200);
        m.dropped(Drop::TooLargeForPartner);
        m.dropped(Drop::OverRate);
        m.dropped(Drop::OverRate);
        m.ended(SideEnded::Replaced);
        let text = m.render(2);
        for line in [
            "edge_pair_sides_active 2",
            "edge_pair_sides_seated_total 1",
            "edge_pair_datagrams_total 1",
            "edge_pair_bytes_total 1200",
            "edge_pair_datagrams_dropped_total{reason=\"over_rate\"} 2",
            "edge_pair_datagrams_dropped_total{reason=\"too_large_for_partner\"} 1",
            "edge_pair_datagrams_dropped_total{reason=\"no_partner\"} 0",
            "edge_pair_sides_ended_total{cause=\"replaced\"} 1",
            "edge_pair_sides_ended_total{cause=\"alone\"} 0",
        ] {
            assert!(
                text.lines().any(|l| l == line),
                "missing {line:?} in\n{text}"
            );
        }
    }
}
