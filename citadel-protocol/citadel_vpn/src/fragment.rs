//! `outbound` and `inbound` (docs/plans/vpn/02-pipelines.md §2.3, 04-data-path.md §4.5): a packet
//! over the path's live budget is split into the fewest equal fragments, at most four; reassembly
//! holds at most 64 packets for at most two seconds, discarding the oldest past either bound.

use bytes::{Bytes, BytesMut};
use std::collections::VecDeque;
use std::time::Duration;

use crate::frame::{Frame, FRAGMENT_HEADER_LEN, MAX_FRAGMENTS};

/// The most packets reassembly holds at once.
pub const REASSEMBLY_PACKETS: usize = 64;
/// How long reassembly holds an incomplete packet.
pub const REASSEMBLY_HOLD: Duration = Duration::from_secs(2);

/// Why a packet was not sent.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum OutboundError {
    /// The budget cannot carry it in [`MAX_FRAGMENTS`]: "this path cannot carry the VPN".
    PathTooNarrow { budget: usize, packet: usize },
}

/// The frames that carry `packet` in datagrams of at most `budget` bytes. `id` names the packet's
/// fragments; the caller advances it per split packet.
pub fn outbound(packet: Bytes, budget: usize, id: u16) -> Result<Vec<Frame>, OutboundError> {
    if packet.len() < budget {
        return Ok(vec![Frame::Packet(packet)]);
    }
    let room = budget.saturating_sub(FRAGMENT_HEADER_LEN);
    let narrow = OutboundError::PathTooNarrow {
        budget,
        packet: packet.len(),
    };
    if room == 0 {
        return Err(narrow);
    }
    let count = packet.len().div_ceil(room);
    if count > MAX_FRAGMENTS as usize {
        return Err(narrow);
    }
    let size = packet.len().div_ceil(count);
    Ok((0..count)
        .map(|i| Frame::Fragment {
            id,
            index: i as u8,
            last: i + 1 == count,
            bytes: packet.slice(i * size..((i + 1) * size).min(packet.len())),
        })
        .collect())
}

struct Partial {
    id: u16,
    first_seen: Duration,
    parts: [Option<Bytes>; MAX_FRAGMENTS as usize],
    count: Option<u8>,
}

/// One stream's reassembly. No clock of its own: each call is handed `now`.
#[derive(Default)]
pub struct Reassembler {
    held: VecDeque<Partial>,
}

impl std::fmt::Debug for Reassembler {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Reassembler")
            .field("held", &self.held.len())
            .finish()
    }
}

impl Reassembler {
    pub fn held(&self) -> usize {
        self.held.len()
    }

    /// The whole packet once its last fragment arrives; `None` meanwhile, or for a fragment that
    /// contradicts what was held (which discards the packet).
    pub fn inbound(&mut self, frame: Frame, now: Duration) -> Option<Bytes> {
        let (id, index, last, bytes) = match frame {
            Frame::Packet(bytes) => return Some(bytes),
            Frame::Fragment {
                id,
                index,
                last,
                bytes,
            } => (id, index, last, bytes),
            _ => return None,
        };
        self.held
            .retain(|p| now.saturating_sub(p.first_seen) < REASSEMBLY_HOLD);
        let at = match self.held.iter().position(|p| p.id == id) {
            Some(at) => at,
            None => {
                if self.held.len() == REASSEMBLY_PACKETS {
                    self.held.pop_front();
                }
                self.held.push_back(Partial {
                    id,
                    first_seen: now,
                    parts: Default::default(),
                    count: None,
                });
                self.held.len() - 1
            }
        };
        let partial = &mut self.held[at];
        let slot = &mut partial.parts[index as usize];
        let contradicts = slot.is_some()
            || (last && partial.count.is_some())
            || partial.count.is_some_and(|c| index >= c);
        if contradicts {
            self.held.remove(at);
            return None;
        }
        *slot = Some(bytes);
        if last {
            partial.count = Some(index + 1);
        }
        let count = partial.count? as usize;
        if partial.parts[count..].iter().any(Option::is_some) {
            self.held.remove(at);
            return None;
        }
        if partial.parts[..count].iter().any(Option::is_none) {
            return None;
        }
        let partial = self.held.remove(at)?;
        let mut out = BytesMut::new();
        for part in partial.parts.into_iter().take(count).flatten() {
            out.extend_from_slice(&part);
        }
        Some(out.freeze())
    }
}
