//! The outbound queue of one stream: a session's primary stream, a direct P2P stream, or a
//! node-local relay. A peer-facing stream's queue carries an [`OutboundBudget`], and is two
//! queues: file payload waits in its own, which the writer takes from when nothing else waits or
//! when its turn comes (see [`crate::proto::outbound_receiver::BudgetedReceiver`]), so a message or an acknowledgement waits behind
//! at most one turn of a file (see [`Class`]).

use crate::proto::address_wish::hold::SignalHold;
use crate::proto::outbound_budget::{Class, OutboundBudget};
use crate::proto::outbound_sender::{OutboundPacket, SendError, UnboundedSender};
use crate::proto::remote::Ticket;
use bytes::{Bytes, BytesMut};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

#[path = "outbound_primary_receiver.rs"]
mod receiver;
pub(crate) use receiver::budgeted_primary_channel;
#[cfg(test)]
pub(crate) use receiver::windowed_primary_channel;
pub use receiver::OutboundPrimaryStreamReceiver;

/// A stream's outbound queue: with a budget (see [`OutboundBudget`]) and a queue for file
/// payload for a peer-facing stream, with neither for a node-local queue, whose one queue takes
/// both classes.
#[derive(Clone)]
pub struct OutboundPrimaryStreamSender {
    control: UnboundedSender<OutboundPacket>,
    bulk: Option<UnboundedSender<OutboundPacket>>,
    budget: Option<Arc<OutboundBudget>>,
    /// Set once a session's last reply is queued: the stream's end then finishes its writer
    /// rather than stopping it (`link::writer_task`).
    ends_with_reply: Arc<AtomicBool>,
    signals: Arc<SignalHold>,
}

impl OutboundPrimaryStreamSender {
    /// True once the stream's writer is gone: nothing sent now would leave.
    #[inline]
    pub fn is_closed(&self) -> bool {
        self.control.0.is_closed()
    }

    #[inline]
    pub fn unbounded_send(&self, item: bytes::BytesMut) -> Result<(), SendError<OutboundPacket>> {
        match self.signals.pass(item) {
            Some(item) => self.send_past_hold(item),
            None => Ok(()),
        }
    }

    pub(crate) fn send_past_hold(&self, item: BytesMut) -> Result<(), SendError<OutboundPacket>> {
        self.send(OutboundPacket::Contiguous(item), Class::Control)
    }

    /// Peer signals wait from here on, until the server's answer to `ticket`
    /// ([`Self::end_signal_hold`]); see `proto::address_wish`.
    pub(crate) fn hold_signals(&self, ticket: Ticket) {
        self.signals.begin(ticket);
    }

    fn queue_signal(&self, packet: BytesMut) -> Result<(), SendError<OutboundPacket>> {
        self.queue(OutboundPacket::Contiguous(packet), Class::Control)
    }

    /// Whether signals waited on `ticket`: they are queued now.
    pub(crate) fn end_signal_hold(&self, ticket: Ticket) -> bool {
        // A stream whose writer is gone takes nothing any more.
        self.signals
            .end(ticket, |packet| drop(self.queue_signal(packet)))
    }

    /// Queues a file payload packet this node relays: it waits behind every other packet.
    #[inline]
    pub(crate) fn relay_file_payload(
        &self,
        packet: BytesMut,
    ) -> Result<(), SendError<OutboundPacket>> {
        self.send(OutboundPacket::Contiguous(packet), Class::Bulk)
    }

    /// Runs `settle`, then queues `packet`, which announces what `settle` did: whoever receives it
    /// may act on it at once, from another thread. Not run for a stream whose writer is gone.
    pub(crate) fn send_once_settled<T>(
        &self,
        packet: BytesMut,
        settle: impl FnOnce() -> T,
    ) -> Result<T, SendError<OutboundPacket>> {
        if self.is_closed() {
            return Err(SendError(OutboundPacket::Contiguous(packet)));
        }
        let settled = settle();
        self.unbounded_send(packet)?;
        Ok(settled)
    }

    /// Queues a file payload packet, whose header and payload are sent as two buffers via vectored
    /// I/O, eliminating the copy that materializing a single contiguous packet would require. It
    /// waits behind every other packet.
    #[inline]
    pub fn send_file_payload(
        &self,
        header: BytesMut,
        payload: Bytes,
    ) -> Result<(), SendError<OutboundPacket>> {
        self.send(OutboundPacket::Split { header, payload }, Class::Bulk)
    }

    /// Queues a frame of the link's own, written as it is ([`OutboundPacket::Raw`]).
    pub(crate) fn send_raw_frame(&self, frame: Bytes) -> Result<(), SendError<OutboundPacket>> {
        self.send(OutboundPacket::Raw(frame), Class::Control)
    }

