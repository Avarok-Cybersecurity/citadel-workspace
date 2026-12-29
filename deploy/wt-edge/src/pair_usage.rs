//! Bytes relayed between pair sides, by the workspace tag their tokens carry: what the relay's
//! usage report (deploy/turn server/wt-edge-ops.py) posts, so the tenant Worker counts pair traffic
//! against the workspace's relay allowance. Totals since `started`, never reset: the reporter
//! posts the growth, and a new `started` tells it the edge ran again from zero.
//!
//! A tag is the opaque daily name of one workspace (pair_token.rs), so this holds one entry per
//! workspace per day for as long as the edge runs.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::sync::Mutex;

pub struct PairUsage {
    started: u64,
    by_tag: Mutex<BTreeMap<[u8; 12], u64>>,
}

impl PairUsage {
    /// Counting from `started`, Unix seconds.
    pub fn new(started: u64) -> Self {
        Self {
            started,
            by_tag: Mutex::new(BTreeMap::new()),
        }
    }

    pub fn relayed(&self, tag: [u8; 12], bytes: usize) {
        let mut by_tag = self.by_tag.lock().expect("pair usage poisoned by a panic");
        *by_tag.entry(tag).or_default() += bytes as u64;
    }

    /// `{"started":<unix seconds>,"tags":{"<24 hex>":<bytes>,...}}`.
    pub fn render(&self) -> String {
        let by_tag = self.by_tag.lock().expect("pair usage poisoned by a panic");
        let mut out = format!("{{\"started\":{},\"tags\":{{", self.started);
        for (i, (tag, bytes)) in by_tag.iter().enumerate() {
            let comma = if i == 0 { "" } else { "," };
            let hex: String = tag.iter().map(|b| format!("{b:02x}")).collect();
            let _ = write!(out, "{comma}\"{hex}\":{bytes}");
        }
        out.push_str("}}");
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn totals_grow_per_tag_and_render_as_json() {
        let usage = PairUsage::new(1_800_000_000);
        assert_eq!(usage.render(), r#"{"started":1800000000,"tags":{}}"#);
        usage.relayed([1; 12], 1200);
        usage.relayed([0xab; 12], 7);
        usage.relayed([1; 12], 800);
        assert_eq!(
            usage.render(),
            r#"{"started":1800000000,"tags":{"010101010101010101010101":2000,"abababababababababababab":7}}"#
        );
    }
}
