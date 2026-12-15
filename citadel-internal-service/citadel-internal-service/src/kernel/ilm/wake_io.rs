//! The agent's [`WakePort`]: what waits is read from the store ILM retransmits from, and a wake is
//! deposited through the account's device mailbox, which seals it to each verified device of the
//! member (the messenger's `send_group`). A member whose frames are themselves deposited, because
//! no live link reaches it (peer_mailbox.rs), is not woken: each of those deposits is pushed.

use super::acks::{chat_ids, command_bytes};
use super::channel::AgentChannel;
use super::invite_wake::InviteWakes;
use super::peer_mailbox::held_by_mailbox;
use super::roster_io::Rosters;
use super::wake::{Unacked, WakePort, WAKE_BODY, WAKE_TTL_MS};
use super::HostIo;
use crate::kernel::conversations::command::invited_to_group;
use async_trait::async_trait;
use citadel_internal_service_connector::messenger::backend::CitadelWorkspaceBackend;
use citadel_internal_service_connector::messenger::PeerAddress;
use citadel_internal_service_connector::messenger::WrappedMessage;
use intersession_layer_messaging::{
    platform_timestamp_millis, Backend, MessageMetadata, QueueKind, Queued,
};
use std::sync::Arc;

pub(crate) struct AgentWakePort {
    cid: u64,
    io: Arc<dyn HostIo>,
    rosters: Arc<Rosters>,
}

impl AgentWakePort {
    pub(crate) fn new(cid: u64, io: Arc<dyn HostIo>, rosters: Arc<Rosters>) -> Self {
        Self { cid, io, rosters }
    }

    fn store(&self) -> CitadelWorkspaceBackend<AgentChannel> {
        CitadelWorkspaceBackend::with_channel(self.cid, AgentChannel::new(self.io.clone()))
    }
}

const INVITE_WAKES_KEY: &str = "ilm_invite_wakes";

/// The direct messages and group invitations among `rows` that another account has not acknowledged. Frames to this
/// account's own devices reach them through its mailbox, and other traffic (receipts, typing,
/// calls, files) wakes nobody.
pub(crate) fn unacked_messages(cid: u64, rows: &[Queued<WrappedMessage>]) -> Vec<Unacked> {
    rows.iter()
        .filter(|row| row.message.destination_id().cid != cid)
        .filter_map(|row| {
            let invited_to = command_bytes(&row.message).and_then(invited_to_group);
            let is_chat = !chat_ids(std::slice::from_ref(&row.message)).is_empty();
            (is_chat || invited_to.is_some()).then(|| Unacked {
                member: row.message.destination_id().cid,
                queued_at_ms: row.queued_at_ms,
                invited_to,
            })
        })
        .collect()
}

#[async_trait]
impl WakePort for AgentWakePort {
    async fn unacked(&self) -> Result<Vec<Unacked>, String> {
        let rows = self
            .store()
            .get_queued(QueueKind::Outbound)
            .await
            .map_err(|err| format!("{err:?}"))?;
        let linked: Vec<PeerAddress> = self
            .io
            .connected_peers(self.cid)
            .into_iter()
            .map(|(cid, device)| PeerAddress::new(cid, device))
            .collect();
        let listed = self.rosters.peer_devices();
        let mut waiting = unacked_messages(self.cid, &rows);
        waiting.retain(|w| !held_by_mailbox(w.member, &linked, &listed));
        Ok(waiting)
    }

    async fn wake(&self, member: u64) -> Result<(), String> {
        self.io
            .mailbox_deposit(self.cid, member, WAKE_BODY.to_vec(), Some(WAKE_TTL_MS))
            .await
    }

    async fn invite_wakes(&self) -> Result<InviteWakes, String> {
        let kept = self
            .store()
            .load_value(INVITE_WAKES_KEY)
            .await
            .map_err(|err| format!("{err:?}"))?;
        kept.map_or_else(
            || Ok(InviteWakes::default()),
            |bytes| bincode2::deserialize(&bytes).map_err(|err| err.to_string()),
        )
    }

    async fn keep_invite_wakes(&self, wakes: &InviteWakes) -> Result<(), String> {
        let bytes = bincode2::serialize(wakes).map_err(|err| err.to_string())?;
        self.store()
            .store_value(INVITE_WAKES_KEY, &bytes)
            .await
            .map_err(|err| format!("{err:?}"))
    }

    fn now_ms(&self) -> u64 {
        platform_timestamp_millis()
    }
}