    /// Queues a cutover: the writer reading it ends its stream there ([`OutboundPacket::Cutover`]).
    pub(crate) fn send_cutover(
        &self,
        reached: citadel_io::tokio::sync::oneshot::Sender<()>,
    ) -> Result<(), SendError<OutboundPacket>> {
        self.send(OutboundPacket::Cutover(reached), Class::Control)
    }

    /// Queues a rewind's mark and resend ([`OutboundPacket::Rewind`]).
    pub(crate) fn send_rewind(
        &self,
        rewind: crate::proto::link::rewind::Rewind,
    ) -> Result<(), SendError<OutboundPacket>> {
        self.send(OutboundPacket::Rewind(rewind), Class::Control)
    }

    /// Queue a flush-barrier: the writer flushes everything queued before this marker, then signals
    /// `ack`. See [`OutboundPacket::Flush`].
    #[inline]
    pub(crate) fn send_flush(
        &self,
        ack: citadel_io::tokio::sync::oneshot::Sender<()>,
    ) -> Result<(), SendError<OutboundPacket>> {
        self.send(OutboundPacket::Flush(ack), Class::Control)
    }

    /// Queue `packet`, then wait until the writer has flushed it to the socket. A session that
    /// ends once it has replied awaits this before it reads as ending: from then on its tasks
    /// may stop and drop the writer with the reply still queued. Resolves early when the writer
    /// is gone, since nothing queued would leave then.
    pub async fn send_and_flush(&self, packet: BytesMut) -> Result<(), SendError<OutboundPacket>> {
        let (ack_tx, ack_rx) = citadel_io::tokio::sync::oneshot::channel();
        self.unbounded_send(packet)?;
        self.send_flush(ack_tx)?;
        // Err: the writer dropped the barrier unflushed, so its stream has ended.
        let _ = ack_rx.await;
        Ok(())
    }

    /// [`Self::send_and_flush`] for the last thing a session says before it ends, marking the
    /// queue so that the stream's end writes it even if this wait gives up first.
    pub(crate) async fn send_final(
        &self,
        packet: BytesMut,
    ) -> Result<(), SendError<OutboundPacket>> {
        self.ends_with_reply.store(true, Ordering::Release);
        self.send_and_flush(packet).await
    }

    /// Whether a last reply was queued ([`Self::send_final`]); clears the mark.
    pub(crate) fn take_ends_with_reply(&self) -> bool {
        self.ends_with_reply.swap(false, Ordering::AcqRel)
    }

    /// Waits until the writer has flushed everything queued before this call. False when the
    /// writer is gone, which leaves what was queued unsent.
    pub async fn flushed(&self) -> bool {
        let (ack_tx, ack_rx) = citadel_io::tokio::sync::oneshot::channel();
        self.send_flush(ack_tx).is_ok() && ack_rx.await.is_ok()
    }

    fn send(&self, packet: OutboundPacket, class: Class) -> Result<(), SendError<OutboundPacket>> {
        self.signals
            .overtaken(|signal| drop(self.queue_signal(signal)));
        self.queue(packet, class)
    }

    fn queue(&self, packet: OutboundPacket, class: Class) -> Result<(), SendError<OutboundPacket>> {
        let len = packet.body_len();
        if let Some(budget) = &self.budget {
            if !budget.admit(len, class) {
                return Err(SendError(packet));
            }
        }
        let queue = match (class, &self.bulk) {
            (Class::Bulk, Some(bulk)) => bulk,
            _ => &self.control,
        };
        queue.unbounded_send(packet).inspect_err(|_| {
            // The writer is gone: these bytes will never be taken.
            if let Some(budget) = &self.budget {
                budget.release(len, class);
            }
        })
    }

    /// Waits until the stream's queue is within its flow window (see
    /// [`OutboundBudget::room`]). A node-local queue has no window and never waits. False once
    /// the stream is over.
    pub(crate) async fn room(&self) -> bool {
        match &self.budget {
            Some(budget) => budget.room().await,
            None => true,
        }
    }

    #[cfg(test)]
    pub(crate) fn budget(&self) -> Option<&OutboundBudget> {
        self.budget.as_deref()
    }
}

impl From<UnboundedSender<OutboundPacket>> for OutboundPrimaryStreamSender {
    fn from(inner: UnboundedSender<OutboundPacket>) -> Self {
        Self {
            control: inner,
            bulk: None,
            budget: None,
            ends_with_reply: Arc::default(),
            signals: Arc::default(),
        }
    }
}
