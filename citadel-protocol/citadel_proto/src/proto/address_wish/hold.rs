//! What a session holds back while its server has not answered its wish: its own peer signals, in
//! the order they were made. Everything else it sends goes on.

use crate::proto::packet::HdpHeader;
use crate::proto::packet_processor::includes::packet_flags;
use crate::proto::remote::Ticket;
use bytes::BytesMut;
use citadel_io::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use zerocopy::Ref;

#[derive(Default)]
pub(crate) struct SignalHold {
    held: Mutex<Option<Held>>,
    /// Whether anything waits, read first: most packets pass a stream that holds nothing.
    holds: AtomicBool,
}

struct Held {
    until: Ticket,
    signals: Vec<BytesMut>,
}

impl SignalHold {
    /// From here on signals wait until [`Self::end`] with `until`; what an earlier hold keeps
    /// waits on.
    pub(crate) fn begin(&self, until: Ticket) {
        let mut held = self.held.lock();
        let signals = held.take().map(|held| held.signals).unwrap_or_default();
        *held = Some(Held { until, signals });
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
