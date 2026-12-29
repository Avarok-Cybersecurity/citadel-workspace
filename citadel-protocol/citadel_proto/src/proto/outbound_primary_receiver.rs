//! The channel constructors of a stream's outbound queue ([`super::OutboundPrimaryStreamSender`]
//! is the sending end; [`BudgetedReceiver`] the writer's).

use super::OutboundPrimaryStreamSender;
use crate::proto::outbound_budget::{OutboundBudget, STREAM_FLOW_WINDOW_BYTES};
use crate::proto::outbound_receiver::BudgetedReceiver;
use crate::proto::outbound_sender::{unbounded, OutboundPacket, UnboundedReceiver};
use crate::proto::outbound_total::OutboundTotal;
use citadel_io::tokio_stream::wrappers::UnboundedReceiverStream;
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
            ends_with_reply: Arc::default(),
            signals: Arc::default(),
        },
        OutboundPrimaryStreamReceiver(BudgetedReceiver::new(
            UnboundedReceiverStream::new(control_rx),
            Some(UnboundedReceiverStream::new(bulk_rx)),
            Some(budget),
        )),
    )
}

pub struct OutboundPrimaryStreamReceiver(pub BudgetedReceiver);

impl From<UnboundedReceiver<OutboundPacket>> for OutboundPrimaryStreamReceiver {
    fn from(inner: UnboundedReceiver<OutboundPacket>) -> Self {
        Self(BudgetedReceiver::new(
            UnboundedReceiverStream::new(inner),
            None,
            None,
        ))
    }
}
