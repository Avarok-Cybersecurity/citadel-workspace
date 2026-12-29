//! What came of the peer's stream, as this end tells the peer (`ArrivalReport`). No clock is here.

use citadel_sdk::citadel_media::wire::{parse, WireMessage};
use citadel_sdk::citadel_media::{ArrivalReport, MediaInstant, ReassembleOutcome};

/// The peer is told this often while something comes.
const EVERY_MICROS: u64 = 100_000;
/// The same while the call is new: the peer does not know yet what the line takes.
const AT_FIRST_MICROS: u64 = 50_000;
const NEW_FOR_MICROS: u64 = 3_000_000;

#[derive(Default)]
pub struct Arrivals {
    fragments: u32,
    bytes: u32,
    first: Option<MediaInstant>,
    told: Option<MediaInstant>,
}

impl Arrivals {
    /// `datagram` came, and `outcome` is what it was. The report that is due with it, if one is:
    /// only a fragment that had not come before counts.
    pub fn saw(
        &mut self,
        outcome: &ReassembleOutcome,
        datagram: &[u8],
        now: MediaInstant,
    ) -> Option<ArrivalReport> {
        let (ReassembleOutcome::Complete(_) | ReassembleOutcome::Partial { .. }) = outcome else {
            return None;
        };
        let Ok(WireMessage::Fragment { header, .. }) = parse(datagram) else {
            return None;
        };
        self.fragments = self.fragments.wrapping_add(1);
        self.bytes = self.bytes.wrapping_add(datagram.len() as u32);
        let first = *self.first.get_or_insert(now);
        let every = match now.micros_since(first) < NEW_FOR_MICROS {
            true => AT_FIRST_MICROS,
            false => EVERY_MICROS,
        };
        if self.told.is_some_and(|told| now.micros_since(told) < every) {
            return None;
        }
        self.told = Some(now);
        Some(ArrivalReport {
            epoch: header.epoch,
            track: header.frame.track.0,
            sequence: header.frame.sequence,
            frag_index: header.frag_index,
            arrived: now.as_micros() as u32,
            fragments: self.fragments,
            bytes: self.bytes,
        })
    }
}
