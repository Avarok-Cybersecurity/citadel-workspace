//! How much each account's ILM may hold, and who hears of what it delivered -- stated here, at
//! the one place an agent ILM is started, because the crate has no defaults.
//!
//! A message goes to every device of the peer's account (`Rosters`), and counts as delivered
//! once the first of them has it (`FirstDevice`): two ticks mean someone can read it. A device
//! that joins the roster gets what is still waiting for the account (`JoinPolicy::PendingOnly`).
//!
//! An outbound message has no lifetime: ILM keeps it until the peer's ILM acknowledges it. A
//! cap refuses a send at the door, where the conversation marks the message failed with a
//! reason (`refusal`), never later and silently.

use super::acks::ReportAcks;
use super::HostIo;
use citadel_internal_service_connector::messenger::WrappedMessage;
use intersession_layer_messaging::{
    Delivery, DeviceDirectory, FirstDevice, JoinPolicy, Numbering, QueueLimits, QueueLimitsError,
    Queues,
};
use std::sync::Arc;
use std::time::Duration;

/// Per peer: the cap the crate hard-coded before it became configuration.
pub(crate) const MAX_PENDING_PER_PEER: usize = 1024;
/// Across all peers, per queue: eight wedged peers' worth.
pub(crate) const MAX_PENDING_TOTAL: usize = 8 * MAX_PENDING_PER_PEER;
/// An arrived message nobody could take for a day is dropped unacknowledged; its sender still
/// holds it and sends it again.
pub(crate) const INBOUND_TTL: Duration = Duration::from_secs(24 * 60 * 60);

pub(crate) fn agent_queues(
    cid: u64,
    io: Arc<dyn HostIo>,
    directory: Arc<dyn DeviceDirectory<WrappedMessage>>,
    numbering: Numbering,
) -> Result<Queues<WrappedMessage>, QueueLimitsError> {
    Ok(Queues {
        limits: QueueLimits::new(MAX_PENDING_PER_PEER, MAX_PENDING_TOTAL, INBOUND_TTL)?,
        on_acknowledged: Arc::new(ReportAcks { cid, io }),
        delivery: Delivery {
            directory,
            policy: Arc::new(FirstDevice),
            join: JoinPolicy::PendingOnly,
        },
        numbering,
    })
}
