//! The channel constructors and the writer's end of a stream's outbound queue
//! ([`super::OutboundPrimaryStreamSender`] is the sending end).

use super::OutboundPrimaryStreamSender;
use crate::proto::outbound_budget::{Class, OutboundBudget, STREAM_FLOW_WINDOW_BYTES};
use crate::proto::outbound_sender::{unbounded, OutboundPacket, UnboundedReceiver};
use crate::proto::outbound_total::OutboundTotal;
use citadel_io::tokio_stream::wrappers::UnboundedReceiverStream;
use futures::task::{Context, Poll};
use futures::Stream;
use std::pin::Pin;
use std::sync::Arc;

/// The channel of a peer-facing stream, whose queue holds at most `limit` bytes, and whose bytes
/// also count against the node's `total`, when it has one. Its flow window is
/// [`STREAM_FLOW_WINDOW_BYTES`].
pub(crate) fn budgeted_primary_channel(
    limit: usize,
    total: Option<Arc<OutboundTotal>>,
) -> (OutboundPrimaryStreamSender, OutboundPrimaryStreamReceiver) {
    windowed_primary_channel(limit, STREAM_FLOW_WINDOW_BYTES, total)
}

/// [`budgeted_primary_channel`] with a flow window of `window` bytes.
pub(crate) fn windowed_primary_channel(
    limit: usize,
    window: usize,
    total: Option<Arc<OutboundTotal>>,
) -> (OutboundPrimaryStreamSender, OutboundPrimaryStreamReceiver) {
    let (control, control_rx) = unbounded();
    let (bulk, bulk_rx) = unbounded();
    let budget = match total {
        Some(total) => OutboundBudget::within(limit, window, total),
        None => OutboundBudget::new(limit, window),
    };
    (
        OutboundPrimaryStreamSender {
            control,
            bulk: Some(bulk),
            budget: Some(budget.clone()),
        },
        OutboundPrimaryStreamReceiver(BudgetedReceiver {
            control: UnboundedReceiverStream::new(control_rx),
            bulk: Some(UnboundedReceiverStream::new(bulk_rx)),
            budget: Some(budget),
            cut: false,
        }),
    )
}

pub struct OutboundPrimaryStreamReceiver(pub BudgetedReceiver);

impl From<UnboundedReceiver<OutboundPacket>> for OutboundPrimaryStreamReceiver {
    fn from(inner: UnboundedReceiver<OutboundPacket>) -> Self {
        Self(BudgetedReceiver {
            control: UnboundedReceiverStream::new(inner),
            bulk: None,
            budget: None,
            cut: false,
        })
    }
}

/// The writer's end of a stream's queue. It takes a file payload packet only when no other packet
/// waits, returns each packet's bytes to the budget as it takes them, and ends once the budget is
/// exhausted.
pub struct BudgetedReceiver {
    control: UnboundedReceiverStream<OutboundPacket>,
    bulk: Option<UnboundedReceiverStream<OutboundPacket>>,
    budget: Option<Arc<OutboundBudget>>,
    /// A cutover was reached: the writer reading now reads nothing more ([`OutboundPacket::Cutover`]).
    cut: bool,
}

impl BudgetedReceiver {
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
        &self,
        next: Poll<Option<OutboundPacket>>,
        class: Class,
    ) -> Poll<Option<OutboundPacket>> {
        if let (Poll::Ready(Some(packet)), Some(budget)) = (&next, &self.budget) {
            budget.release(packet.body_len(), class);
        }
        next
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
        let control = Pin::new(&mut self.control).poll_next(cx);
        if control.is_ready() {
            // A closed control queue means every sender is gone; both queues close together.
            return self.took(control, Class::Control);
        }
        let bulk = match self.bulk.as_mut() {
            // A closed bulk queue waits on the control queue's end.
            Some(bulk) => match Pin::new(bulk).poll_next(cx) {
                Poll::Ready(None) => Poll::Pending,
                next => next,
            },
            None => Poll::Pending,
        };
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
