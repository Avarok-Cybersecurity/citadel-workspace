//! The agent's side of the conversation store's seams (kernel/conversations).

use crate::kernel::conversations::kv::{ConversationKv, HostKv, KvResult, Written};
use crate::kernel::conversations::ConversationIo;
use crate::kernel::handover::THIS_AGENT;
use crate::kernel::ilm::sending::Outgoing;
use crate::kernel::ilm::HostIo;
use crate::kernel::kept_files::accounts::StoredKv;
use crate::kernel::session_route::SessionRoute;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_connector::messenger::CompressionHint;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, LeaseHolder, SecurityLevel,
};
use citadel_sdk::prelude::Ratchet;
use futures::future::BoxFuture;
use std::sync::Arc;
use uuid::Uuid;

impl<T: IOInterface + Sync, R: Ratchet> ConversationKv for CitadelWorkspaceService<T, R> {
    fn get<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<Option<Vec<u8>>>> {
        Box::pin(async move { HostKv::global(self.host_io()).get(key).await })
    }
    fn set<'a>(&'a self, key: &'a str, value: Vec<u8>) -> BoxFuture<'a, KvResult<()>> {
        Box::pin(async move { HostKv::global(self.host_io()).set(key, value).await })
    }
    fn delete<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<()>> {
        Box::pin(async move { HostKv::global(self.host_io()).delete(key).await })
    }
    fn keys(&self) -> BoxFuture<'_, KvResult<Vec<String>>> {
        Box::pin(async move { HostKv::global(self.host_io()).keys().await })
    }
    fn change(&self, changes: Vec<Written>) -> BoxFuture<'_, KvResult<()>> {
        let backend = self.remote().account_manager().get_persistence_handler();
        let bucket = StoredKv {
            backend: backend.clone(),
            cid: 0,
        };
        Box::pin(async move { bucket.change(changes).await })
    }
}

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    pub(crate) fn host_io(&self) -> Arc<dyn HostIo> {
        Arc::new(self.clone())
    }

    /// At each start of the account's ILM: whose messages are kept here is noted, and what is still
    /// to be delivered is handed back to ILM (kernel/conversations/requeue.rs). In a task of its
    /// own: both read the whole store, and the caller is answering a window. Kept, so removing the
    /// account's conversations stops it first (conversations/look_overs.rs).
    pub(crate) fn look_over_conversations(&self, cid: u64) {
        let this = self.clone();
        let task = crate::rt::spawn(async move {
            if let Err(e) = this.conversations.note_history(&this, cid).await {
                citadel_sdk::logging::warn!(target: "citadel", "[CONVERSATIONS] {cid}: whose messages are kept here was not noted: {e}");
            }
            if this.conversations.look_overs.stopping(cid) {
                return;
            }
            let held = match crate::kernel::ilm::held_chat_ids(cid, this.host_io()).await {
                Ok(held) => held,
                Err(e) => {
                    citadel_sdk::logging::warn!(target: "citadel", "[CONVERSATIONS] {cid}: ILM's queue could not be read; nothing handed back yet: {e}");
                    return;
                }
            };
            if let Err(e) = this.conversations.hand_back(&this, cid, &held).await {
                citadel_sdk::logging::warn!(target: "citadel", "[CONVERSATIONS] {cid}: handing undelivered messages back to ILM stopped: {e}");
            }
        });
        self.conversations.look_overs.begin(cid, task);
    }
}

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// A connection has just become a subscriber of `cid`: what waited for a window is handed to
    /// it (conversations/for_a_window.rs). In a task of its own, so the caller's answer is not
    /// held up by reading the records.
    pub(crate) fn hand_frames_to_windows(&self, cid: u64) {
        let this = self.clone();
        drop(crate::rt::spawn(async move {
            this.conversations.window_attached(&this, cid).await;
        }));
    }
}

impl<T: IOInterface + Sync, R: Ratchet> ConversationIo for CitadelWorkspaceService<T, R> {
    fn kv(&self) -> &dyn ConversationKv {
        self
    }

    fn account_kv(&self, cid: u64) -> Box<dyn ConversationKv> {
        Box::new(HostKv::account(self.host_io(), cid))
    }

