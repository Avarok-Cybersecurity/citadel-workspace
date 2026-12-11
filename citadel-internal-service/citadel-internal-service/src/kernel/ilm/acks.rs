//! What the account's ILM tells it was delivered: the only source of "delivered" (two ticks) for
//! a chat message. ILM reports a message once its first device of the peer's account has it
//! (`FirstDevice`), before letting anything go, so a report the store could not take is made
//! again (`AckReport`); the conversation store's status ladder makes a repeat harmless.

use super::HostIo;
use crate::kernel::conversations::acknowledged::chat_message_id;
use citadel_internal_service_connector::messenger::WrappedMessage;
use citadel_internal_service_types::{InternalServicePayload, InternalServiceRequest};
use intersession_layer_messaging::{AckReport, MessageMetadata};
use std::sync::Arc;

pub(crate) struct ReportAcks {
    pub cid: u64,
    pub io: Arc<dyn HostIo>,
}

/// What the peer's windows read of `message`, if it carries anything for them.
pub(super) fn command_bytes(message: &WrappedMessage) -> Option<&[u8]> {
    match message.contents() {
        InternalServicePayload::Request(InternalServiceRequest::Message { message, .. }) => {
            Some(message)
        }
        _ => None,
    }
}

/// The chat message ids among `messages`; other traffic (receipts, RE-VFS, calls) has none.
pub(crate) fn chat_ids(messages: &[WrappedMessage]) -> Vec<String> {
    messages
        .iter()
        .filter_map(|m| chat_message_id(command_bytes(m)?))
        .collect()
}

#[async_trait::async_trait]
impl AckReport<WrappedMessage> for ReportAcks {
    async fn delivered(&self, account: u64, messages: &[WrappedMessage]) -> Result<(), String> {
        let ids = chat_ids(messages);
        if ids.is_empty() {
            return Ok(());
        }
        self.io.acknowledged(self.cid, account, ids).await
    }
}
