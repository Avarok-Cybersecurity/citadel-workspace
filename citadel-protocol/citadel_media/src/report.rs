//! What a receiver tells a sender about its stream: which fragment came last and when, and how
//! much came before it. The sender knows when that fragment left, so it learns how long the line
//! holds what it is given, and what the line loses.
//!
//! Travels as a control message's body: its tag, then the fields, big-endian. An agent that knows
//! no such message ignores it.

use crate::descriptor::TAG_ARRIVAL_REPORT;

/// The length of what follows the tag.
const LEN: usize = 21;

/// Everything in it is the peer's word: a sender checks it against what it sent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ArrivalReport {
    /// The sender's epoch, as its fragments carry it.
    pub epoch: u16,
    /// The fragment that came last.
    pub track: u8,
    pub sequence: u32,
    pub frag_index: u16,
    /// When, in microseconds on the receiver's own clock; wraps.
    pub arrived: u32,
    /// Fragments received since the receiver began, each counted once; wraps.
    pub fragments: u32,
    /// Their bytes; wraps.
    pub bytes: u32,
}

impl ArrivalReport {
    pub fn encode(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(1 + LEN);
        out.push(TAG_ARRIVAL_REPORT);
        out.extend_from_slice(&self.epoch.to_be_bytes());
        out.push(self.track);
        out.extend_from_slice(&self.sequence.to_be_bytes());
        out.extend_from_slice(&self.frag_index.to_be_bytes());
        for counter in [self.arrived, self.fragments, self.bytes] {
            out.extend_from_slice(&counter.to_be_bytes());
        }
        out
    }

    /// `None` for anything but exactly one report.
    pub fn decode(body: &[u8]) -> Option<Self> {
        let [TAG_ARRIVAL_REPORT, fields @ ..] = body else {
            return None;
        };
        let fields: &[u8; LEN] = fields.try_into().ok()?;
        let be32 = |at: usize| {
            u32::from_be_bytes([fields[at], fields[at + 1], fields[at + 2], fields[at + 3]])
        };
        Some(Self {
            epoch: u16::from_be_bytes([fields[0], fields[1]]),
            track: fields[2],
            sequence: be32(3),
            frag_index: u16::from_be_bytes([fields[7], fields[8]]),
            arrived: be32(9),
            fragments: be32(13),
            bytes: be32(17),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const REPORT: ArrivalReport = ArrivalReport {
        epoch: 0x0102,
        track: 3,
        sequence: 0x0405_0607,
        frag_index: 0x0809,
        arrived: 0x0a0b_0c0d,
        fragments: 0x0e0f_1011,
        bytes: 0x1213_1415,
    };

    #[test]
    fn every_field_has_its_place_on_the_wire() {
        let body = REPORT.encode();
        assert_eq!(body[0], TAG_ARRIVAL_REPORT);
        assert_eq!(body[1..], (1..=21).collect::<Vec<u8>>()[..]);
        assert_eq!(ArrivalReport::decode(&body), Some(REPORT));
    }

    #[test]
    fn anything_else_is_no_report() {
        let body = REPORT.encode();
        for len in 0..body.len() {
            assert_eq!(ArrivalReport::decode(&body[..len]), None, "{len} bytes");
        }
        let mut longer = body.clone();
        longer.push(0);
        assert_eq!(ArrivalReport::decode(&longer), None);
        let mut other = body;
        other[0] = TAG_ARRIVAL_REPORT - 1;
        assert_eq!(ArrivalReport::decode(&other), None);
    }
}