    fn me(&self) -> LeaseHolder {
        THIS_AGENT
    }

    fn publish(&self, cid: u64, response: InternalServiceResponse) -> usize {
        crate::kernel::membership::subscribers_of(self, cid)
            .map(|subs| {
                SessionRoute::new(subs, self.tx_to_localhost_clients.clone())
                    .send(response)
                    .len()
            })
            .unwrap_or(0)
    }

    fn send_p2p(
        &self,
        cid: u64,
        peer: u64,
        bytes: Vec<u8>,
    ) -> BoxFuture<'static, Result<(), String>> {
        let registry = self.ilm_hosts.clone();
        Box::pin(async move {
            // Every P2P command the UI sends is a CBOR command (compression-hints.ts).
            let out = Outgoing {
                peer_cid: peer,
                request_id: Uuid::new_v4(),
                message: bytes,
                security_level: SecurityLevel::Standard,
                hint: Some(CompressionHint::CborCommand),
            };
            registry.send(cid, out).await
        })
    }

    fn send_plain(
        &self,
        cid: u64,
        peer: u64,
        bytes: Vec<u8>,
    ) -> BoxFuture<'static, Result<(), String>> {
        let this = self.clone();
        Box::pin(async move {
            // The window's own plain send (requests/message.rs), so a dead link found here ends
            // that connection as one found there does.
            let request = InternalServiceRequest::Message {
                request_id: Uuid::new_v4(),
                message: bytes,
                cid,
                peer_cid: Some(peer),
                security_level: SecurityLevel::Standard,
            };
            let answer = crate::kernel::requests::message::handle(&this, Uuid::new_v4(), request)
                .await
                .map(|handled| handled.response);
            match answer {
                Some(InternalServiceResponse::MessageSendSuccess(_)) => Ok(()),
                Some(InternalServiceResponse::MessageSendFailure(failure)) => Err(failure.message),
                other => Err(format!("unexpected answer to a plain send: {other:?}")),
            }
        })
    }

    fn to_own_devices(
        &self,
        cid: u64,
        peer: u64,
        bytes: Vec<u8>,
    ) -> BoxFuture<'static, Result<(), String>> {
        let host = self.ilm_hosts.get(cid);
        Box::pin(async move {
            let host = host.ok_or_else(|| format!("session {cid} has no agent-hosted ILM"))?;
            host.to_own_devices(peer, bytes).await
        })
    }

    fn now_ms(&self) -> f64 {
        web_time::SystemTime::now()
            .duration_since(web_time::UNIX_EPOCH)
            .map_or(0.0, |d| d.as_millis() as f64)
    }

    fn new_id(&self) -> String {
        Uuid::new_v4().to_string()
    }

    fn account_username(&self, cid: u64) -> String {
        self.server_connection_map
            .read()
            .get(&cid)
            .map(|conn| conn.username.clone())
            .unwrap_or_default()
    }

    fn peer_username(&self, cid: u64, peer: u64) -> Option<String> {
        self.peer_username_cache.read().get(&(cid, peer)).cloned()
    }

    fn knows_peer(&self, cid: u64, peer: u64) -> BoxFuture<'static, bool> {
        let connected = self
            .server_connection_map
            .read()
            .get(&cid)
            .is_some_and(|conn| conn.peers.contains_key(&peer));
        let remote = self.remote().clone();
        Box::pin(async move {
            if connected {
                return true;
            }
            match remote.account_manager().get_hyperlan_peer_list(cid).await {
                Ok(peers) => peers.is_some_and(|peers| peers.contains(&peer)),
                // Unanswerable is not "a stranger": the UI's gate shows the
                // message when the registry cannot be read, and so does this.
                Err(err) => {
                    citadel_sdk::logging::warn!(target: "citadel", "[CONVERSATIONS] {cid}: peer list unreadable ({err:?}); treating {peer} as known");
                    true
                }
            }
        })
    }
    fn raise_notice(&self, cid: u64, source: crate::kernel::notices::decide::NoticeSource) {
        CitadelWorkspaceService::raise_notice(self, cid, source)
    }
    fn rows_changed(&self) {
        CitadelWorkspaceService::rows_changed(self)
    }
}
