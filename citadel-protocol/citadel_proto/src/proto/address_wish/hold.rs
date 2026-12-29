//! What a session holds back while its server has not answered its wish: its own peer signals, in
//! the order they were made. Everything else it sends goes on, and at most [`OVERTAKEN_BY`] of it
//! before they leave unanswered: they are sealed already, and the server refuses a packet that too
//! many sealed after it have overtaken.

use crate::proto::packet::HdpHeader;
use crate::proto::packet_processor::includes::packet_flags;
use crate::proto::remote::Ticket;
use bytes::BytesMut;
use citadel_io::Mutex;
use citadel_pqcrypto::replay_attack_container::HISTORY_LEN;
use std::sync::atomic::{AtomicBool, Ordering};
use zerocopy::Ref;

/// How many packets may pass the first signal that waits. The rest of the server's window is for
/// what is sealed with the same key and leaves by another way, and for what already waits its turn.
pub(super) const OVERTAKEN_BY: u64 = HISTORY_LEN / 4;

#[derive(Default)]
pub(crate) struct SignalHold {
    held: Mutex<Option<Held>>,
    /// Whether anything waits, read first: most packets pass a stream that holds nothing.
    holds: AtomicBool,
}

struct Held {
    until: Ticket,
    signals: Vec<BytesMut>,
    /// How many packets passed since the first of them was sealed.
    overtaken_by: u64,
}

impl SignalHold {
    /// From here on signals wait until [`Self::end`] with `until`; what an earlier hold keeps
    /// waits on.
    pub(crate) fn begin(&self, until: Ticket) {
        let mut held = self.held.lock();
        let (signals, overtaken_by) = held
            .take()
            .map(|held| (held.signals, held.overtaken_by))
            .unwrap_or_default();
        *held = Some(Held {
            until,
            signals,
            overtaken_by,
        });
        self.holds.store(true, Ordering::SeqCst);
    }

    /// `packet`, unless it is a signal and signals wait.
    pub(crate) fn pass(&self, packet: BytesMut) -> Option<BytesMut> {
        if !self.holds.load(Ordering::SeqCst) {
            return Some(packet);
        }
        let mut held = self.held.lock();
        match held.as_mut() {
            Some(held) if is_signal(&packet) => {
                held.signals.push(packet);
                None
            }
            _ => Some(packet),
        }
    }

    /// Something else is about to pass. Once too much has, what waits is handed to `send` first and
    /// no signal waits any more; the answer is still awaited. The server takes the wish up before
    /// any signal after it, so one that leaves unanswered still follows it.
    pub(crate) fn overtaken(&self, send: impl FnMut(BytesMut)) {
        if !self.holds.load(Ordering::SeqCst) {
            return;
        }
        let mut held = self.held.lock();
        let Some(held) = held.as_mut().filter(|held| !held.signals.is_empty()) else {
            return;
        };
        held.overtaken_by += 1;
        if held.overtaken_by >= OVERTAKEN_BY {
            held.signals.drain(..).for_each(send);
            held.overtaken_by = 0;
            self.holds.store(false, Ordering::SeqCst);
        }
    }

    /// Ends the hold that waits on `answered`, handing what waited to `send` before any later
    /// signal passes. False when none waits on it.
    pub(crate) fn end(&self, answered: Ticket, mut send: impl FnMut(BytesMut)) -> bool {
        let mut held = self.held.lock();
        if held.as_ref().is_none_or(|held| held.until != answered) {
            return false;
        }
        held.take()
            .into_iter()
            .flat_map(|held| held.signals)
            .for_each(&mut send);
        self.holds.store(false, Ordering::SeqCst);
        true
    }
}

fn is_signal(packet: &BytesMut) -> bool {
    Ref::<_, HdpHeader>::new_from_prefix(&packet[..]).is_some_and(|(header, _)| {
        header.cmd_primary == packet_flags::cmd::primary::PEER_CMD
            && header.cmd_aux == packet_flags::cmd::aux::peer_cmd::SIGNAL
    })
}
