//! The agent's side of [`HostIo`].

use super::{HostIo, MailboxCopy};
use crate::kernel::apps_io::IhttpDelivered;
use crate::kernel::conversations::ConversationIo;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_connector::messenger::CompressionHint;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, MessageNotification, SecurityLevel,
};
use citadel_sdk::prelude::Ratchet;
use citadel_user::device_cert::DeviceId;
use futures::future::BoxFuture;
use intersession_layer_messaging::QueueKind;
use uuid::Uuid;

impl<T, R> HostIo for CitadelWorkspaceService<T, R>
where
    T: IOInterface + Sync,
    R: Ratchet,
{
    fn local_db(
        &self,
        request: InternalServiceRequest,
    ) -> BoxFuture<'static, InternalServiceResponse> {
        let this = self.clone();
        Box::pin(async move { crate::kernel::requests::answer_local_db(&this, request).await })
    }

    fn send_frame(
        &self,
        request: InternalServiceRequest,
    ) -> BoxFuture<'static, Result<(), String>> {
        let this = self.clone();
        Box::pin(async move {
            // The same path a browser's `Message` takes, minus the gate: this is
            // the account's own ILM sending as the account.
            match crate::kernel::requests::send_message(&this, Uuid::nil(), request).await {
                Some(InternalServiceResponse::MessageSendSuccess(_)) => Ok(()),
                Some(InternalServiceResponse::MessageSendFailure(failure)) => Err(failure.message),
                other => Err(format!("unexpected answer to an ILM frame: {other:?}")),
            }
        })
    }

    fn connected_peers(&self, cid: u64) -> Vec<(u64, DeviceId)> {
        self.server_connection_map
            .read()
            .get(&cid)
            .map(|conn| {
                conn.peers
                    .iter()
                    .map(|(peer_cid, peer)| (*peer_cid, peer.device))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// A hosted account's delivered messages go to its conversation store,
    /// which stores, acknowledges and announces them -- with or without a
    /// window open (kernel/conversations).
    fn deliver(&self, cid: u64, notification: MessageNotification) -> BoxFuture<'static, bool> {
        let this = self.clone();
        Box::pin(async move {
            debug_assert_eq!(notification.cid, cid);
            // Internal HTTP is the app hosts', never the conversation store's.
            match this.deliver_ihttp(notification) {
                Ok(IhttpDelivered::Consumed) => true,
                Ok(IhttpDelivered::Refused { peer_cid, answer }) => {
                    // Sent from a task of its own: this runs inside ILM's delivery, and
                    // queueing a send on the same ILM here would wait on itself.
                    if let Some(host) = this.ilm_hosts.get(cid) {
                        drop(crate::rt::spawn(async move {
                            let sent = host
                                .send(
                                    peer_cid,
                                    Uuid::new_v4(),
                                    answer,
                                    SecurityLevel::Standard,
                                    Some(CompressionHint::Opaque),
                                )
                                .await;
                            if let Err(why) = sent {
                                citadel_sdk::logging::warn!(target: "citadel", "[IHTTP] {cid}: the refusal for {peer_cid} was not queued: {why}");
                            }
                        }));
                    }
                    true
                }
                Err(notification) => this.conversations.delivered(&this, notification).await,
            }
        })
    }

    fn acknowledged(
        &self,
        cid: u64,
        peer_cid: u64,
        message_ids: Vec<String>,
    ) -> BoxFuture<'static, Result<(), String>> {
        let this = self.clone();
        Box::pin(async move {
            this.conversations
                .acknowledged(&this, cid, peer_cid, &message_ids)
                .await
                .map_err(|e| e.to_string())
        })
    }

    fn admitted_devices(
        &self,
        cid: u64,
        of: u64,
    ) -> BoxFuture<'static, Result<Vec<DeviceId>, String>> {
        let this = self.clone();
        Box::pin(async move { this.admitted_devices(cid, of).await })
    }

    fn set_aside(&self, cid: u64, queue: QueueKind, peer_cid: Option<u64>) {
        let name = peer_cid.and_then(|peer| ConversationIo::peer_username(self, cid, peer));
        if let Some(failure) = super::set_aside::undelivered_notice(cid, queue, name) {
            let windows = ConversationIo::publish(
                self,
                cid,
                InternalServiceResponse::MessageSendFailure(failure),
            );
            citadel_sdk::logging::warn!(target: "citadel", "[ILM-STORE] {cid}: a queued message to {peer_cid:?} was unreadable; told {windows} window(s)");
        }
    }

    fn own_device(&self, cid: u64) -> DeviceId {
        CitadelWorkspaceService::own_device(self, cid)
    }

    fn mailbox_deposit(
        &self,
        cid: u64,
        to: u64,
        body: Vec<u8>,
        ttl_ms: Option<u64>,
    ) -> BoxFuture<'static, Result<(), String>> {
        let this = self.clone();
        Box::pin(async move { this.mailbox_deposit(cid, to, body, ttl_ms).await })
    }

    fn held_by_server(&self, cid: u64, peer_cid: u64, message_ids: Vec<String>) {
        let this = self.clone();
        drop(crate::rt::spawn(async move {
            if let Err(e) = this
                .conversations
                .held_by_server(&this, cid, peer_cid, &message_ids)
                .await
            {
                citadel_sdk::logging::warn!(target: "citadel", "[CONVERSATIONS] {cid}: that the server holds {message_ids:?} was not recorded: {e}");
            }
        }));
    }

    fn is_peer(&self, cid: u64, peer: u64) -> BoxFuture<'static, Result<bool, String>> {
        let linked = self
            .server_connection_map
            .read()
            .get(&cid)
            .is_some_and(|conn| conn.peers.contains_key(&peer));
        let remote = self.remote().clone();
        Box::pin(async move {
            if linked {
                return Ok(true);
            }
            let peers = remote
                .account_manager()
                .get_hyperlan_peer_list(cid)
                .await
                .map_err(|err| format!("the peer list was not read: {err:?}"))?;
            Ok(peers.is_some_and(|peers| peers.contains(&peer)))
        })
    }

    fn mailbox_take(&self, cid: u64) -> BoxFuture<'static, Result<Vec<MailboxCopy>, String>> {
        let this = self.clone();
        Box::pin(async move { this.mailbox_take(cid).await })
    }

    fn mailbox_commit(
        &self,
        cid: u64,
        through: Vec<(u64, DeviceId, u64)>,
    ) -> BoxFuture<'static, Result<(), String>> {
        let this = self.clone();
        Box::pin(async move { this.mailbox_commit(cid, through).await })
    }

    /// Recorded in the conversation with the account it was sent to, as this account's own.
    fn deliver_own_copy(
        &self,
        cid: u64,
        notification: MessageNotification,
    ) -> BoxFuture<'static, bool> {
        let this = self.clone();
        Box::pin(async move { this.conversations.own_copy(&this, cid, notification).await })
    }

    fn revoked_devices(&self, cid: u64, of: u64) -> Vec<DeviceId> {
        self.p2p_kex_pins
            .get()
            .and_then(|pins| pins.revocations(cid, of))
            .map(|list| list.revoked)
            .unwrap_or_default()
    }
}
