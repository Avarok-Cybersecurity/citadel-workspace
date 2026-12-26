//! An agent's accounts as its files are moved: read through the SDK's backend, so a standby,
//! which runs no node, reads them as a running agent does.

use crate::kernel::conversations::kv::{ConversationKv, KvResult, Written};
use crate::kernel::handover::accounts_of_this_device;
use async_trait::async_trait;
use citadel_io::tokio::sync::mpsc::UnboundedSender;
use citadel_sdk::backend_kv_store::DATA_MAP_KEY;
use citadel_sdk::prelude::{
    ObjectTransferStatus, PersistenceHandler, Ratchet, VirtualObjectMetadata,
};
use citadel_user::backend::ObjectGroups;
use futures::future::BoxFuture;

/// The peer an account's own values are stored under: none.
const NO_PEER: u64 = 0;

#[async_trait]
pub(crate) trait Accounts: Send + Sync {
    /// The accounts of this device.
    async fn own(&self) -> Result<Vec<u64>, String>;

    /// What `cid` keeps: its record of files received among the rest.
    fn ledger(&self, cid: u64) -> Box<dyn ConversationKv>;

    /// Stores the object `groups` bring as one that had been sent here: under a free name, and
    /// whole or not at all. `at` is told where. `groups` is bounded: its feeder waits while the
    /// store is behind.
    async fn store(
        &self,
        groups: ObjectGroups,
        metadata: &VirtualObjectMetadata,
        at: UnboundedSender<ObjectTransferStatus>,
    ) -> Result<(), String>;
}

#[async_trait]
impl<R: Ratchet> Accounts for PersistenceHandler<R, R> {
    async fn own(&self) -> Result<Vec<u64>, String> {
        let held = self.get_clients_metadata(None).await;
        Ok(accounts_of_this_device(&held.map_err(|e| e.into_string())?))
    }

    fn ledger(&self, cid: u64) -> Box<dyn ConversationKv> {
        Box::new(StoredKv {
            backend: self.clone(),
            cid,
        })
    }

    async fn store(
        &self,
        groups: ObjectGroups,
        metadata: &VirtualObjectMetadata,
        at: UnboundedSender<ObjectTransferStatus>,
    ) -> Result<(), String> {
        let stored = self.stream_object_to_backend(groups, metadata, at).await;
        stored.map_err(|e| e.into_string())
    }
}

/// An account's LocalDB values, as `HostKv` reads them through a running agent.
pub(crate) struct StoredKv<R: Ratchet> {
    pub backend: PersistenceHandler<R, R>,
    pub cid: u64,
}

impl<R: Ratchet> ConversationKv for StoredKv<R> {
    fn get<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<Option<Vec<u8>>>> {
        Box::pin(async move {
            let value = self
                .backend
                .get_byte_map_value(self.cid, NO_PEER, DATA_MAP_KEY, key);
            value.await.map_err(|e| e.into_string())
        })
    }

    fn set<'a>(&'a self, key: &'a str, value: Vec<u8>) -> BoxFuture<'a, KvResult<()>> {
        Box::pin(async move {
            let stored =
                self.backend
                    .store_byte_map_value(self.cid, NO_PEER, DATA_MAP_KEY, key, value);
            stored.await.map(drop).map_err(|e| e.into_string())
        })
    }

    fn delete<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<()>> {
        Box::pin(async move {
            let removed = self
                .backend
                .remove_byte_map_value(self.cid, NO_PEER, DATA_MAP_KEY, key);
            removed.await.map(drop).map_err(|e| e.into_string())
        })
    }

    fn keys(&self) -> BoxFuture<'_, KvResult<Vec<String>>> {
        Box::pin(async move {
            let all = self
                .backend
                .get_byte_map_values_by_key(self.cid, NO_PEER, DATA_MAP_KEY);
            let all = all.await.map_err(|e| e.into_string())?;
            Ok(all.into_keys().collect())
        })
    }

    fn change(&self, changes: Vec<Written>) -> BoxFuture<'_, KvResult<()>> {
        Box::pin(async move {
            let changed =
                self.backend
                    .change_byte_map_values(self.cid, NO_PEER, DATA_MAP_KEY, changes);
            changed.await.map_err(|e| e.into_string())
        })
    }
}
