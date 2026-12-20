//! The writer's end of a stream's outbound queue (see [`crate::proto::outbound_primary`]).
//!
//! A control packet (a message, an acknowledgement) is taken before any file payload, so a
//! message never waits behind a file queued here. That order alone would let a steady run of
//! control packets hold file payload back for as long as the run lasts, so file payload is also
//! given a turn ([`Turns`]): once [`CONTROL_RUN_BYTES`] of control have been taken since file
//! payload last was, up to [`BULK_TURN_BYTES`] of it go next. A turn is kept until file payload
//! takes it: a queue that polls empty may only be out of tokio's budget, not out of packets. File payload then gets at
//! least a fifth of the link however much control there is, and a message waits behind at most
//! one turn of it.

use crate::proto::outbound_budget::{Class, OutboundBudget};
use crate::proto::outbound_sender::OutboundPacket;
use citadel_io::tokio_stream::wrappers::UnboundedReceiverStream;
use futures::task::{Context, Poll};
use futures::Stream;
use std::pin::Pin;
use std::sync::Arc;

/// Control bytes taken since file payload last was, before file payload gets a turn.
pub(crate) const CONTROL_RUN_BYTES: usize = 256 * 1024;
/// How many bytes of file payload a turn takes: what a message may wait behind once a turn has
/// begun.
pub(crate) const BULK_TURN_BYTES: usize = 64 * 1024;

/// Whose turn it is between a stream's two queues. Pure: [`BudgetedReceiver`] reports what it
/// took and asks whether file payload is due.
#[derive(Default, Debug)]
pub(crate) struct Turns {
    control_run: usize,
    bulk_turn_left: usize,
}

impl Turns {
    /// True while file payload has a turn to take.
    pub(crate) fn bulk_due(&self) -> bool {
        self.bulk_turn_left > 0
    }

    pub(crate) fn took_control(&mut self, len: usize) {
        self.control_run = self.control_run.saturating_add(len);
        if self.control_run >= CONTROL_RUN_BYTES {
            self.control_run = 0;
            self.bulk_turn_left = BULK_TURN_BYTES;
        }
    }

    /// File payload was taken: the run of control it waited behind is over.
    pub(crate) fn took_bulk(&mut self, len: usize) {
        self.control_run = 0;
        self.bulk_turn_left = self.bulk_turn_left.saturating_sub(len);
    }
}

/// The writer's end of a stream's queue. It takes a file payload packet when no other packet
/// waits, or when it is file payload's turn (see [`Turns`]), returns each packet's bytes to the
/// budget as it takes them, and ends once the budget is exhausted.
pub struct BudgetedReceiver {
    control: UnboundedReceiverStream<OutboundPacket>,
    bulk: Option<UnboundedReceiverStream<OutboundPacket>>,
    budget: Option<Arc<OutboundBudget>>,
    turns: Turns,
    /// A cutover was reached: the writer reading now reads nothing more ([`OutboundPacket::Cutover`]).
    cut: bool,
}

impl BudgetedReceiver {
    pub(crate) fn new(
        control: UnboundedReceiverStream<OutboundPacket>,
        bulk: Option<UnboundedReceiverStream<OutboundPacket>>,
        budget: Option<Arc<OutboundBudget>>,
    ) -> Self {
        Self {
            control,
            bulk,
            budget,
            turns: Turns::default(),
            cut: false,
        }
    }

    /// A new writer takes the queue: what follows a cutover is its to read.
    pub(crate) fn reopen(&mut self) {
        self.cut = false;
    }

    /// The link's own packets, met between two frames: a cutover ends the writer's read; a
    /// rewind reads its frames from the journal now, in the writer's order. `None`: read on.
    fn between_frames(&mut self, packet: OutboundPacket) -> Option<Poll<Option<OutboundPacket>>> {
        match packet {
            OutboundPacket::Cutover(reached) if reached.is_closed() => None,
            OutboundPacket::Cutover(reached) => {
                let _ = reached.send(());
                self.cut = true;
                Some(Poll::Ready(None))
            }
            OutboundPacket::Rewind(mut rewind) => {
                rewind.resolve();
                Some(Poll::Ready(Some(OutboundPacket::Rewind(rewind))))
            }
            packet => Some(Poll::Ready(Some(packet))),
        }
    }

    fn took(
        &mut self,
        next: Poll<Option<OutboundPacket>>,
        class: Class,
    ) -> Poll<Option<OutboundPacket>> {
        if let Poll::Ready(Some(packet)) = &next {
            let len = packet.body_len();
            match class {
                Class::Control => self.turns.took_control(len),
                Class::Bulk => self.turns.took_bulk(len),
            }
            if let Some(budget) = &self.budget {
                budget.release(len, class);
            }
        }
        next
    }

    /// The next file payload packet, or pending. A closed bulk queue waits on the control
    /// queue's end.
    fn poll_bulk(&mut self, cx: &mut Context<'_>) -> Poll<Option<OutboundPacket>> {
        match self.bulk.as_mut() {
            Some(bulk) => match Pin::new(bulk).poll_next(cx) {
                Poll::Ready(None) => Poll::Pending,
                next => next,
            },
            None => Poll::Pending,
        }
    }
}

impl Stream for BudgetedReceiver {
    type Item = OutboundPacket;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        loop {
            let next = self.poll_queues(cx);
            let Poll::Ready(Some(packet)) = next else {
                return next;
            };
            if let Some(next) = self.between_frames(packet) {
                return next;
            }
        }
    }
}

impl BudgetedReceiver {
    fn poll_queues(&mut self, cx: &mut Context<'_>) -> Poll<Option<OutboundPacket>> {
        if self.cut || self.budget.as_ref().is_some_and(|b| b.is_exhausted()) {
            return Poll::Ready(None);
        }
        if self.turns.bulk_due() {
            let bulk = self.poll_bulk(cx);
            if bulk.is_ready() {
                return self.took(bulk, Class::Bulk);
            }
        }
        let control = Pin::new(&mut self.control).poll_next(cx);
        if control.is_ready() {
            // A closed control queue means every sender is gone; both queues close together.
            return self.took(control, Class::Control);
        }
        let bulk = self.poll_bulk(cx);
        self.took(bulk, Class::Bulk)
    }
}

/// A writer's end that goes returns what is still queued to its budget, which a node-wide total
/// would otherwise go on counting.
impl Drop for BudgetedReceiver {
    fn drop(&mut self) {
        let Some(budget) = self.budget.clone() else {
            return;
        };
        let queues = std::iter::once((&mut self.control, Class::Control))
            .chain(self.bulk.as_mut().map(|bulk| (bulk, Class::Bulk)));
        for (queue, class) in queues {
            queue.close();
            while let Ok(packet) = queue.as_mut().try_recv() {
                budget.release(packet.body_len(), class);
            }
        }
    }
}
