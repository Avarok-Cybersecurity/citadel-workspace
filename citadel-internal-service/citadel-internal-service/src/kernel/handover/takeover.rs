//! The word left in each account as the in-page agent takes it over without the installed one,
//! which may have sent and received messages after the last copy the browser got of it.
//!
//! The account's ILM reads it at its next start, and settles what that copy does not know
//! (intersession-layer-messaging `settle.rs`).

use super::manifest::RecordDigest;
use super::ports::{accounts_of_this_device, store_error, RecordPort, Stored};
use super::Refusal;
use async_trait::async_trait;
use citadel_internal_service_connector::messenger::backend::store_is_behind_key;
use citadel_internal_service_types::AccountRecordKey;
use citadel_sdk::prelude::{PersistenceHandler, Ratchet};

/// Where an account's own LocalDB values are: the SDK's `backend_kv_store` keeps them here.
pub(super) const NO_PEER: u64 = 0;
pub(crate) const VALUES: &str = "_INTERNAL_DATA_MAP";

/// No record of its own: only the word, beside the accounts'.
pub(crate) struct BehindPort<R: Ratchet>(pub PersistenceHandler<R, R>);

#[async_trait]
impl<R: Ratchet> RecordPort for BehindPort<R> {
    fn owns(&self, _key: AccountRecordKey) -> bool {
        false
    }

    async fn stored(&self) -> Result<Stored, Refusal> {
        Ok(Stored::new())
    }

    async fn write(
        &self,
        _key: AccountRecordKey,
        _bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        Err(store_error("no record is written here"))
    }

    async fn may_be_behind(&self) -> Result<(), Refusal> {
        let held = self.0.get_clients_metadata(None).await;
        for cid in accounts_of_this_device(&held.map_err(store_error)?) {
            let key = store_is_behind_key(cid);
            let left = self
                .0
                .store_byte_map_value(cid, NO_PEER, VALUES, &key, vec![1]);
            let _before = left.await.map_err(store_error)?;
        }
        Ok(())
    }
}

#[cfg(test)]
#[path = "takeover_tests.rs"]
mod tests;
