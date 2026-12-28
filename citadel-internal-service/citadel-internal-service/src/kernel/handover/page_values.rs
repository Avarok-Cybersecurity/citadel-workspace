//! What a window keeps beside the accounts, in the agent's own record (CID 0): the saved-account
//! list the first screen offers, the contact requests in flight, the passkey records the sign-in
//! form looks up before anyone is signed in. One record, `PageValues`, moved whole and newest-wins
//! like the others, so either agent shows the same.
//!
//! The SDK lists no CID 0 account, so the accounts port never sees these. Not carried: what only
//! the agent writes (`requests/local_db::reserved_key`), and the conversation records, which move
//! by `KeptMessages` and are merged, not replaced; the messages in them still to be sent
//! are listed again by the agent that takes them.

use super::manifest::{digest, RecordDigest};
use super::ports::{store_error, Digests, RecordPort, Stored};
use super::Refusal;
use crate::kernel::conversations::store::PAGINATED_PREFIX;
use crate::kernel::requests::local_db::reserved_key;
use crate::kernel::requests::local_db::saved_accounts::{
    without_fields_not_kept, SAVED_ACCOUNTS_KEY,
};
use async_trait::async_trait;
use citadel_internal_service_types::AccountRecordKey;
use citadel_sdk::backend_kv_store::DATA_MAP_KEY;
use citadel_sdk::prelude::{PersistenceHandler, Ratchet};
use std::collections::{BTreeMap, HashMap};

/// The agent's own record: no session, no peer.
const AGENT: u64 = 0;
const NO_PEER: u64 = 0;

/// What an agent's own delivery keeps here: which messages wait to be handed over, and how far it
/// has looked for them (conversations/{unsent,requeue}.rs).
const DELIVERY_PREFIX: &str = "ilm_";

type Values = BTreeMap<String, Vec<u8>>;

/// Whether a CID 0 value is a window's, and so moves with the accounts.
pub(crate) fn carried(key: &str) -> bool {
    reserved_key(key).is_none()
        && !key.starts_with(PAGINATED_PREFIX)
        && !key.starts_with(DELIVERY_PREFIX)
}

pub(crate) struct PageValuesPort<R: Ratchet> {
    pub backend: PersistenceHandler<R, R>,
}

impl<R: Ratchet> PageValuesPort<R> {
    async fn values(&self) -> Result<Values, Refusal> {
        let mut values = self.values_and_notes().await?;
        values.retain(|key, _| carried(key));
        Ok(values)
    }

    /// With the delivery notes among them, as version 0.15.39 reads them.
    async fn values_and_notes(&self) -> Result<Values, Refusal> {
        let all: HashMap<String, Vec<u8>> = self
            .backend
            .get_byte_map_values_by_key(AGENT, NO_PEER, DATA_MAP_KEY)
            .await
            .map_err(store_error)?;
        let kept = |key: &str| carried(key) || key.starts_with(DELIVERY_PREFIX);
        Ok(all.into_iter().filter(|(key, _)| kept(key)).collect())
    }

    fn encode(values: &Values) -> Result<Option<Vec<u8>>, Refusal> {
        if values.is_empty() {
            return Ok(None);
        }
        bincode2::serialize(values).map(Some).map_err(store_error)
    }
}

#[async_trait]
impl<R: Ratchet> RecordPort for PageValuesPort<R> {
    fn owns(&self, key: AccountRecordKey) -> bool {
        key == AccountRecordKey::PageValues
    }

    async fn stored(&self) -> Result<Stored, Refusal> {
        Ok(Self::encode(&self.values().await?)?
            .map(|bytes| (AccountRecordKey::PageValues, bytes))
            .into_iter()
            .collect())
    }

    async fn page_value_digests(&self) -> Result<Option<Digests>, Refusal> {
        let here = Self::encode(&self.values().await?)?;
        let older = Self::encode(&self.values_and_notes().await?)?;
        Ok(Some(Digests {
            here: digest(here.as_deref()),
            in_0_15_39: digest(older.as_deref()),
        }))
    }

    /// Replaces the window's values with the record's, in one write; the agent's own stay.
    async fn write(
        &self,
        _key: AccountRecordKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        let mut incoming: Values = match bytes {
            Some(bytes) => bincode2::deserialize(&bytes).map_err(store_error)?,
            None => Values::new(),
        };
        // What another agent's delivery keeps says nothing here.
        incoming.retain(|key, _| !key.starts_with(DELIVERY_PREFIX));
        if incoming.keys().any(|key| !carried(key)) {
            return Err(store_error(
                "a page value names a key only the agent writes",
            ));
        }
        if let Some(list) = incoming.get_mut(SAVED_ACCOUNTS_KEY) {
            if let Some(kept) = without_fields_not_kept(list) {
                *list = kept;
            }
        }
        let mut changes: Vec<(String, Option<Vec<u8>>)> = self
            .values()
            .await?
            .into_keys()
            .filter(|key| !incoming.contains_key(key))
            .map(|key| (key, None))
            .collect();
        changes.extend(incoming.into_iter().map(|(key, value)| (key, Some(value))));
        self.backend
            .change_byte_map_values(AGENT, NO_PEER, DATA_MAP_KEY, changes)
            .await
            .map_err(store_error)?;
        Ok(digest(Self::encode(&self.values().await?)?.as_deref()))
    }
}

#[cfg(test)]
#[path = "page_values_tests.rs"]
mod tests;
