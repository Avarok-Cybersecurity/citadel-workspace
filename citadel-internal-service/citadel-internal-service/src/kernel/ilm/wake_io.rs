//! The agent's [`WakePort`]: what waits is read from the store ILM retransmits from, and a wake is
//! deposited through the account's device mailbox, which seals it to each verified device of the
//! member (the messenger's `send_group`).

use super::acks::chat_ids;
use super::channel::AgentChannel;
use super::wake::{Unacked, WakePort, WAKE_BODY, WAKE_TTL_MS};
use super::HostIo;
use async_trait::async_trait;
use citadel_internal_service_connector::messenger::backend::CitadelWorkspaceBackend;
use citadel_internal_service_connector::messenger::WrappedMessage;
use intersession_layer_messaging::{
    platform_timestamp_millis, Backend, MessageMetadata, QueueKind, Queued,
};
use std::sync::Arc;

pub(crate) struct AgentWakePort {
    cid: u64,
    io: Arc<dyn HostIo>,
}

impl AgentWakePort {
    pub(crate) fn new(cid: u64, io: Arc<dyn HostIo>) -> Self {
        Self { cid, io }
    }
}

/// The direct messages among `rows` that another account has not acknowledged. Frames to this
/// account's own devices reach them through its mailbox, and traffic that is not a chat message
/// (receipts, typing, calls, files) wakes nobody.
pub(crate) fn unacked_messages(cid: u64, rows: &[Queued<WrappedMessage>]) -> Vec<Unacked> {
    rows.iter()
        .filter(|row| row.message.destination_id().cid != cid)
        .filter(|row| !chat_ids(std::slice::from_ref(&row.message)).is_empty())
        .map(|row| Unacked {
            member: row.message.destination_id().cid,
            queued_at_ms: row.queued_at_ms,
        })
        .collect()
}

#[async_trait]
impl WakePort for AgentWakePort {
    async fn unacked(&self) -> Result<Vec<Unacked>, String> {
        let backend =
            CitadelWorkspaceBackend::with_channel(self.cid, AgentChannel::new(self.io.clone()));
        let rows = backend
            .get_queued(QueueKind::Outbound)
            .await
            .map_err(|err| format!("{err:?}"))?;
        Ok(unacked_messages(self.cid, &rows))
    }

    async fn wake(&self, member: u64) -> Result<(), String> {
        self.io
            .mailbox_deposit(self.cid, member, WAKE_BODY.to_vec(), Some(WAKE_TTL_MS))
            .await
    }

    fn now_ms(&self) -> u64 {
        platform_timestamp_millis()
    }
}
